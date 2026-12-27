// Telegram through dash when the cloud agents finish or get stuck (#213), or a scheduled one
// keeps running with nothing to show (#235). Pure (`pipeline_left` and `read_idle` read only
// through the clients they're given): the Mac mini's pinger (scripts/boards-pinger.mjs) reads
// InvokeDB's copy of the boards (#77) after each refresh, hands it here with what it saw last
// time (a small local state file), and posts the messages this returns to dash
// (`POST /api/notify`, `{ text }`).

import { column_of, labels_of, owner_pr_state, short_repo, work_view } from './boards.mjs';
import { is_sandbox_row } from './boards-fetch.mjs';
import { parse_db_date } from './dates.mjs';
import { NO_LIVE } from './live-copy.mjs';
import { active_projects, is_sandbox_project } from './projects.mjs';
import { TABLE } from './schema.mjs';

/** A tick this long after the last one records the state without sending (no replay). */
export const NOTIFY_GAP_MS = 60 * 60_000;

/** Items listed in one message; the rest are "and N more". */
export const NOTIFY_SHOWN = 5;

/** The label that gives an issue to the agent, and the one on an agent's PR. */
const AGENT_LABEL = 'agent';
const AGENT_PR_LABEL = 'agent-pr';

/** How far back the pinger looks for merged agent PRs (`merged_prs_query`). */
export const MERGED_LOOKBACK_MS = 24 * 60 * 60_000;

/**
 * The search for merged agent PRs. The boards copy holds a PR only while it's open and held (or
 * on a board), so an agent PR off the boards (a held PR the owner merged, security-fix,
 * deps-update) is never seen merged there; the pinger asks GitHub for them with this.
 */
export const MERGED_PRS_QUERY = `
query($q: String!) {
  search(type: ISSUE, query: $q, first: 100) {
    nodes {
      ... on PullRequest {
        number title url mergedAt
        repository { nameWithOwner }
        labels(first: 20) { nodes { name } }
      }
    }
  }
}`;

/**
 * The search string for an owner's agent PRs merged since `since` (to the day).
 * @param {string} owner login
 * @param {number} since ms
 */
export function merged_prs_query(owner, since) {
    const day = new Date(since).toISOString().slice(0, 10);
    return `is:pr is:merged label:${AGENT_PR_LABEL} user:${owner} merged:>=${day} archived:false`;
}

/**
 * The owners of the copy's repos, whose merged agent PRs the pinger searches.
 * @param {any[]} rows
 */
export function repo_owners(rows) {
    return [...new Set(rows.map(r => String(r.repo || '').split('/')[0]).filter(Boolean))].sort();
}

/**
 * Search nodes (`MERGED_PRS_QUERY`) as the rows `notify_diff` takes in `merged`.
 * @param {any[]} nodes
 */
export function merged_pr_rows(nodes) {
    return nodes
        .filter(n => n?.number && n.repository?.nameWithOwner)
        .map(n => ({
            item_id: `pr:${n.repository.nameWithOwner}#${n.number}`,
            kind: 'pr',
            repo: n.repository.nameWithOwner,
            number: n.number,
            title: String(n.title || ''),
            url: n.url ?? null,
            state: 'merged',
            labels:
                (n.labels?.nodes ?? [])
                    .map(l => l?.name)
                    .filter(Boolean)
                    .join(', ') || null,
            closed_at: n.mergedAt ?? null
        }));
}

const key_of = row => (row.repo && row.number ? `${row.repo}#${row.number}` : row.item_id);
const ref_of = row =>
    row.repo && row.number ? `${short_repo(row.repo)}#${row.number}` : String(row.title || 'draft');
const link_of = row =>
    row.url ||
    (row.repo && row.number
        ? `https://github.com/${row.repo}/${row.kind === 'pr' ? 'pull' : 'issues'}/${row.number}`
        : null);

/**
 * Whether a row is an agent's finished work: an issue labelled `agent` in Done, or a merged PR
 * labelled `agent-pr`.
 */
export function agent_done(row) {
    const labels = labels_of(row);
    if (row.kind === 'issue') return labels.includes(AGENT_LABEL) && column_of(row) === 'done';
    if (row.kind === 'pr') return labels.includes(AGENT_PR_LABEL) && row.state === 'merged';
    return false;
}

