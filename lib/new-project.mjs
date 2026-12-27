// The rules of a new project: the summary of the New project workflow's run (#333,
// .github/workflows/new-project.yml: what agent-pipeline's bootstrap reports with `--summary`),
// and the console's page that starts it and follows it (#334, /projects/new: the form's checks,
// the dispatch, finding the run and its jobs' and steps' states). Pure but for `start_project`
// and `read_progress`, which take a `fetch` (tested in test/new-project.test.mjs and
// test/new-project-page.test.mjs). The Server Action is app/new-project-actions.ts.

import { SLUG } from './projects.mjs';
import { call, why } from './request-changes.mjs';

const LINKS = [
    ['repo', 'Repo'],
    ['board', 'Board'],
    ['first_issue', 'First issue'],
    ['production', 'Live']
];

// The steps are Markdown, but a `<n>` outside code would be read as a tag and vanish
const shown = step =>
    String(step)
        .split(/(`[^`]*`)/)
        .map((part, i) => (i % 2 ? part : part.replaceAll('<', '&lt;')))
        .join('');

function state_note(report) {
    if (report.dry_run) {
        const failed = report.ok ? '' : ' It failed: see the log.';
        return `Dry run: nothing was created. The plan is in the log of the "Run the bootstrap" step.${failed}`;
    }
    if (report.ok) return 'The bootstrap finished.';
    return "The bootstrap failed part way: below is what it got to. Start the run again with the same name; it skips what's done.";
}

/**
 * The run's summary, as Markdown.
 * @param {{ ok?: boolean, dry_run?: boolean, repo?: string | null, board?: string | null,
 *   first_issue?: string | null, production?: string | null, manual_steps?: string[] } | null} report
 *   the bootstrap's `--summary` JSON; null when it wrote none
 * @param {string} name the project's name
 */
export function summary_markdown(report, name) {
    const lines = [`## New project \`${name}\``, ''];
    if (!report) {
        lines.push('The bootstrap stopped without a report: see the log of the "Run the bootstrap" step.');
        return lines.join('\n');
    }
    lines.push(state_note(report), '');
    for (const [key, label] of LINKS) lines.push(`- ${label}: ${report[key] || '–'}`);
    const steps = report.manual_steps || [];
    if (steps.length) {
        lines.push('', '### Steps only a person can do', '');
        steps.forEach((step, i) => lines.push(`${i + 1}. ${shown(step)}`));
    }
    return lines.join('\n');
}

/** This repo, whose New project workflow the console starts. */
export const FACTORY_REPO = 'stevehetzl/agent-console';
export const FACTORY_WORKFLOW = 'new-project.yml';
/** Where a run is started by hand, such as one that stopped part way. */
export const FACTORY_WORKFLOW_URL = `https://github.com/${FACTORY_REPO}/actions/workflows/${FACTORY_WORKFLOW}`;

/** The longest name (`SLUG`, as the workflow checks it) and description. */
export const NAME_MAX = 40;
export const DESCRIPTION_MAX = 200;

/** A run's progress is read again this often while it goes. */
export const POLL_MS = 5_000;
/** How long the page waits for GitHub to list a run before it stops looking. */
export const MISSING_FOR_MS = 2 * 60_000;

/** How often, and how far apart, a run is looked for when a dispatch got no clear answer. */
const LOOKS = 5;
const LOOK_MS = 2_000;

const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The form's values as they'll be sent, or why they're refused: a name the workflow takes and a
 * description of at most `DESCRIPTION_MAX` characters, on one line.
 * @param {{ name?: unknown, description?: unknown, vercel?: unknown }} input
 * @returns {{ ok: true, name: string, description: string, vercel: boolean }
 *   | { ok: false, error: string }}
 */
