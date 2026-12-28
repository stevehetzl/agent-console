// Pure rules for a ticket's page on Work (#222): `/boards/<repo short name>/<number>`, one issue's
// or PR's whole story (what was asked, the agent runs, what they cost, how the PR was judged).
// app/boards/[repo]/[number]/page.tsx reads the data; this file decides what belongs to the
// ticket.

import { relative_time, short_repo } from './boards.mjs';
import { is_sandbox_row } from './boards-fetch.mjs';
import { parse_db_date } from './dates.mjs';
import { current_results, judgment_kind } from './eval-stats.mjs';
import { JUDGES } from './judges.mjs';
import { is_sandbox_project } from './projects.mjs';

// The page's sections and its `?tab=` (#283): a file of their own, for the browser
export { section_href, ticket_section, ticket_sections } from './ticket-sections.mjs';

/**
 * A board row's ticket page, or null for a draft or a row without a repo or number (which
 * keep their plain title on Work).
 * @param {{ kind?: string, repo?: string | null, number?: number | null }} row
 * @returns {string | null}
 */
export function ticket_path(row) {
    if (!row || row.kind === 'draft' || !row.repo || !row.number) return null;
    return `/boards/${encodeURIComponent(short_repo(row.repo))}/${Number(row.number)}`;
}

/**
 * The issues a PR's ticket page links as closed by it (#301): those of the stored boards whose
 * linked PR it is, once each (an issue on two boards has two rows), lowest first. None for an
 * issue's page, or when the copy doesn't know.
 * @param {{ kind?: string, repo?: string | null, number?: number | null }} ticket
 * @param {Array<{ kind?: string, repo?: string | null, number?: number | null, pr?: number | null }>} rows
 * @returns {{ number: number, path: string }[]}
 */
export function closed_issues(ticket, rows) {
    if (ticket.kind !== 'pr' || !ticket.repo || !ticket.number) return [];
    const found = new Map();
    for (const r of rows) {
        if (r.kind !== 'issue' || r.repo !== ticket.repo || Number(r.pr) !== Number(ticket.number)) continue;
        const path = ticket_path(r);
        if (path) found.set(Number(r.number), path);
    }
    return [...found].sort((a, b) => a[0] - b[0]).map(([number, path]) => ({ number, path }));
}

const CLOSED_AT = /** @type {const} */ ({
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'UTC'
});
const CLOSING = new Intl.DateTimeFormat('en-US', CLOSED_AT);
const CLOSING_YEAR = new Intl.DateTimeFormat('en-US', { ...CLOSED_AT, year: 'numeric' });

/**
 * When a finished ticket was closed, for the header's facts (#396): 'Merged' for a merged PR,
 * else 'Closed'; the date and time in UTC, with the year when it isn't `now`'s; and the age
 * while `relative_time` gives one (null once it gives a date). Null for an open ticket, or one
 * without a closing time (its last update isn't one).
 * @param {{ kind?: string, state?: string | null, closed_at?: string | null }} ticket
 * @param {number} now
 * @returns {{ word: 'Closed' | 'Merged', iso: string, date: string, age: string | null } | null}
 */
export function closing_time(ticket, now) {
    if (ticket.state !== 'closed' && ticket.state !== 'merged') return null;
    const ms = parse_db_date(ticket.closed_at);
    if (!Number.isFinite(ms)) return null;
    const same_year = new Date(ms).getUTCFullYear() === new Date(now).getUTCFullYear();
    const age = relative_time(ms, now);
    return {
        word: ticket.kind === 'pr' && ticket.state === 'merged' ? 'Merged' : 'Closed',
        iso: new Date(ms).toISOString(),
        date: `${(same_year ? CLOSING : CLOSING_YEAR).format(ms)} UTC`,
        age: /^just now$|^yesterday$| ago$/.test(age) ? age : null
    };
}

/**
 * The stored board row a ticket page is for, or null (a 404): the repo by its short name (any
 * case), the number as digits only, never the replay sandbox's. An issue or PR on two boards
 * has a row on each: the first is taken. Two repos of the same short name under different
 * owners: the first row in the copy's order.
 * @template {{ kind?: string, repo?: string | null, number?: number | null }} T
 * @param {T[]} rows the stored copy of the boards (`board_copy_rows()`)
 * @param {string} repo_name the URL's repo segment
 * @param {string} number_text the URL's number segment
 * @returns {T | null}
 */
export function find_ticket(rows, repo_name, number_text) {
    const text = String(number_text ?? '');
    if (!/^[1-9]\d{0,9}$/.test(text)) return null;
    const number = Number(text);
    const name = String(repo_name ?? '').toLowerCase();
    if (!name) return null;
    return (
        rows.find(
            r =>
                r.kind !== 'draft' &&
                r.repo &&
                Number(r.number) === number &&
                short_repo(r.repo).toLowerCase() === name &&
                !is_sandbox_row(r)
        ) ?? null
    );
}

/**
 * The project whose repo the ticket is in (any case), never the sandbox; null when the repo
 * has no project (the page then shows only the ticket).
 * @template {{ project: string, repo: string }} P
 * @param {P[]} projects
 * @param {string | null | undefined} repo
 * @returns {P | null}
 */
