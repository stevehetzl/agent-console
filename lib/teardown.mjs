// Tearing a project down from Admin (#373): the console walks the owner through deleting the
// repo, the Vercel project, the board and the local checkouts (#381) by hand, then removes the
// `projects` row itself. It holds no token that can delete repos, and can't reach the owner's
// computers. Here are the protected repos, the repo check, what the
// page reads from GitHub, what its URL keeps, and the one write's rules. Pure but for the reads
// and `remove_project`, which take a `fetch` (tested in test/teardown.test.mjs). The page is
// app/admin/projects/[slug]/teardown, the Server Action app/teardown-actions.ts.

import { homepage_url } from './new-project.mjs';
import { SLUG } from './projects.mjs';
import { call, why } from './request-changes.mjs';

/** The repos whose project is never torn down here, by name (whoever owns them). */
export const PROTECTED_REPOS = [
    'invoke-db',
    'agent-console',
    'agent-pipeline',
    'dash',
    'docket',
    'pipeline-sandbox'
];

/** The Vercel team the projects' sites are in. */
export const VERCEL_TEAM = 'steve-cfd0';

/** How long the bridge takes to delete its clone of a gone repo (bridge/lib.mjs `DISCOVER_MS`). */
export const BRIDGE_CLONE_MINUTES = 5;

/** Where the owner's computers keep a repo's checkout, which only the owner can delete (#381). */
export const checkout_folder = repo => `~/dev/${repo.split('/')[1]}`;

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const is_repo = repo => typeof repo === 'string' && REPO.test(repo) && !/(^|\/)\.{1,2}(\/|$)/.test(repo);
const same_repo = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

/**
 * Whether a `projects` row's repo (`owner/name`) is protected. Anything that doesn't read as a
 * repo counts as protected: it can't be checked.
 * @param {unknown} repo
 */
export function is_protected(repo) {
    const text = String(repo ?? '').trim();
    if (!is_repo(text)) return true;
    return PROTECTED_REPOS.includes(text.split('/')[1].toLowerCase());
}

/** A project's teardown page. */
export function teardown_path(slug) {
    return `/admin/projects/${encodeURIComponent(slug)}/teardown`;
}

export const repo_settings_url = repo => `https://github.com/${repo}/settings`;
/** The Vercel project is named after the repo (agent-pipeline's new project). */
export const vercel_settings_url = repo =>
    `https://vercel.com/${VERCEL_TEAM}/${repo.split('/')[1].toLowerCase()}/settings`;
/** The repo owner's board, and its settings, where it's deleted. */
export const board_page_url = (repo, number) => `https://github.com/users/${repo.split('/')[0]}/projects/${number}`;
export const board_settings_url = (repo, number) => `${board_page_url(repo, number)}/settings`;

/**
 * @typedef {{ repo: string | null, board: number | null, site: string | null,
 *   vercel: boolean | null }} Links
 *   what the checklist's links need, so they outlive the repo; null is "not known"
 */

/**
 * The links the page's URL keeps; anything that isn't what `teardown_href` writes is dropped.
 * @param {Record<string, string | string[] | undefined>} query
 * @returns {Links}
 */
export function parse_links({ repo, board, site, vercel }) {
    const number = typeof board === 'string' && /^[1-9]\d{0,8}$/.test(board) ? Number(board) : null;
    return {
        repo: is_repo(repo) ? /** @type {string} */ (repo) : null,
        board: number,
        site: typeof site === 'string' && /^https?:\/\/\S+$/i.test(site) ? site : null,
        vercel: vercel === '1' ? true : vercel === '0' ? false : null
    };
}

/**
 * The teardown page with its links in the URL, so a reload after the repo is gone keeps them.
 * @param {string} slug
 * @param {Links} links
 */
export function teardown_href(slug, { repo, board, site, vercel }) {
    const query = new URLSearchParams();
    if (repo) query.set('repo', repo);
    if (board) query.set('board', String(board));
    if (site) query.set('site', site);
    if (vercel !== null) query.set('vercel', vercel ? '1' : '0');
    const text = query.toString();
    return text ? `${teardown_path(slug)}?${text}` : teardown_path(slug);
}

/** @typedef {'gone' | 'exists' | 'unknown'} RepoState */

/**
 * Whether the repo is gone, from the HTTP status of reading it with each token: it exists when
 * any read found it, it's gone only when every one answered 404, and anything else (no answer,
 * a refusal, a rate limit) is "couldn't check", never gone.
 * @param {number[]} statuses
 * @returns {RepoState}
 */