export function check_input({ name, description, vercel }) {
    const no = error => ({ ok: /** @type {const} */ (false), error });
    if (typeof name !== 'string' || !SLUG.test(name)) {
        return no(
            `The name must be lower-case letters, digits and hyphens, not starting with a hyphen, ${NAME_MAX} at most.`
        );
    }
    const line = typeof description === 'string' ? description.replace(/[\s\p{Cc}]+/gu, ' ').trim() : '';
    if (!line) return no('Say in one line what the project is.');
    if (line.length > DESCRIPTION_MAX) return no(`The description is over ${DESCRIPTION_MAX} characters; shorten it.`);
    if (typeof vercel !== 'boolean') return no('Say whether to deploy to Vercel.');
    return { ok: true, name, description: line, vercel };
}

/** The page that follows one request, kept in the URL so a reload keeps it. */
export function progress_href(name, request) {
    return `/projects/new?${new URLSearchParams({ request, name })}`;
}

/**
 * The request the page's URL names, or null (then the form shows): both a name the workflow
 * takes and a request id as the console makes them.
 * @param {{ name?: string | string[], request?: string | string[] }} query
 * @returns {{ name: string, request: string } | null}
 */
export function parse_progress({ name, request }) {
    if (typeof name !== 'string' || typeof request !== 'string') return null;
    return SLUG.test(name) && REQUEST_ID.test(request) ? { name, request } : null;
}

/** The run's name, as the workflow's `run-name` makes it: what a run is found by. */
export function run_title(name, request) {
    return `New project ${name} [${request}]`;
}

/**
 * The run of one request among the workflow's runs, or null.
 * @param {any[]} runs GitHub's `workflow_runs`
 */
export function find_run(runs, name, request) {
    const title = run_title(name, request);
    return (runs || []).find(r => r?.display_title === title) ?? null;
}

/**
 * A run for this name that hasn't ended, started here or by hand, or null. `request` is its
 * request id when the console started it.
 * @param {any[]} runs GitHub's `workflow_runs`
 */
export function going_run(runs, name) {
    const bare = `New project ${name}`;
    for (const r of runs || []) {
        const title = String(r?.display_title ?? '');
        if (r?.status === 'completed' || (title !== bare && !title.startsWith(`${bare} [`))) continue;
        const request = title.slice(bare.length + 2, -1);
        return { request: REQUEST_ID.test(request) ? request : null };
    }
    return null;
}

/** @typedef {'waiting' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'skipped'} State */

/**
 * Where a job or step stands, from GitHub's status and conclusion.
 * @param {string | null | undefined} status
 * @param {string | null | undefined} conclusion
 * @returns {State}
 */
export function step_state(status, conclusion) {
    if (status === 'in_progress') return 'running';
    if (status !== 'completed') return 'waiting';
    if (conclusion === 'success' || conclusion === 'neutral') return 'succeeded';
    if (conclusion === 'skipped' || conclusion === 'cancelled') return conclusion;
    return 'failed';
}

/**
 * @typedef {{ name: string, state: State,
 *   steps: { number: number, name: string, state: State }[] }} JobView
 */

/**
 * A run's jobs and their steps with their states, as the page lists them.
 * @param {any[]} jobs GitHub's `jobs`
 * @returns {JobView[]}
 */
export function job_views(jobs) {
    return (jobs || []).map(job => ({
        name: String(job.name),
        state: step_state(job.status, job.conclusion),
        steps: (job.steps || []).map(s => ({
            number: Number(s.number),
            name: String(s.name),
            state: step_state(s.status, s.conclusion)
        }))
    }));
}

/**
 * Where a failed run stopped: the first failed step of the first failed job, else of a
 * cancelled one. Null when no job says (the run didn't get that far).
 * @param {JobView[]} jobs
 * @returns {{ job: string, step: string | null } | null}
 */
export function failed_step(jobs) {
    const job = jobs.find(j => j.state === 'failed') ?? jobs.find(j => j.state === 'cancelled');
    if (!job) return null;
    const step = job.steps.find(s => s.state === 'failed') ?? job.steps.find(s => s.state === 'cancelled');
    return { job: job.name, step: step?.name ?? null };
}

