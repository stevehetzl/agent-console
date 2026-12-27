// Pure rules for the Runs page (#233, `/runs`): every active project's agent runs in one list,
// those going now (the live copy, lib/live-copy.mjs) above the finished ones (InvokeDB's
// `runs`), filtered by status, project and agent, with the filters and the chosen run in the
// URL. app/runs/page.tsx reads the data (lib/data.ts) and renders; this file merges, filters and
// decides.

import { short_repo, work_view } from './boards.mjs';
import { parse_db_date } from './dates.mjs';
import { is_sandbox_project } from './projects.mjs';
import { find_ticket, ticket_path } from './ticket.mjs';

/**
 * The status filter's options, in order: `key` is the URL's value, `outcome` a finished run's
 * (none for Running). Needs you isn't one: it's the ticket's status, its own part of the view.
 */
export const STATUSES = [
    { key: 'running', label: 'Running', outcome: '' },
    { key: 'succeeded', label: 'Succeeded', outcome: 'success' },
    { key: 'failed', label: 'Failed', outcome: 'error' }
];

/** A stored run's id (`<workflow run>-<job>`, lib/parse.mjs), and a live one's (the workflow run). */
const STORED_ID = /^\d{1,20}-\d{1,20}$/;
const LIVE_ID = /^\d{1,20}$/;

/**
 * @typedef {{ project: string, name: string, repo: string, agent_workflows: string[] }} Project
 * @typedef {{ status: string[], project: string[], agent: string[], needs: boolean,
 *   run: string, cursor: string }} View
 *   `status`, `project` (slugs) and `agent`: the boxes ticked, any of them (`filters_of`);
 *   `needs`: only tickets that need you
 * @typedef {{ id: string, live: boolean, project: string, repo: string, agent: string,
 *   issue: number | null, pr: number | null, state: string, started_at: string | null,
 *   ended_at: string | null, duration_ms: number | null, num_turns: number | null,
 *   cost_usd: number | null, model: string | null, url: string }} Entry
 *   `state`: a live run's 'in_progress' or 'queued', a finished one's outcome
 */

/**
 * The projects whose runs the page shows: the active ones it's given, without the replay
 * project and the sandbox.
 * @template {{ project: string, repo?: string }} P
 * @param {P[]} projects
 * @returns {P[]}
 */
export function run_projects(projects) {
    return projects.filter(p => !is_sandbox_project(p));
}

/**
 * The agents of the projects (of the `chosen` ones, when any are), each once, in their order.
 * @param {Project[]} projects
 * @param {string[]} [chosen] project slugs
 * @returns {string[]}
 */
export function agents_of(projects, chosen = []) {
    const list = chosen.length ? projects.filter(p => chosen.includes(p.project)) : projects;
    return [...new Set(list.flatMap(p => p.agent_workflows))];
}

const one = v => String((Array.isArray(v) ? v[0] : v) ?? '');

/** Those of the `known` values a query's parameter names, each once, in their order. */
function named(asked, known) {
    const wanted = new Set([asked].flat());
    return known.filter(k => wanted.has(k));
}

/**
 * What a view's lists narrow to: each empty (all) when nothing or everything is ticked.
 * @param {{ status?: string[], project?: string[], agent?: string[] }} view
 * @param {Project[]} projects from `run_projects`
 * @returns {{ status: string[], project: string[], agent: string[] }}
 */
export function filters_of({ status = [], project = [], agent = [] }, projects) {
    const narrowed = (list, total) => (list.length < total ? list : []);
    return {
        status: narrowed(status, STATUSES.length),
        project: narrowed(project, projects.length),
        agent: narrowed(agent, agents_of(projects, project).length)
    };
}

/**
 * Whether the statuses narrowed to are Running alone, which has no finished runs.
 * @param {string[]} status from `filters_of`
 */
export function running_only(status) {
    return status.length === 1 && status[0] === 'running';
}

/**
 * The view the URL asks for, checked: an unknown status or project is left out, as are an agent
 * that no chosen project has and a run id of no known shape. Old links have one value of each,
 * and `status=needs-you` for `needs=you`. `cursor` is the list's page (none for Running alone,
 * which has one).
 * @param {Record<string, string | string[] | undefined>} query
 * @param {Project[]} projects from `run_projects`
 * @returns {View}
 */