/** Why an item needs the owner, as the message says it: its labels, then where a PR stands. */
function stuck_reason(row, live) {
    const labels = labels_of(row).filter(l => ['needs-owner', 'agent-stuck', 'you', 'hold'].includes(l));
    const fresh = row.repo && row.number ? live.prs?.[row.repo]?.[Number(row.number)] : undefined;
    const state = owner_pr_state(row, {
        labels: fresh?.labels ?? null,
        ci: fresh?.ci ?? null,
        mergeable: fresh?.mergeable ?? null
    });
    const what = `${row.kind === 'pr' ? `PR #${row.number} ` : ''}${labels.join(', ')}`.trim();
    return state ? `${what} (${state.label})` : what;
}

/**
 * What the notifier compares: each agent item done and each item in Needs you, with the line
 * a message gives it. The replay sandbox (#209) never counts.
 * @param {any[]} rows board item rows from the copy
 * @param {{ now?: number, live?: any, merged?: any[] | null }} [o] `live` the live pipeline
 *   (`live_from_rows`, #81); `merged` the merged agent PRs read from GitHub (`merged_pr_rows`)
 * @returns {{ done: Map<string, string>, needs: Map<string, string> }}
 */
export function notify_snapshot(rows, { now = Date.now(), live = NO_LIVE, merged = [] } = {}) {
    const mine = rows.filter(r => !is_sandbox_row(r));
    const merged_mine = (merged ?? []).filter(r => !is_sandbox_row(r));
    const done = new Map();
    // an issue's merged PR is said with the issue, not again on its own
    const said_prs = new Set();
    for (const row of mine) {
        if (row.kind !== 'issue' || !agent_done(row)) continue;
        const merged = row.pr && row.pr_state === 'merged';
        if (merged) said_prs.add(`${row.repo}#${row.pr}`);
        const how = merged ? `done (PR #${row.pr} merged)` : 'done';
        done.set(key_of(row), line('✅', row, how));
    }
    for (const row of [...mine, ...merged_mine]) {
        if (row.kind !== 'pr' || !agent_done(row)) continue;
        const key = key_of(row);
        if (said_prs.has(key) || done.has(key)) continue;
        done.set(key, line('✅', row, 'merged'));
    }
    const needs = new Map();
    const state_of = r => stuck_reason(r, live);
    // one line a PR, never a second for its issue's row (#315)
    for (const row of work_view(mine, { now, pairs: false }).needs_you) {
        needs.set(key_of(row), line('⚠️', row, `needs you: ${state_of(row)}`));
    }
    return { done, needs };
}

function line(icon, row, what) {
    const title = row.repo && row.number ? ` ${row.title}` : '';
    const link = link_of(row);
    return `${icon} ${ref_of(row)}${title}: ${what}${link ? `\n${link}` : ''}`;
}

/**
 * One tick: the state to keep and the messages to send (none or one). On the first tick, or
 * after a gap over `gap_ms`, it only records. An item is sent once each time it newly gets done
 * or newly needs the owner (leaving Needs you and coming back sends it again). A read with no
 * rows keeps the old state and sends nothing (a copy that's empty isn't everything gone).
 * `merged` is the merged agent PRs read from GitHub (`merged_pr_rows`), or `null` when that read
 * failed: then what was done before is kept, so nothing is sent again once it works.
 * @param {{ at: number, done: string[], needs: string[] } | null | undefined} prev
 * @param {any[]} rows board item rows from the copy
 * @param {{ now?: number, live?: any, merged?: any[] | null, gap_ms?: number, shown?: number }} [o]
 * @returns {{ state: { at: number, done: string[], needs: string[] }, messages: string[] }}
 */
export function notify_diff(
    prev,
    rows,
    {
        now = Date.now(),
        live = NO_LIVE,
        merged = [],
        gap_ms = NOTIFY_GAP_MS,
        shown = NOTIFY_SHOWN
    } = {}
) {
    const valid =
        prev && Number.isFinite(prev.at) && Array.isArray(prev.done) && Array.isArray(prev.needs);
    if (!rows.length) {
        return { state: valid ? { ...prev, at: now } : { at: now, done: [], needs: [] }, messages: [] };
    }
    const snap = notify_snapshot(rows, { now, live, merged });
    const done = [...snap.done.keys()];
    if (merged === null && valid) {
        for (const k of prev.done) if (!snap.done.has(k)) done.push(k);
    }
    const state = { at: now, done, needs: [...snap.needs.keys()] };
    if (!valid || now - prev.at > gap_ms) return { state, messages: [] };
    const had_done = new Set(prev.done);
    const had_needs = new Set(prev.needs);
    const lines = [
        ...[...snap.done].filter(([k]) => !had_done.has(k)).map(([, l]) => l),
        ...[...snap.needs].filter(([k]) => !had_needs.has(k)).map(([, l]) => l)
    ];
    if (!lines.length) return { state, messages: [] };
    const more = lines.length - shown;
    const text = lines.slice(0, shown).join('\n\n') + (more > 0 ? `\n\nand ${more} more` : '');
    return { state, messages: [text] };
}

