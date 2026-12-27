// Request changes on an agent's PR from a ticket's page (#227): the owner's words go back to the
// agents. agent-pipeline's `revise.yml` runs on `workflow_dispatch` with a `pr` input, needs the
// `review-changes` label and reads the owner's PR comments, so a request is, in this order: drop
// `review-ok` and add `review-changes` (first, so auto-merge can't merge meanwhile), post the
// text as a comment, start Revise. Pure but for the reads and writes, which take a `fetch`
// (tested in test/request-changes.test.mjs). The Server Action is app/ticket-actions.ts, the
// button components/request-changes.tsx. Nothing here writes to InvokeDB or logs a token.

import { pr_of } from './boards.mjs';
import { is_sandbox_row } from './boards-fetch.mjs';
import { active_agent_runs } from './pipeline-stage.mjs';

/** The longest request, in characters (GitHub's own limit for a comment is 65,536). */
export const TEXT_MAX = 10_000;
/** Revise works a PR this many times, then marks it `agent-stuck`. */
export const ROUNDS_MAX = 2;
/** What a comment of each revise round contains. */
export const ROUND_MARKER = '<!-- revise-round -->';
/** The workflow a request starts, in the PR's repo. */
export const REVISE_WORKFLOW = 'revise.yml';

const AGENT_PR_LABEL = 'agent-pr';
const STUCK_LABEL = 'agent-stuck';
const OK_LABEL = 'review-ok';
const CHANGES_LABEL = 'review-changes';

/** Comments are read a page of 100 at a time, at most this many pages. */
const COMMENT_PAGES = 30;

const API = 'https://api.github.com';

/**
 * The agents that push to a PR's branch and may run on the default branch, where GitHub doesn't
 * say which PR they're on: only their run-name does (`run_target`).
 */
const UNTIED_AGENTS = { revise: 'Revise', repair: 'Repair', resolve: 'Resolve' };

/**
 * The owner's text as it will be posted (line ends normalised, trimmed), or why it's refused.
 * @param {unknown} text
 * @returns {{ ok: true, text: string } | { ok: false, error: string }}
 */
export function check_text(text) {
    const clean = typeof text === 'string' ? normal(text) : '';
    if (!clean) return { ok: false, error: 'Write what should change first.' };
    if (clean.length > TEXT_MAX) {
        return { ok: false, error: `That’s over ${TEXT_MAX.toLocaleString('en-US')} characters; shorten it.` };
    }
    // It would count as a used round
    if (clean.includes(ROUND_MARKER)) return { ok: false, error: `Leave out ${ROUND_MARKER}: it marks a revise round.` };
    return { ok: true, text: clean };
}

const normal = text => String(text ?? '').replace(/\r\n?/g, '\n').trim();

/**
 * The open PR a ticket's page may send back, by the stored boards or the live copy: a PR's own
 * page, that PR; an issue's, its linked PR on the board when open, else the newest open
 * `agent-pr` PR of the live copy whose branch is `<issue>-…`. Null when there's none.
 * @param {{ kind?: string, repo?: string | null, number?: number | null, state?: string | null,
 *   pr?: number | null, pr_state?: string | null }} item the ticket's stored row
 * @param {{ prs?: Record<string, Record<number, { number: number, head: string, labels: string[] }>> }} [live]
 * @returns {number | null}
 */
export function request_pr(item, live = {}) {
    if (!item?.repo || !item.number) return null;
    if (item.kind === 'pr') {
        return String(item.state || 'open').toLowerCase() === 'open' ? Number(item.number) : null;
    }
    if (item.kind !== 'issue') return null;
    const linked = pr_of(item);
    if (linked && linked.state === 'open') return linked.number;
    const mine = Object.values(live.prs?.[item.repo] ?? {})
        .filter(p => p.head.startsWith(`${Number(item.number)}-`) && p.labels.includes(AGENT_PR_LABEL))
        .map(p => Number(p.number));
    return mine.length ? Math.max(...mine) : null;
}