export function repo_answer(statuses) {
    if (statuses.some(s => s >= 200 && s < 300)) return 'exists';
    return statuses.length && statuses.every(s => s === 404) ? 'gone' : 'unknown';
}

/**
 * Reads the repo with the owner's token and with the read token: the sign-in's `public_repo`
 * gets a 404 for a private repo that exists, so without the read token nothing counts as gone.
 * @param {{ fetch?: typeof fetch, token: string, read_token: string, repo: string }} o
 * @returns {Promise<{ state: RepoState, error: string | null }>}
 */
export async function read_repo_state({ fetch: f = fetch, token, read_token, repo }) {
    const own = await call(f, token, 'GET', `/repos/${repo}`);
    const reads = [own];
    if (read_token) reads.push(await call(f, read_token, 'GET', `/repos/${repo}`));
    let state = repo_answer(reads.map(r => r.status));
    if (state === 'gone' && !read_token) state = 'unknown';
    if (state !== 'unknown') return { state, error: null };
    const failed = reads.find(r => r.status !== 404);
    return { state, error: failed ? why(failed) : 'GITHUB_READ_TOKEN isn’t set, so a private repo couldn’t be seen' };
}

const LOSSES_QUERY = `query($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) {
        homepageUrl
        defaultBranchRef { name target { ... on Commit { history { totalCount } } } }
        openIssues: issues(states: OPEN) { totalCount }
        closedIssues: issues(states: CLOSED) { totalCount }
        openPrs: pullRequests(states: OPEN) { totalCount }
        closedPrs: pullRequests(states: [CLOSED, MERGED]) { totalCount }
        deployments(last: 20) { nodes { creator { login } } }
        projectsV2(first: 10) { nodes { number title closed } }
    }
    user(login: $owner) { projectsV2(first: 20, query: $name) { nodes { number title closed } } }
}`;

/**
 * The project's board: an open one titled like the repo (linked to it, else the owner's), else
 * the only open one linked. Several linked boards with another title could be shared ones, so
 * none of those is picked. After the repo is gone, the owner's board of that name is left.
 * @param {any} data the GraphQL answer's `data` (`LOSSES_QUERY`)
 * @param {string} name the repo's name
 * @returns {{ number: number, title: string } | null}
 */
export function pick_board(data, name) {
    const open = list => (list?.nodes || []).filter(b => b && !b.closed && Number.isInteger(b.number));
    const titled = b => String(b.title).toLowerCase() === name.toLowerCase();
    const linked = open(data?.repository?.projectsV2);
    const found =
        linked.find(titled) ?? open(data?.user?.projectsV2).find(titled) ?? (linked.length === 1 ? linked[0] : null);
    return found ? { number: found.number, title: String(found.title) } : null;
}

/** Whether Vercel deploys the repo: it made a deployment, or the site is a vercel.app one. */
export function has_vercel(repository) {
    const deployed = (repository?.deployments?.nodes || []).some(d => /^vercel(\[bot\])?$/i.test(d?.creator?.login ?? ''));
    const site = homepage_url(repository?.homepageUrl);
    return deployed || (!!site && /^https?:\/\/[^/]+\.vercel\.app(\/|$)/i.test(site));
}

/**
 * @typedef {{ branch: string | null, commits: number, open_issues: number, closed_issues: number,
 *   open_prs: number, closed_prs: number }} Losses
 * @typedef {{ state: RepoState, error: string | null, losses: Losses | null, losses_error: string | null,
 *   board: { number: number, title: string | null } | null, links: Links }} Teardown
 */

/**
 * What the teardown page shows: whether the repo is gone, what would be lost with it, its board
 * and its site. While the repo can be read, what GitHub says wins over the URL's links.
 * @param {{ fetch?: typeof fetch, token: string, read_token: string, repo: string,
 *   url: Links }} o `url` from `parse_links`
 * @returns {Promise<Teardown>}
 */