export function parse_view(query, projects) {
    const run = one(query.run);
    const cursor = one(query.cursor);
    const status = named(query.status, STATUSES.map(s => s.key));
    const project = named(query.project, projects.map(p => p.project));
    const agent = named(query.agent, agents_of(projects, project));
    const needs = [query.needs].flat().includes('you') || [query.status].flat().includes('needs-you');
    const paged = !running_only(filters_of({ status }, projects).status);
    return {
        status,
        project,
        agent,
        needs,
        run: STORED_ID.test(run) || LIVE_ID.test(run) ? run : '',
        cursor: paged && cursor.length <= 500 ? cursor : ''
    };
}

/**
 * A view's URL, a parameter for each ticked box and each part left out at its default.
 * @param {Partial<View>} view
 */
export function runs_href({ status = [], project = [], agent = [], needs = false, cursor = '', run = '' }) {
    const q = new URLSearchParams();
    for (const s of status) q.append('status', s);
    for (const p of project) q.append('project', p);
    for (const a of agent) q.append('agent', a);
    if (needs) q.set('needs', 'you');
    if (cursor) q.set('cursor', cursor);
    if (run) q.set('run', run);
    const text = q.toString();
    return text ? `/runs?${text}` : '/runs';
}

/**
 * The address for another choice of filters: the view with those changed, from the list's first
 * page with no run chosen. An agent that no chosen project has is dropped.
 * @param {Partial<View>} view
 * @param {{ status?: string[], project?: string[], agent?: string[], needs?: boolean }} change
 * @param {Project[]} projects
 */
export function filter_href(view, change, projects) {
    const { status = [], project = [], agent = [], needs = false } = { ...view, ...change };
    const offered = agents_of(projects, project);
    return runs_href({ status, project, needs, agent: agent.filter(a => offered.includes(a)) });
}

/** 'a', 'a or b', 'a, b or c' */
function any_of(words) {
    return words.length > 1 ? `${words.slice(0, -1).join(', ')} or ${words.at(-1)}` : words.join('');
}

/**
 * Which filters are on, in words, or null with none.
 * @param {View} view
 * @param {Project[]} projects
 * @returns {string | null}
 */
export function filters_text(view, projects) {
    const { status, project, agent } = filters_of(view, projects);
    if (!status.length && !project.length && !agent.length && !view.needs) return null;
    let runs = status.length ? `${any_of(status)} runs` : 'runs';
    if (running_only(status)) runs = 'runs going now';
    const names = projects.filter(p => project.includes(p.project)).map(p => p.name);
    return (
        `Showing only ${runs}` +
        (view.needs ? ' of tickets that need you' : '') +
        (agent.length ? ` by the ${any_of(agent)} agent${agent.length > 1 ? 's' : ''}` : '') +
        (names.length ? ` in ${any_of(names)}` : '') +
        '.'
    );
}

const key_of = (repo, n) => `${String(repo).toLowerCase()}#${Number(n)}`;

/**
 * The tickets in Work's Needs you group, by Work's own rule (`work_view`), as `repo#number`
 * keys: each item's number and, for an issue, its linked PR's. A PR that needs the owner is
 * there with its issue (#315), so both numbers are.
 * @param {any[]} rows the stored copy of the boards
 * @returns {Set<string>}
 */
export function needs_you_keys(rows) {
    const keys = new Set();
    for (const item of work_view(rows).needs_you) {
        if (!item.repo || !item.number) continue;
        keys.add(key_of(item.repo, item.number));
        if (item.kind === 'issue' && item.pr) keys.add(key_of(item.repo, item.pr));
    }
    return keys;
}

/** Whether a run names a ticket in Needs you, by its issue or its PR. */
function in_needs_you(entry, keys) {
    return [entry.issue, entry.pr].some(n => n != null && keys.has(key_of(entry.repo, n)));
}

/**
 * The runs going now as list entries, newest first: only those of the shown projects' repos,
 * under the view's filters (none is succeeded or failed yet, so statuses without Running leave
 * none; with only tickets that need you, those of its tickets, and none when the boards
 * couldn't be read).
 * @param {{ repo: string, id: number, agent: string, status: string, started_at: string | null,
 *   url: string, pr: number | null, issue: number | null }[]} runs the live copy's agent runs
 * @param {Project[]} projects from `run_projects`
 * @param {Partial<View>} [view]
 * @param {Set<string> | null} [needs] from `needs_you_keys`
 * @returns {Entry[]}
 */