// Scheduled agents with nothing to show (#235). A run counts when it's stored in `runs` with a
// cost (one that found nothing to do never starts Claude and isn't stored). It has something to
// show when the pipeline opened a PR or an issue, or pushed a branch, in the repo while it ran:
// another agent's PR or push in that time counts too (a missed message, never a false one), and
// comments, labels and dismissed alerts aren't seen.

/** The agents that start on a schedule, not on a ticket. */
export const SCHEDULED_AGENTS = ['security-fix', 'deps-update', 'resolve'];

/** Runs in a row with nothing to show that make a message. */
export const IDLE_RUNS = 3;

/** Runs reach InvokeDB hourly: the pinger checks them at most this often. */
export const IDLE_CHECK_MS = 10 * 60_000;

/** Who the pipeline is on GitHub: the Claude app, and a workflow's own token. */
export const PIPELINE_ACTORS = ['claude[bot]', 'github-actions[bot]'];

/** The repository activities that are a push to a branch (a merge of a PR isn't one). */
const PUSH_ACTIVITIES = ['push', 'force_push', 'branch_creation'];

/** Allowed past a run's end, for a stored time cut to the minute (lib/dates.mjs). */
const RUN_SLACK_MS = 60_000;

/**
 * @typedef {{ agent: string, start: number, end: number, cost: number, url: string | null }} IdleRun
 * @typedef {{ last: number, count: number, cost: number, said: boolean }} IdleRow an agent's row
 *   of runs with nothing to show; `last` is the start of the newest run looked at
 * @typedef {{ at: number, agents: Record<string, IdleRow> }} IdleProject
 */

/**
 * The stored runs that count: a scheduled agent's with a cost above zero, oldest first.
 * @param {any[]} rows `runs` rows
 * @returns {IdleRun[]}
 */
export function counted_runs(rows) {
    return rows
        .filter(r => SCHEDULED_AGENTS.includes(r.agent) && Number(r.cost_usd) > 0)
        .map(r => ({
            agent: r.agent,
            start: parse_db_date(r.started_at),
            end: parse_db_date(r.ended_at),
            cost: Number(r.cost_usd),
            url: r.url || null
        }))
        .filter(r => Number.isFinite(r.start) && Number.isFinite(r.end))
        .sort((a, b) => a.start - b.start);
}

/**
 * Which of a project's runs to look at: those newer than the ones seen. With no state, or none
 * for over `NOTIFY_GAP_MS` (`silent`: record, don't send), and for an agent not seen before,
 * the newest `IDLE_RUNS` say where its row stands.
 * @param {IdleProject | null | undefined} prev
 * @param {IdleRun[]} runs `counted_runs`
 * @param {number} now
 */
export function idle_todo(prev, runs, now) {
    const silent = !prev || !Number.isFinite(prev.at) || now - prev.at > NOTIFY_GAP_MS;
    const agents = SCHEDULED_AGENTS.map(agent => {
        const mine = runs.filter(r => r.agent === agent);
        const before = silent ? null : (prev.agents?.[agent] ?? null);
        return {
            agent,
            before,
            runs: before ? mine.filter(r => r.start > before.last) : mine.slice(-IDLE_RUNS)
        };
    });
    return { silent, agents };
}

const dollars = usd => (usd < 1 ? usd.toFixed(2) : String(Math.round(usd)));

/** The message for an agent's row; it says only what was looked for. */
function idle_line(repo, agent, row, url) {
    // resolve's work is a push to a PR's branch, the others' a PR or an issue
    const without = `${agent === 'resolve' ? 'pushing a branch or ' : ''}opening a PR or an issue`;
    return (
        `🔁 ${short_repo(repo)}: ${agent} used Claude ${row.count} times in a row without ` +
        `${without} (about $${dollars(row.cost)})${url ? `\n${url}` : ''}`
    );
}

/**
 * One project's check: the state to keep and the messages to send, one for each agent whose row
 * newly reached `IDLE_RUNS`. A run with something to show ends the row.
 * @param {ReturnType<typeof idle_todo>} todo
 * @param {number[]} left when the pipeline opened or pushed something in the repo (`pipeline_left`)
 * @param {{ now: number, repo: string }} o
 * @returns {{ state: IdleProject, messages: string[] }}
 */