/** The repo's homepage as a link, or null: only an http(s) address, or a bare host. */
export function homepage_url(homepage) {
    const text = String(homepage ?? '').trim();
    if (/^https?:\/\/\S+$/i.test(text)) return text;
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(text) ? `https://${text}` : null;
}

/**
 * The new project's board among the repo's linked boards and the owner's boards of that name:
 * the open linked one titled like the project, else any open linked one, else the owner's open
 * one with that title. Null when there's none.
 * @param {any} data the GraphQL answer's `data` (`BOARD_QUERY`)
 * @param {string} name
 * @returns {string | null}
 */
export function board_url(data, name) {
    const open = list => (list?.nodes || []).filter(b => b && !b.closed && b.url);
    const titled = b => String(b.title).toLowerCase() === name.toLowerCase();
    const linked = open(data?.repository?.projectsV2);
    return (linked.find(titled) ?? linked[0] ?? open(data?.user?.projectsV2).find(titled))?.url ?? null;
}

const BOARD_QUERY = `query($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) { projectsV2(first: 10) { nodes { title url closed } } }
    user(login: $owner) { projectsV2(first: 20, query: $name) { nodes { title url closed } } }
}`;

/**
 * Whether the page keeps reading: until the run ends, and, while GitHub doesn't list it, until
 * the page gives up.
 * @param {string} state a `Progress`'s
 * @param {boolean} gave_up it has been missing for `MISSING_FOR_MS`
 */
export function keeps_polling(state, gave_up) {
    if (state === 'succeeded' || state === 'failed') return false;
    return !(state === 'missing' && gave_up);
}

const runs_path = `/repos/${FACTORY_REPO}/actions/workflows/${FACTORY_WORKFLOW}/runs?event=workflow_dispatch&per_page=50`;

const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * @typedef {{ ok: true, href: string }
 *   | { ok: false, error: string, rerun?: boolean, follow?: string }} StartResult
 *   `rerun`: point to the workflow on GitHub; `follow`: the page of a run that may be going
 */

/**
 * Starts the New project workflow with the owner's token. Refused, with nothing dispatched:
 * anyone but the owner (before GitHub is read), a bad name or description, a repo of that name
 * under the owner, or a run for that name still going. The repo is read with the owner's token,
 * which can't see private repos, and with the read token, which can. A dispatch is never sent
 * twice: without a clear answer the run is looked for by its request id.
 * @param {{
 *   fetch?: typeof fetch,
 *   wait?: (ms: number) => Promise<unknown>,
 *   session: { login: string, token: string } | null,
 *   owner: string,
 *   read_token: string,
 *   name: unknown,
 *   description: unknown,
 *   vercel: unknown,
 *   request: string
 * }} o `request` a random id (`crypto.randomUUID()`)
 * @returns {Promise<StartResult>}
 */