/**
 * Who may send, on what, before GitHub is read: the owner's session, a ticket on the stored
 * boards (repo matched exactly, as the boards name it) and the PR those link to it. Never the
 * browser's repo or number alone.
 * @param {{
 *   session: { login: string, token: string } | null,
 *   owner: string,
 *   rows: any[],
 *   live?: any,
 *   repo: unknown,
 *   ticket: unknown,
 *   pr: unknown
 * }} o
 * @returns {{ ok: true, repo: string, pr: number, issue: number | null } | { ok: false, error: string }}
 */
export function check_request({ session, owner, rows, live, repo, ticket, pr }) {
    const login = session?.login;
    if (!session?.token || typeof login !== 'string' || !owner || login.toLowerCase() !== owner.toLowerCase()) {
        return { ok: false, error: 'Sign in as the owner to request changes.' };
    }
    const no = { ok: /** @type {const} */ (false), error: 'That isn’t a PR of a ticket on the boards.' };
    if (typeof repo !== 'string' || !Number.isInteger(ticket) || !Number.isInteger(pr)) return no;
    const item = (rows || []).find(
        r => r && r.kind !== 'draft' && r.repo === repo && Number(r.number) === ticket && !is_sandbox_row(r)
    );
    if (!item || request_pr(item, live) !== pr) return no;
    return {
        ok: true,
        repo,
        pr: /** @type {number} */ (pr),
        issue: item.kind === 'issue' ? Number(item.number) : null
    };
}

/** How many revise rounds a PR has had: its comments with the round marker. */
export function rounds_used(comments) {
    return (comments || []).filter(c => String(c?.body ?? '').includes(ROUND_MARKER)).length;
}

/**
 * Whether the owner's text is already on the PR for this round, so a retry doesn't post it
 * again: a comment of theirs with the same text, after the last revise round. The same words
 * after another round are a new request.
 * @param {any[]} comments the PR's comments, oldest first
 * @param {string} login the owner's
 * @param {string} text from check_text
 */
export function already_posted(comments, login, text) {
    for (let i = (comments || []).length - 1; i >= 0; i--) {
        const c = comments[i];
        const body = String(c?.body ?? '');
        if (body.includes(ROUND_MARKER)) return false;
        if (String(c?.user?.login ?? '').toLowerCase() === login.toLowerCase() && normal(body) === text) {
            return true;
        }
    }
    return false;
}

/**
 * Why the agent runs in progress rule a request out, or null: one is on this PR or its issue,
 * or a Revise, Repair or Resolve run is going that nothing ties to a PR or branch (a dispatched
 * or `workflow_run` one runs on the default branch, and its run-name doesn't say), which may be
 * on this one.
 * @param {Array<{ agent: string, pr: number | null, issue: number | null, named?: boolean }>} runs
 *   `active_agent_runs`
 * @param {{ pr: number, issue?: number | null }} target
 */
export function run_refusal(runs, { pr, issue = null }) {
    const mine = runs.find(r => r.pr === pr || (issue != null && r.issue === issue));
    if (mine) return `An agent run (${mine.agent}) is in progress on this PR; wait for it to finish.`;
    const untied = runs.find(r => r.agent in UNTIED_AGENTS && !r.named && r.pr == null && r.issue == null);
    if (untied) {
        return `A ${UNTIED_AGENTS[untied.agent]} run is going in this repo and GitHub doesn’t say for which PR; try again when it’s done.`;
    }
    return null;
}

/**
 * Whether GitHub's PR is one a request may act on: open, labelled `agent-pr`, its branch in the
 * repo itself (not a fork's).
 * @param {any} pr GET /repos/{repo}/pulls/{n}
 * @param {string} repo owner/name
 */
export function is_agent_pr(pr, repo) {
    return (
        !!pr &&
        pr.state === 'open' &&
        !pr.merged &&
        label_names(pr).includes(AGENT_PR_LABEL) &&
        String(pr.head?.repo?.full_name ?? '').toLowerCase() === repo.toLowerCase()
    );
}

const label_names = pr => (pr?.labels || []).map(l => String(typeof l === 'string' ? l : l?.name));

/**
 * @typedef {{ show: false }
 *   | { show: true, offer: boolean, reason: string | null, used: number }} RequestState
 */

