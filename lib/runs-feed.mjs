// Pure rules for the Runs page (#233, `/runs`): every active project's agent runs in one list,
// those going now (the live copy, lib/live-copy.mjs) above the finished ones (InvokeDB's
// `runs`), filtered by status, project and agent, with the filters and the chosen run in the
// URL. app/runs/page.tsx reads the data (lib/data.ts) and renders; this file merges, filters and
// decides.

import { short_repo, work_view } from './boards.mjs';
import { parse_db_date } from './dates.mjs';
import { is_sandbox_project } from './projects.mjs';
import { find_ticket, ticket_path } from './ticket.mjs';

/** The status filter's options, in order; `key` is the URL's value, `words` the sentence's. */
export const STATUSES = [
    { key: 'all', label: 'All', words: 'runs', outcome: '' },
    { key: 'running', label: 'Running', words: 'runs going now', outcome: '' },
    { key: 'needs-you', label: 'Needs you', words: 'runs of tickets that need you', outcome: '' },
    { key: 'succeeded', label: 'Succeeded', words: 'succeeded runs', outcome: 'success' },
    { key: 'failed', label: 'Failed', words: 'failed runs', outcome: 'error' }
];

/** A stored run's id (`<workflow run>-<job>`, lib/parse.mjs), and a live one's (the workflow run). */
const STORED_ID = /^\d{1,20}-\d{1,20}$/;
const LIVE_ID = /^\d{1,20}$/;

/**
 * @typedef {{ project: string, name: string, repo: string, agent_workflows: string[] }} Project
 * @typedef {{ status: string, project: string, agent: string, run: string, cursor: string }} View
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
 * The agents of the projects (of one, when `slug` is given), each once, in their order.
 * @param {Project[]} projects
 * @param {string} [slug]
 * @returns {string[]}
 */
export function agents_of(projects, slug = '') {
    const list = slug ? projects.filter(p => p.project === slug) : projects;
    return [...new Set(list.flatMap(p => p.agent_workflows))];
}

const one = v => String((Array.isArray(v) ? v[0] : v) ?? '');

/**
 * The view the URL asks for, checked: an unknown status, project or agent is left out, as is a
 * run id of no known shape. `cursor` is the list's page (none for Running, which has one).
 * @param {Record<string, string | string[] | undefined>} query
 * @param {Project[]} projects from `run_projects`
 * @returns {View}
 */
export function parse_view(query, projects) {
    const status = one(query.status);
    const project = one(query.project);
    const agent = one(query.agent);
    const run = one(query.run);
    const cursor = one(query.cursor);
    const known = STATUSES.some(s => s.key === status) ? status : 'all';
    return {
        status: known,
        project: projects.some(p => p.project === project) ? project : '',
        agent: agents_of(projects).includes(agent) ? agent : '',
        run: STORED_ID.test(run) || LIVE_ID.test(run) ? run : '',
        cursor: known !== 'running' && cursor.length <= 500 ? cursor : ''
    };
}

/**
 * A view's URL, each part left out at its default.
 * @param {Partial<View>} view
 */
export function runs_href({ status = 'all', project = '', agent = '', cursor = '', run = '' }) {
    const q = new URLSearchParams();
    if (status !== 'all') q.set('status', status);
    if (project) q.set('project', project);
    if (agent) q.set('agent', agent);
    if (cursor) q.set('cursor', cursor);
    if (run) q.set('run', run);
    const text = q.toString();
    return text ? `/runs?${text}` : '/runs';
}

/**
 * A filter's link: the view with that filter changed, from the list's first page with no run
 * chosen. Choosing a project drops an agent it doesn't have.
 * @param {View} view
 * @param {{ status?: string, project?: string, agent?: string }} change
 * @param {Project[]} projects
 */
export function filter_href(view, change, projects) {
    const next = { status: view.status, project: view.project, agent: view.agent, ...change };
    if (change.project && next.agent && !agents_of(projects, next.project).includes(next.agent)) {
        next.agent = '';
    }
    return runs_href(next);
}

/**
 * Which filters are on, in words, or null with none.
 * @param {View} view
 * @param {Project[]} projects
 * @returns {string | null}
 */
export function filters_text(view, projects) {
    if (view.status === 'all' && !view.project && !view.agent) return null;
    const words = STATUSES.find(s => s.key === view.status)?.words ?? 'runs';
    const name = projects.find(p => p.project === view.project)?.name;
    return (
        `Showing only ${words}` +
        (view.agent ? ` by the ${view.agent} agent` : '') +
        (name ? ` in ${name}` : '') +
        '.'
    );
}

const key_of = (repo, n) => `${String(repo).toLowerCase()}#${Number(n)}`;

/**
 * The tickets in Work's Needs you group, by Work's own rule (`work_view`), as `repo#number`
 * keys: each item's number and, for an issue, its linked PR's.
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
 * under the view's filters (none is succeeded or failed yet; under Needs you, those of its
 * tickets, and none when the boards couldn't be read).
 * @param {{ repo: string, id: number, agent: string, status: string, started_at: string | null,
 *   url: string, pr: number | null, issue: number | null }[]} runs the live copy's agent runs
 * @param {Project[]} projects from `run_projects`
 * @param {{ status?: string, project?: string, agent?: string }} [view]
 * @param {Set<string> | null} [needs] from `needs_you_keys`
 * @returns {Entry[]}
 */
export function live_entries(runs, projects, view = {}, needs = null) {
    const { status = 'all', project = '', agent = '' } = view;
    if (status === 'succeeded' || status === 'failed') return [];
    const by_repo = new Map();
    for (const p of projects) {
        const repo = p.repo.toLowerCase();
        if (!by_repo.has(repo)) by_repo.set(repo, p);
    }
    const out = [];
    for (const r of runs) {
        const p = by_repo.get(String(r.repo).toLowerCase());
        if (!p || (project && p.project !== project) || (agent && r.agent !== agent)) continue;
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
        if (status === 'needs-you' && !(needs && in_needs_you(entry, needs))) continue;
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
 * What to read from InvokeDB for the view's finished runs: nothing (Running), one page of the
 * projects' runs, every run of the Needs you tickets (a short list, read by number, then paged),
 * or `unknown` (Needs you without the boards).
 * @param {View} view
 * @param {Project[]} projects from `run_projects`
 * @param {Set<string> | null} needs from `needs_you_keys`, null when the boards couldn't be read
 * @returns {{ kind: 'none' } | { kind: 'unknown' }
 *   | { kind: 'page', projects: string[], agent: string, outcome: string }
 *   | { kind: 'tickets', tickets: { project: string, numbers: number[] }[], agent: string }}
 */
export function stored_query(view, projects, needs) {
    if (view.status === 'running') return { kind: 'none' };
    const shown = view.project ? projects.filter(p => p.project === view.project) : projects;
    if (view.status === 'needs-you') {
        if (!needs) return { kind: 'unknown' };
        const tickets = shown.flatMap(p => {
            const prefix = `${p.repo.toLowerCase()}#`;
            const numbers = [...needs]
                .filter(k => k.startsWith(prefix))
                .map(k => Number(k.slice(prefix.length)))
                .sort((a, b) => a - b);
            return numbers.length ? [{ project: p.project, numbers }] : [];
        });
        return { kind: 'tickets', tickets, agent: view.agent };
    }
    return {
        kind: 'page',
        projects: shown.map(p => p.project),
        agent: view.agent,
        outcome: STATUSES.find(s => s.key === view.status)?.outcome ?? ''
    };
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