export function idle_diff(todo, left, { now, repo }) {
    /** @type {IdleProject} */
    const state = { at: now, agents: {} };
    const messages = [];
    for (const { agent, before, runs } of todo.agents) {
        if (!before && !runs.length) continue;
        let row = before ?? { last: 0, count: 0, cost: 0, said: false };
        let url = null;
        for (const run of runs) {
            if (left.some(t => t >= run.start && t <= run.end + RUN_SLACK_MS)) {
                row = { last: run.start, count: 0, cost: 0, said: false };
                continue;
            }
            row = { ...row, last: run.start, count: row.count + 1, cost: row.cost + run.cost };
            url = run.url;
        }
        if (row.count >= IDLE_RUNS && !row.said) {
            row = { ...row, said: true };
            if (!todo.silent) messages.push(idle_line(repo, agent, row, url));
        }
        state.agents[agent] = row;
    }
    return { state, messages };
}

const by_pipeline = user => PIPELINE_ACTORS.includes(user?.login);

/** The `rel="next"` address of GitHub's `Link` header, or null. */
export function next_link(header) {
    return /<([^>]+)>;\s*rel="next"/.exec(header || '')?.[1] ?? null;
}

/**
 * When the pipeline left something in a repo since `since`: each PR or issue it opened and each
 * push to a branch, as times (ms). Throws when GitHub won't answer.
 * @param {{ list: Function, request: (path: string) => Promise<Response> }} gh
 * @param {string} repo `owner/name`
 * @param {number} since ms
 * @returns {Promise<number[]>}
 */
export async function pipeline_left(gh, repo, since) {
    // PRs are in the issues list too
    const opened = await gh.list(
        `/repos/${repo}/issues?state=all&sort=created&direction=desc`,
        null,
        i => Date.parse(i.created_at) < since
    );
    const times = opened.filter(i => by_pipeline(i.user)).map(i => Date.parse(i.created_at));
    // The activity list is paged by cursor, newest first
    let path = `/repos/${repo}/activity?per_page=100&direction=desc`;
    while (path) {
        const res = await gh.request(path);
        if (!res.ok) throw new Error(`GET /repos/${repo}/activity: HTTP ${res.status}`);
        const items = await res.json();
        for (const a of items) {
            if (PUSH_ACTIVITIES.includes(a.activity_type) && by_pipeline(a.actor)) {
                times.push(Date.parse(a.timestamp));
            }
        }
        const oldest = items.at(-1);
        if (!oldest || Date.parse(oldest.timestamp) < since) break;
        path = next_link(res.headers.get('link'));
    }
    return times;
}

/**
 * One check of every active project but the sandbox: its stored runs from InvokeDB, then, only
 * when there are runs to look at, what the pipeline left on GitHub. A failed InvokeDB read
 * throws (nothing is sent or changed); a project GitHub won't answer for is reported with
 * `warn` and keeps its state.
 * @param {Record<string, IdleProject> | null | undefined} prev by project
 * @param {{ db: { query_all: Function }, gh: { list: Function, request: Function },
 *   now?: number, warn?: (msg: string) => void }} o
 * @returns {Promise<{ state: Record<string, IdleProject>, messages: string[] }>}
 */
export async function read_idle(prev, { db, gh, now = Date.now(), warn = () => {} }) {
    const projects = active_projects(await db.query_all(TABLE.projects)).filter(
        p => !is_sandbox_project(p)
    );
    const state = { ...prev };
    const messages = [];
    if (!projects.length) return { state, messages };
    const rows = await db.query_all(TABLE.runs, {
        filters: [
            { column: 'project', op: 'in', value: projects.map(p => p.project) },
            { column: 'agent', op: 'in', value: SCHEDULED_AGENTS }
        ],
        fields: ['project', 'agent', 'started_at', 'ended_at', 'cost_usd', 'url']
    });
    for (const { project, repo } of projects) {
        try {
            const runs = counted_runs(rows.filter(r => r.project === project));
            const todo = idle_todo(state[project], runs, now);
            const starts = todo.agents.flatMap(a => a.runs.map(r => r.start));
            const left = starts.length ? await pipeline_left(gh, repo, Math.min(...starts)) : [];
            const out = idle_diff(todo, left, { now, repo });
            state[project] = out.state;
            messages.push(...out.messages);
        } catch (e) {
            warn(`${project}: ${e instanceof Error ? e.message : e}`);
        }
    }
    return { state, messages };
}

/**
 * Whether the notifier is on: `NOTIFY_ENABLED` unset is on; `0`, `false`, `no` or `off` is off.
 * @param {string | undefined} value
 */
export function notify_enabled(value) {
    return !/^(0|false|no|off)$/i.test(String(value ?? '').trim());
}