/**
 * Where a PR stands for the button: `show` false when it isn't an open agent PR (nothing is
 * shown, nothing may be written), else the rounds used and whether it's offered, with the
 * reason when it isn't.
 * @param {{ pr: any, repo: string, issue?: number | null, comments: any[], runs: any[],
 *   workflow: { state?: string } | null }} o `runs` GitHub's runs in progress, queued or
 *   pending; `workflow` the repo's revise.yml, null without one
 * @returns {RequestState}
 */
export function request_state({ pr, repo, issue = null, comments, runs, workflow }) {
    if (!is_agent_pr(pr, repo)) return { show: false };
    const used = rounds_used(comments);
    const no = reason => ({ show: /** @type {const} */ (true), offer: false, reason, used });
    if (label_names(pr).includes(STUCK_LABEL)) return no('This PR is agent-stuck, and Revise skips those.');
    if (used >= ROUNDS_MAX) return no('Both revise rounds are used; Revise won’t take this PR again.');
    const open = [{ number: Number(pr.number), head: String(pr.head?.ref ?? '') }];
    const prefix = String(pr.head?.ref ?? '').match(/^(\d+)-/);
    const busy = run_refusal(active_agent_runs(repo, runs, open), {
        pr: Number(pr.number),
        issue: issue ?? (prefix ? Number(prefix[1]) : null)
    });
    if (busy) return no(busy);
    if (!workflow) return no(`This repo has no ${REVISE_WORKFLOW} to start.`);
    if (workflow.state && workflow.state !== 'active') return no('Revise is turned off in this repo.');
    return { show: true, offer: true, reason: null, used };
}

/** One GitHub call: the status (0 when GitHub didn't answer) and the JSON, if any. */
export async function call(f, token, method, path, body) {
    try {
        const res = await f(`${API}${path}`, {
            method,
            headers: {
                authorization: `Bearer ${token}`,
                accept: 'application/vnd.github+json',
                'x-github-api-version': '2022-11-28',
                'user-agent': 'agent-console',
                ...(body ? { 'content-type': 'application/json' } : {})
            },
            body: body ? JSON.stringify(body) : undefined,
            cache: 'no-store'
        });
        const data = res.status === 204 ? null : await res.json().catch(() => null);
        return { status: res.status, ok: res.status >= 200 && res.status < 300, data };
    } catch {
        return { status: 0, ok: false, data: null };
    }
}

/** A GitHub refusal in plain words: only its status and message. */
export function why({ status, data }) {
    if (!status) return 'GitHub didn’t answer';
    const said = typeof data?.message === 'string' ? `: ${data.message.slice(0, 200)}` : '';
    if (status === 401) return 'GitHub refused the sign-in (sign out and in again)';
    return `GitHub answered HTTP ${status}${said}`;
}

/**
 * Reads what the rules need from GitHub. A PR that isn't an open agent PR is all that's read.
 * Throws an Error saying why on a failed read, so nothing is ever decided on half of it.
 */
async function read_github({ fetch: f, token, repo, pr }) {
    const get = async (path, missing_ok = false) => {
        const res = await call(f, token, 'GET', path);
        if (missing_ok && res.status === 404) return null;
        if (!res.ok) throw new Error(why(res));
        return res.data;
    };
    const base = `/repos/${repo}`;
    const data = await get(`${base}/pulls/${pr}`);
    if (!is_agent_pr(data, repo)) return { pr: data, comments: [], runs: [], workflow: null, info: null };
    const comments = async () => {
        const all = [];
        for (let page = 1; page <= COMMENT_PAGES; page++) {
            const batch = await get(`${base}/issues/${pr}/comments?per_page=100&page=${page}`);
            all.push(...batch);
            if (batch.length < 100) return all;
        }
        throw new Error('the PR has too many comments to count its revise rounds');
    };
    const runs = async status => (await get(`${base}/actions/runs?status=${status}&per_page=100`)).workflow_runs;
    const [all, in_progress, queued, pending, workflow, info] = await Promise.all([
        comments(),
        runs('in_progress'),
        runs('queued'),
        // a run waiting on its concurrency group
        runs('pending'),
        get(`${base}/actions/workflows/${REVISE_WORKFLOW}`, true),
        get(base)
    ]);
    return { pr: data, comments: all, runs: [...in_progress, ...queued, ...pending], workflow, info };
}