export function live_entries(runs, projects, view = {}, needs = null) {
    const { status, project, agent } = filters_of(view, projects);
    if (status.length && !status.includes('running')) return [];
    const by_repo = new Map();
    for (const p of projects) {
        const repo = p.repo.toLowerCase();
        if (!by_repo.has(repo)) by_repo.set(repo, p);
    }
    const out = [];
    for (const r of runs) {
        const p = by_repo.get(String(r.repo).toLowerCase());
        if (!p || (project.length && !project.includes(p.project))) continue;
        if (agent.length && !agent.includes(r.agent)) continue;
        const entry = {
            id: String(r.id),
            live: true,
            project: p.project,
            repo: r.repo,
            agent: r.agent,
            issue: r.issue ?? null,
            pr: r.pr ?? null,
            state: r.status === 'queued' ? 'queued' : 'in_progress',
            started_at: r.started_at,
            ended_at: null,
            duration_ms: null,
            num_turns: null,
            cost_usd: null,
            model: null,
            url: r.url
        };
        if (view.needs && !(needs && in_needs_you(entry, needs))) continue;
        out.push(entry);
    }
    return out.sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')));
}

/**
 * InvokeDB's run rows as list entries, without any of a project that isn't shown.
 * @param {any[]} runs `runs` rows
 * @param {Project[]} projects from `run_projects`
 * @returns {Entry[]}
 */
export function stored_entries(runs, projects) {
    const by_slug = new Map(projects.map(p => [p.project, p]));
    return runs.flatMap(r => {
        const p = by_slug.get(r.project);
        if (!p) return [];
        return [
            {
                id: String(r.run_id),
                live: false,
                project: p.project,
                repo: p.repo,
                agent: r.agent,
                issue: r.issue ?? null,
                pr: r.pr ?? null,
                state: r.outcome || 'unknown',
                started_at: r.started_at ?? null,
                ended_at: r.ended_at ?? null,
                duration_ms: r.duration_ms ?? null,
                num_turns: r.num_turns ?? null,
                cost_usd: r.cost_usd ?? null,
                model: r.model || null,
                url: r.url || ''
            }
        ];
    });
}

/**
 * The live entries not yet among the finished ones: the live copy can still hold a run the
 * collect has just stored (a stored job of that workflow run that ended after this start; an
 * earlier attempt of a rerun ended before it, so the rerun stays).
 * @param {Entry[]} live
 * @param {Entry[]} stored
 * @returns {Entry[]}
 */
export function drop_finished(live, stored) {
    return live.filter(
        l =>
            !stored.some(
                s =>
                    s.project === l.project &&
                    s.id.startsWith(`${l.id}-`) &&
                    parse_db_date(s.ended_at) >= parse_db_date(l.started_at)
            )
    );
}

/**
 * What to read from InvokeDB for the view's finished runs: `unknown` (only tickets that need
 * you, without the boards), nothing (Running alone), one page of the projects' runs, or every
 * run of the Needs you tickets (a short list, read by number, then paged). `agents` and
 * `outcomes`: any of them, or all when empty.
 * @param {View} view
 * @param {Project[]} projects from `run_projects`
 * @param {Set<string> | null} needs from `needs_you_keys`, null when the boards couldn't be read
 * @returns {{ kind: 'none' } | { kind: 'unknown' }
 *   | { kind: 'page', projects: string[], agents: string[], outcomes: string[] }
 *   | { kind: 'tickets', tickets: { project: string, numbers: number[] }[], agents: string[],
 *       outcomes: string[] }}
 */