export function project_of_repo(projects, repo) {
    const want = String(repo ?? '').toLowerCase();
    if (!want) return null;
    return projects.find(p => String(p.repo).toLowerCase() === want && !is_sandbox_project(p)) ?? null;
}

/**
 * The ticket's PRs, by number: a PR row is its own; an issue's are its linked PR on the board
 * and every agent PR whose work item names the issue (a closed first try and the PR that
 * merged), lowest first.
 * @param {{ kind?: string, number?: number | null, pr?: number | null }} ticket
 * @param {{ issue: number | null, pr: number }[]} items the project's work items
 * @returns {number[]}
 */
export function ticket_prs(ticket, items = []) {
    if (ticket.kind === 'pr') return ticket.number ? [Number(ticket.number)] : [];
    const prs = new Set();
    if (ticket.pr) prs.add(Number(ticket.pr));
    for (const i of items) if (i.issue != null && Number(i.issue) === Number(ticket.number)) prs.add(Number(i.pr));
    return [...prs].filter(n => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
}

/**
 * The agent runs of the ticket, oldest first: for an issue, every run naming it or one of its
 * PRs (`ticket_prs`); for a PR, every run naming the PR.
 * @template {{ issue: number | null, pr: number | null, started_at: string }} R
 * @param {{ kind?: string, number?: number | null, pr?: number | null }} ticket
 * @param {R[]} runs the project's runs
 * @param {number[]} prs from ticket_prs
 * @returns {R[]}
 */
export function ticket_runs(ticket, runs, prs) {
    const mine = new Set(prs.map(Number));
    const n = Number(ticket.number);
    return runs
        .filter(r => {
            if (r.pr != null && mine.has(Number(r.pr))) return true;
            return ticket.kind !== 'pr' && r.issue != null && Number(r.issue) === n;
        })
        .map(r => ({ r, at: parse_db_date(r.started_at) }))
        .sort((a, b) => (Number.isFinite(a.at) ? a.at : Infinity) - (Number.isFinite(b.at) ? b.at : Infinity))
        .map(({ r }) => r);
}

/**
 * How many runs and what they cost together; `cost_usd` is null when no run reported one.
 * @param {{ cost_usd: number | null }[]} runs
 * @returns {{ count: number, cost_usd: number | null }}
 */
export function run_totals(runs) {
    const costs = runs.map(r => r.cost_usd).filter(c => typeof c === 'number' && Number.isFinite(c));
    return { count: runs.length, cost_usd: costs.length ? costs.reduce((a, b) => a + b, 0) : null };
}

/**
 * The judgments of the ticket's PRs at the judges' current versions (never a replay's), the
 * newest PR first, then the judges' order; each with its outcome (`judgment_kind`, 'none'
 * with no score) and the judge's label.
 * @param {Array<Record<string, any>>} results the project's eval_results
 * @param {number[]} prs from ticket_prs
 * @param {{ judges?: Array<{ judge: string, label: string, version: number }> }} [options]
 */
export function ticket_judgments(results, prs, { judges = JUDGES } = {}) {
    const mine = new Set(prs.map(Number));
    const order = new Map(judges.map((j, i) => [j.judge, i]));
    return current_results(results, judges)
        .filter(r => mine.has(Number(r.pr)) && !r.replay_label)
        .sort((a, b) => b.pr - a.pr || (order.get(a.judge) ?? 99) - (order.get(b.judge) ?? 99))
        .map(r => ({
            pr: Number(r.pr),
            judge: r.judge,
            label: judges.find(j => j.judge === r.judge)?.label ?? r.judge,
            kind: judgment_kind(r) ?? 'none',
            score: typeof r.score === 'number' ? r.score : null,
            reasoning: String(r.reasoning ?? ''),
            details: r.details ?? null
        }));
}

/**
 * Whether a repo's content may show on the (public) ticket page: only when GitHub says it's
 * public. A private or internal repo, or an answer that doesn't say (`private` missing), never
 * shows, so a token that reads private repos can't leak one.
 * @param {{ private?: unknown, visibility?: unknown } | null | undefined} repo GET /repos/{repo}
 */
export function is_public_repo(repo) {
    if (!repo || repo.private !== false) return false;
    return repo.visibility === undefined || repo.visibility === null || repo.visibility === 'public';
}

/**
 * What the Ticket section shows from GitHub's answers: the body (Markdown, '' when empty) only
 * for a public repo, else why not.
 * @param {{ private?: unknown, visibility?: unknown } | null | undefined} repo GET /repos/{repo}
 * @param {{ body?: string | null } | null | undefined} issue GET /repos/{repo}/issues/{n}
 * @returns {{ ok: true, body: string } | { ok: false, reason: 'private' | 'error' }}
 */
export function ticket_body(repo, issue) {
    if (!is_public_repo(repo)) return { ok: false, reason: 'private' };
    if (!issue) return { ok: false, reason: 'error' };
    return { ok: true, body: String(issue.body ?? '') };
}
