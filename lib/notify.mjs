// Telegram through dash when the cloud agents finish or get stuck (#213). Pure: the Mac mini's
// pinger (scripts/boards-pinger.mjs) reads InvokeDB's copy of the boards (#77) after each
// refresh, hands it here with what it saw last time (a small local state file), and posts the
// messages this returns to dash (`POST /api/notify`, `{ text }`).

import { column_of, labels_of, owner_pr_state, short_repo, work_view } from './boards.mjs';
import { is_sandbox_row } from './boards-fetch.mjs';
import { NO_LIVE } from './live-copy.mjs';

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
    for (const row of work_view(mine, { now }).needs_you) {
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

/**
 * Whether the notifier is on: `NOTIFY_ENABLED` unset is on; `0`, `false`, `no` or `off` is off.
 * @param {string | undefined} value
 */
export function notify_enabled(value) {
    return !/^(0|false|no|off)$/i.test(String(value ?? '').trim());
}