export function stored_query(view, projects, needs) {
    if (view.needs && !needs) return { kind: 'unknown' };
    const { status, project, agent: agents } = filters_of(view, projects);
    if (running_only(status)) return { kind: 'none' };
    const outcomes = STATUSES.filter(s => s.outcome && status.includes(s.key)).map(s => s.outcome);
    const shown = project.length ? projects.filter(p => project.includes(p.project)) : projects;
    if (view.needs && needs) {
        const tickets = shown.flatMap(p => {
            const prefix = `${p.repo.toLowerCase()}#`;
            const numbers = [...needs]
                .filter(k => k.startsWith(prefix))
                .map(k => Number(k.slice(prefix.length)))
                .sort((a, b) => a - b);
            return numbers.length ? [{ project: p.project, numbers }] : [];
        });
        return { kind: 'tickets', tickets, agents, outcomes };
    }
    return { kind: 'page', projects: shown.map(p => p.project), agents, outcomes };
}

/**
 * One page of the runs read by ticket: each run once (one naming both the issue and the PR
 * comes back twice), newest first. The cursor is where the page starts.
 * @template {{ run_id: string, started_at: string }} R
 * @param {R[]} runs
 * @param {string} cursor
 * @param {number} size
 * @returns {{ data: R[], next_cursor: string | null }}
 */
export function page_runs(runs, cursor, size) {
    const at = r => parse_db_date(r.started_at) || 0;
    const all = [...new Map(runs.map(r => [r.run_id, r])).values()].sort((a, b) => at(b) - at(a));
    const start = /^\d{1,9}$/.test(cursor) ? Number(cursor) : 0;
    const end = start + size;
    return { data: all.slice(start, end), next_cursor: end < all.length ? String(end) : null };
}

/**
 * The chosen run among those at hand: the live run or the stored one of that id, or a stored
 * job of a live id (it has finished since the link was made). Else `lookup`, the id to read
 * from InvokeDB: a stored run's, or a live one's, whose job `job_of` picks.
 * @param {string} id the URL's `run`
 * @param {Entry[]} live every run going now, unfiltered
 * @param {Entry[]} stored the list's finished runs
 * @returns {{ entry: Entry | null, lookup: string | null }}
 */
export function find_chosen(id, live, stored) {
    if (!id) return { entry: null, lookup: null };
    if (STORED_ID.test(id)) {
        const entry = stored.find(e => e.id === id) ?? null;
        return { entry, lookup: entry ? null : id };
    }
    const entry =
        live.find(e => e.id === id) ?? stored.find(e => e.id.startsWith(`${id}-`)) ?? null;
    return { entry, lookup: entry ? null : id };
}

/**
 * The newest stored job of a workflow run (a live id), as its `run_id`; null before the collect
 * has stored one.
 * @param {{ run_id: string, started_at?: string | null }[]} runs
 * @param {string} id
 * @returns {string | null}
 */
export function job_of(runs, id) {
    const at = r => parse_db_date(r.started_at) || 0;
    const jobs = runs.filter(r => String(r.run_id).startsWith(`${id}-`));
    return jobs.length ? String(jobs.sort((a, b) => at(b) - at(a))[0].run_id) : null;
}

/**
 * The ticket a run worked on: its issue, else its PR, else null. `title` from the boards' copy
 * (null when it isn't on a board), `page` its page on Work (null when it has none; a PR
 * without one takes the page of the issue it's linked to).
 * @param {{ repo: string, issue: number | null, pr: number | null }} entry
 * @param {any[]} rows the stored copy of the boards
 * @returns {{ kind: 'issue' | 'pr', number: number, title: string | null, page: string | null } | null}
 */
export function run_ticket(entry, rows) {
    const number = entry.issue ?? entry.pr;
    if (number == null) return null;
    const kind = entry.issue != null ? 'issue' : 'pr';
    const repo = entry.repo.toLowerCase();
    const mine = r => r.kind !== 'draft' && String(r.repo ?? '').toLowerCase() === repo;
    const row_of = n => rows.find(r => mine(r) && Number(r.number) === Number(n));
    const linked = kind === 'pr' ? rows.find(r => mine(r) && r.kind === 'issue' && Number(r.pr) === Number(number)) : null;
    const own = row_of(number);
    const title = own?.title ?? linked?.title ?? (entry.pr != null ? row_of(entry.pr)?.title : null) ?? null;
    // Only the page Work itself would open (find_ticket): the same repo, never the sandbox's
    const found = find_ticket(rows, short_repo(entry.repo), String(number));
    const page = found && mine(found) ? ticket_path(found) : linked ? ticket_path(linked) : null;
    return { kind, number: Number(number), title, page };
}