export async function read_teardown({ fetch: f = fetch, token, read_token, repo, url }) {
    const [owner, name] = repo.split('/');
    const [checked, answer] = await Promise.all([
        read_repo_state({ fetch: f, token, read_token, repo }),
        read_token
            ? call(f, read_token, 'POST', '/graphql', { query: LOSSES_QUERY, variables: { owner, name } })
            : null
    ]);
    const data = answer?.ok ? answer.data?.data : null;
    const found = data?.repository ?? null;
    const losses = found
        ? {
              branch: found.defaultBranchRef?.name ?? null,
              commits: found.defaultBranchRef?.target?.history?.totalCount ?? 0,
              open_issues: found.openIssues.totalCount,
              closed_issues: found.closedIssues.totalCount,
              open_prs: found.openPrs.totalCount,
              closed_prs: found.closedPrs.totalCount
          }
        : null;
    let losses_error = null;
    if (!losses && checked.state !== 'gone') {
        if (!answer) losses_error = 'GITHUB_READ_TOKEN isn’t set';
        else if (!answer.ok) losses_error = why(answer);
        else losses_error = String(answer.data?.errors?.[0]?.message ?? 'GitHub named no repo').slice(0, 200);
    }
    const mine = same_repo(url.repo, repo) ? url : { board: null, site: null, vercel: null };
    const picked = data ? pick_board(data, name) : null;
    const board = picked ?? (mine.board ? { number: mine.board, title: null } : null);
    return {
        ...checked,
        losses,
        losses_error,
        board,
        links: {
            repo,
            board: board?.number ?? null,
            site: found ? homepage_url(found.homepageUrl) : mine.site,
            vercel: found ? has_vercel(found) : mine.vercel
        }
    };
}

/** Whether the owner typed the project's name, which confirms removing it. */
export function name_matches(typed, slug) {
    return typeof typed === 'string' && typed.trim() === slug;
}

/**
 * The one `projects` row to delete: the first with this slug and this repo, or null.
 * @param {any[]} rows
 */
export function match_row(rows, slug, repo) {
    return (rows || []).find(r => r?.project === slug && same_repo(r.repo, repo)) ?? null;
}

/** @typedef {{ ok: true } | { ok: false, error: string }} RemoveResult */

/**
 * Removes a torn-down project's `projects` row. Refused, with nothing deleted: anyone but the
 * owner (before anything is read), a protected repo (the one sent, or any the slug's rows
 * name), a name not typed, or a repo that exists or couldn't be checked. Deletes exactly one
 * row, matched on slug and repo; one already gone is a success.
 * @param {{
 *   fetch?: typeof fetch,
 *   session: { login: string, token: string } | null,
 *   owner: string,
 *   read_token: string,
 *   slug: unknown,
 *   repo: unknown,
 *   typed: unknown,
 *   read_rows: () => Promise<any[]>,
 *   delete_row: ((id: string) => Promise<unknown>) | null
 * }} o `delete_row` null without a key that may write `projects`
 * @returns {Promise<RemoveResult>}
 */
export async function remove_project({ fetch: f = fetch, session, owner, read_token, slug, repo, typed, read_rows, delete_row }) {
    const no = error => ({ ok: /** @type {const} */ (false), error });
    const login = session?.login;
    if (!session?.token || typeof login !== 'string' || !owner || login.toLowerCase() !== owner.toLowerCase()) {
        return no('Sign in as the owner to remove a project.');
    }
    if (typeof slug !== 'string' || !SLUG.test(slug) || !is_repo(repo)) return no('That isn’t a project.');
    const name = /** @type {string} */ (repo);
    const refused = 'That project is protected: it can’t be torn down here.';
    if (is_protected(name)) return no(refused);
    let rows;
    try {
        rows = await read_rows();
    } catch {
        return no('Couldn’t read the projects just now; nothing was removed.');
    }
    const named = rows.filter(r => r?.project === slug);
    if (named.some(r => is_protected(r.repo))) return no(refused);
    if (!name_matches(typed, slug)) return no(`Type ${slug} to confirm; nothing was removed.`);
    const checked = await read_repo_state({ fetch: f, token: session.token, read_token, repo: name });
    if (checked.state === 'exists') return no(`${name} still exists. Delete it first; nothing was removed.`);
    if (checked.state !== 'gone') {
        return no(`Couldn’t check that ${name} is gone: ${checked.error}. Nothing was removed.`);
    }
    const row = match_row(rows, slug, name);
    if (!row) {
        return named.length ? no(`${slug} now names another repo. Reload the page; nothing was removed.`) : { ok: true };
    }
    if (!delete_row) return no('INVOKEDB_PROJECTS_KEY isn’t set, so the row can’t be removed here.');
    try {
        await delete_row(row._id);
    } catch {
        // It may have gone anyway (a lost answer, or removed meanwhile)
        const still = await read_rows().then(
            all => !!match_row(all, slug, name),
            () => true
        );
        if (still) return no('InvokeDB didn’t remove the row. Try again.');
    }
    return { ok: true };
}