export async function start_project({ fetch: f = fetch, wait = sleep, session, owner, read_token, request, ...input }) {
    const no = (error, more = {}) => ({ ok: /** @type {const} */ (false), error, ...more });
    const login = session?.login;
    if (!session?.token || typeof login !== 'string' || !owner || login.toLowerCase() !== owner.toLowerCase()) {
        return no('Sign in as the owner to start a project.');
    }
    const checked = check_input(input);
    if (!checked.ok) return no(checked.error);
    const { name, description, vercel } = checked;
    const { token } = session;

    if (!read_token) {
        return no('GITHUB_READ_TOKEN isn’t set, so a private repo of that name couldn’t be seen; nothing was started.');
    }
    for (const t of [token, read_token]) {
        const res = await call(f, t, 'GET', `/repos/${login}/${name}`);
        if (res.ok) {
            return no(
                `${login}/${name} already exists. To finish a project that stopped part way, run New project again from GitHub with the same name.`,
                { rerun: true }
            );
        }
        if (res.status !== 404) return no(`Couldn’t check whether the repo exists: ${why(res)}. Nothing was started.`);
    }
    const listed = await call(f, token, 'GET', runs_path);
    if (!listed.ok) return no(`Couldn’t check the runs going: ${why(listed)}. Nothing was started.`);
    const going = going_run(listed.data?.workflow_runs, name);
    if (going) {
        return no(
            `A run for ${name} is already going.`,
            going.request ? { follow: progress_href(name, going.request) } : { rerun: true }
        );
    }

    const dispatches = `/repos/${FACTORY_REPO}/actions/workflows/${FACTORY_WORKFLOW}/dispatches`;
    const sent = await call(f, token, 'POST', dispatches, {
        ref: 'main',
        inputs: { name, description, vercel: String(vercel), request_id: request }
    });
    const href = progress_href(name, request);
    if (sent.ok) return { ok: true, href };
    // A refusal: nothing was started
    if (sent.status && sent.status < 500) return no(`Couldn’t start the workflow: ${why(sent)}.`);
    for (let i = 0; i < LOOKS; i++) {
        await wait(LOOK_MS);
        const res = await call(f, token, 'GET', runs_path);
        if (res.ok && find_run(res.data?.workflow_runs, name, request)) return { ok: true, href };
    }
    return no(`Couldn’t start the workflow: ${why(sent)}, and no run has appeared. Check before starting again.`, {
        follow: href
    });
}

/**
 * @typedef {{ repo: string | null, board: string | null, live: string | null, error: string | null }} Made
 * @typedef {{ state: 'missing' }
 *   | { state: 'unreadable', error: string }
 *   | { state: 'running' | 'succeeded' | 'failed', conclusion: string | null, url: string,
 *       jobs: JobView[], failed: { job: string, step: string | null } | null, made: Made | null }} Progress
 */

/**
 * What a successful run made, read from GitHub: the repo, its homepage (the live site) and its
 * board (with the read token: the sign-in's can't read Projects).
 * @returns {Promise<Made>}
 */
async function read_made({ f, token, read_token, owner, name }) {
    const [repo, board] = await Promise.all([
        call(f, token, 'GET', `/repos/${owner}/${name}`),
        read_token ? call(f, read_token, 'POST', '/graphql', { query: BOARD_QUERY, variables: { owner, name } }) : null
    ]);
    return {
        repo: repo.ok ? repo.data.html_url : null,
        live: repo.ok ? homepage_url(repo.data.homepage) : null,
        board: board?.ok ? board_url(board.data?.data, name) : null,
        error: repo.ok ? null : `Couldn’t read the new repo: ${why(repo)}. Reload to try again.`
    };
}

/**
 * How one request's run is going, read with the owner's token (`parse_progress` first).
 * @param {{ fetch?: typeof fetch, token: string, read_token: string, owner: string,
 *   name: string, request: string }} o
 * @returns {Promise<Progress>}
 */
export async function read_progress({ fetch: f = fetch, token, read_token, owner, name, request }) {
    const unreadable = res => ({
        state: /** @type {const} */ ('unreadable'),
        error: `Couldn’t read the run just now: ${why(res)}.`
    });
    const listed = await call(f, token, 'GET', runs_path);
    if (!listed.ok) return unreadable(listed);
    const run = find_run(listed.data?.workflow_runs, name, request);
    if (!run) return { state: 'missing' };
    const answer = await call(f, token, 'GET', `/repos/${FACTORY_REPO}/actions/runs/${run.id}/jobs?per_page=100`);
    if (!answer.ok) return unreadable(answer);
    const jobs = job_views(answer.data?.jobs);
    const state = run.status !== 'completed' ? 'running' : run.conclusion === 'success' ? 'succeeded' : 'failed';
    return {
        state,
        conclusion: run.conclusion ?? null,
        url: run.html_url,
        jobs,
        failed: state === 'failed' ? failed_step(jobs) : null,
        made: state === 'succeeded' ? await read_made({ f, token, read_token, owner, name }) : null
    };
}