/**
 * The button's state from GitHub, for the owner's ticket page (`check_request` first): the same
 * reads and rules the send goes through. Throws when GitHub can't be read.
 * @param {{ fetch?: typeof fetch, token: string, repo: string, pr: number, issue: number | null }} o
 * @returns {Promise<RequestState>}
 */
export async function read_request_state({ fetch: f = fetch, token, repo, pr, issue }) {
    const read = await read_github({ fetch: f, token, repo, pr });
    return request_state({ ...read, repo, issue });
}

/**
 * @typedef {{ ok: true, done: string[] }
 *   | { ok: false, error: string, done: string[], left: string[] }} SendResult
 */

/**
 * Sends the request with the owner's token (`check_request` and `check_text` first). GitHub is
 * read again and the rules applied before anything is written. The steps run in order and stop
 * at the first that fails, saying what was done and what wasn't; sending again finishes it: the
 * labels are only changed as needed and the comment isn't posted twice.
 * @param {{ fetch?: typeof fetch, token: string, login: string, repo: string, pr: number,
 *   issue: number | null, text: string }} o
 * @returns {Promise<SendResult>}
 */
export async function send_request({ fetch: f = fetch, token, login, repo, pr, issue, text }) {
    const refused = error => ({ ok: /** @type {const} */ (false), error, done: [], left: [] });
    let read;
    try {
        read = await read_github({ fetch: f, token, repo, pr });
    } catch (e) {
        return refused(`Couldn’t check the PR, so nothing was changed: ${/** @type {Error} */ (e).message}.`);
    }
    const state = request_state({ ...read, repo, issue });
    if (!state.show) return refused(`PR #${pr} isn’t an open agent PR; nothing was changed.`);
    if (!state.offer) return refused(`${state.reason} Nothing was changed.`);
    const branch = read.info?.default_branch;
    if (!branch) return refused('GitHub didn’t name the repo’s default branch; nothing was changed.');

    const base = `/repos/${repo}`;
    const write = (method, path, body) => call(f, token, method, `${base}${path}`, body);
    const posted = already_posted(read.comments, login, text);
    const steps = [];
    if (label_names(read.pr).includes(OK_LABEL)) {
        steps.push({
            todo: `remove ${OK_LABEL}`,
            done: `removed ${OK_LABEL}`,
            run: async () => {
                const res = await write('DELETE', `/issues/${pr}/labels/${OK_LABEL}`);
                // Already gone is what was asked for; any other 404 is a refusal
                const gone = res.status === 404 && /^label does not exist$/i.test(String(res.data?.message ?? ''));
                return gone ? { ...res, ok: true } : res;
            }
        });
    }
    steps.push(
        {
            todo: `add ${CHANGES_LABEL}`,
            done: `added ${CHANGES_LABEL}`,
            run: () => write('POST', `/issues/${pr}/labels`, { labels: [CHANGES_LABEL] })
        },
        posted
            ? {
                  todo: 'post your comment',
                  done: 'your comment was already there (not posted again)',
                  run: async () => ({ ok: true, status: 200, data: null })
              }
            : {
                  todo: 'post your comment',
                  done: 'posted your comment',
                  run: () => write('POST', `/issues/${pr}/comments`, { body: text })
              },
        {
            todo: 'start Revise',
            done: 'started Revise',
            run: () =>
                write('POST', `/actions/workflows/${REVISE_WORKFLOW}/dispatches`, {
                    ref: branch,
                    inputs: { pr: String(pr) }
                })
        }
    );

    const done = [];
    for (let i = 0; i < steps.length; i++) {
        const res = await steps[i].run();
        if (res.ok) {
            done.push(steps[i].done);
            continue;
        }
        const left = steps.slice(i).map(s => s.todo);
        // Without an answer the step may have happened
        const unsure = res.status === 0 || res.status >= 500 ? ' It may have happened anyway.' : '';
        return {
            ok: false,
            error: `Couldn’t ${steps[i].todo}: ${why(res)}.${unsure} Send again to finish; your comment won’t be posted twice.`,
            done,
            left
        };
    }
    return { ok: true, done };
}
