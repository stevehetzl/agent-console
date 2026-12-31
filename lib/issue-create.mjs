// Filing the Agent panel's draft issues on GitHub (#45): the checks every Create goes through,
// the links between drafts of one plan (`#draft-N`, and which of them a draft waits for), and the
// GitHub call. Pure but for `file_issue`, which takes its `fetch`; tested in
// test/issue-create.test.mjs. The Server Action (lib/issue-actions.ts) supplies the session and
// the boards' repos.

import { has_agent_queue } from './projects.mjs';

export const AGENT_LABEL = 'agent';
const MAX_TITLE = 256;
const MAX_BODY = 60000;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** The repos on the boards (the stored `board_items` rows' `repo`), lowercase → as spelled. */
export function board_repos(rows) {
    const out = new Map();
    for (const r of rows || []) {
        const repo = typeof r?.repo === 'string' ? r.repo.trim() : '';
        if (REPO.test(repo) && !out.has(repo.toLowerCase())) out.set(repo.toLowerCase(), repo);
    }
    return out;
}

/**
 * Checks a draft before it's filed: someone signed in (`session`, the owner's or null), a repo
 * on one of the boards (`repos`, from `board_repos`; never only what the browser sent), a
 * title. Returns `{ ok: true, issue: { repo, title, body, labels } }`, with `agent` added for
 * "hand to agents", or `{ ok: false, error }`. In a repo without an agent queue (`queues`, from
 * `queue_repos`; #462) "hand to agents" is refused.
 * @param {any} draft
 * @param {{ session: any, repos: Map<string, string>, queues?: Set<string> | null }} o
 */
export function check_draft(draft, { session, repos, queues = null }) {
    if (!session?.login || !session?.token) return { ok: false, error: 'Sign in as the owner to create issues.' };
    const d = draft && typeof draft === 'object' ? draft : {};
    const asked = typeof d.repo === 'string' ? d.repo.trim() : '';
    if (!asked) return { ok: false, error: 'The draft names no repo.' };
    const repo = REPO.test(asked) ? repos?.get(asked.toLowerCase()) : undefined;
    if (!repo) return { ok: false, error: `${asked} isn’t on any of the boards.` };
    const title = typeof d.title === 'string' ? d.title.trim() : '';
    if (!title) return { ok: false, error: 'The draft has no title.' };
    if (title.length > MAX_TITLE) return { ok: false, error: `The title is over ${MAX_TITLE} characters.` };
    const body = typeof d.body === 'string' ? d.body : '';
    if (body.length > MAX_BODY) return { ok: false, error: `The body is over ${MAX_BODY} characters.` };
    const labels = [];
    for (const l of Array.isArray(d.labels) ? d.labels : []) {
        const label = typeof l === 'string' ? l.trim() : '';
        if (label && label.length <= 50 && !labels.includes(label)) labels.push(label);
    }
    // Only the toggle hands it to the agents: an `agent` label in the draft itself doesn't
    const without = labels.filter(l => l.toLowerCase() !== AGENT_LABEL);
    if (d.agent === true) {
        if (!has_agent_queue(queues, repo)) {
            return { ok: false, error: `No agents work in ${repo}: use Create instead.` };
        }
        without.push(AGENT_LABEL);
    }
    return { ok: true, issue: { repo, title, body, labels: without } };
}

// A dependency line: "Blocked by" or "After" at the start of a line (after a list marker or bold,
// if any), then the list of what it waits for, drafts and real issues alike
const DEPENDENCY_LINE =
    /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?(?:\*\*|__)?(?:blocked by|after)(?:\*\*|__)?[ \t]*:?(?:\*\*|__)?[ \t]*/i;
const LIST_ITEM = /^(?:#draft-(\d+)|(?:[\w.-]+\/[\w.-]+)?#\d+)\b(?:[ \t]*\([^()]*\))?/;
const LIST_SEPARATOR = /^(?:[ \t]*(?:,(?:[ \t]*(?:and\b|&))?|&|\+)|[ \t]+and\b)[ \t]*/i;
const DRAFT_REF = /#draft-(\d+)\b/g;

/**
 * The drafts a body waits for (1-based, each once): those listed on its dependency lines, a line
 * starting "Blocked by" or "After" and then one or more `#draft-N`. The list ends at the first
 * other word, so `#draft-N` anywhere else is only a mention, which nothing waits for.
 */
export function blocked_by(body) {
    const out = [];
    for (const line of String(body || '').split('\n')) {
        const start = line.match(DEPENDENCY_LINE);
        let rest = start ? line.slice(start[0].length) : '';
        let item;
        while ((item = rest.match(LIST_ITEM))) {
            const n = item[1] === undefined ? null : Number(item[1]);
            if (n !== null && !out.includes(n)) out.push(n);
            rest = rest.slice(item[0].length);
            const separator = rest.match(LIST_SEPARATOR);
            if (!separator) break;
            rest = rest.slice(separator[0].length);
        }
    }
    return out;
}

const is_created = card => !!(card?.created?.repo && card.created.number);

/** The drafts (1-based) of a loop of dependency lines that draft `n` is in or waits for, or null. */
function find_loop(cards, n, path = [], clear = new Set()) {
    if (path.includes(n)) return path.slice(path.indexOf(n));
    if (clear.has(n)) return null;
    path.push(n);
    for (const d of blocked_by(cards[n - 1].body)) {
        // A draft that names itself, or one not in the plan, has its own error
        if (d === n || !cards[d - 1] || is_created(cards[d - 1])) continue;
        const loop = find_loop(cards, d, path, clear);
        if (loop) return loop;
    }
    path.pop();
    clear.add(n);
    return null;
}

const in_words = list => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : `${list[0]}`);
const draft_names = numbers => in_words(numbers.map(n => `draft ${n}`));

/** Why draft `n` (1-based) can't be created yet, going by its dependency lines, or null. */
function dependency_error(cards, n) {
    const deps = blocked_by(cards[n - 1].body);
    if (deps.includes(n)) return `It says it’s blocked by itself (draft ${n}): edit that line.`;
    const unknown = deps.filter(d => !cards[d - 1]);
    if (unknown.length) return `It says it’s blocked by ${draft_names(unknown)}, not in this plan: edit that line.`;
    const waiting = deps.filter(d => !is_created(cards[d - 1]));
    if (!waiting.length) return null;
    const loop = find_loop(cards, n);
    if (loop) {
        const names = in_words([...loop].sort((a, b) => a - b));
        return `Drafts ${names} block each other in a loop: edit one of them to break it.`;
    }
    const rest = waiting.length > 1 ? 'aren’t created yet: create those first' : 'isn’t created yet: create that first';
    return `It’s blocked by ${draft_names(waiting)}, which ${rest}.`;
}

/**
 * Fills in the links of draft `i` (0-based) to other drafts of its plan (`cards`, as shown:
 * `{ title, body, created }`). `#draft-N` is the Nth of them, and becomes `owner/name#number`
 * once that one is created. Only a dependency line (`blocked_by`) waits for one that isn't:
 * any other mention becomes that draft's current title in quotes, or "draft N" when there's no
 * title to give, so no `#draft-N` reaches GitHub. Returns `{ ok: true, body }`, or
 * `{ ok: false, error }` when a dependency line names the draft itself, one not in the plan, one
 * not created yet, or drafts that block each other.
 */
export function fill_refs(cards, i) {
    const error = dependency_error(cards, i + 1);
    if (error) return { ok: false, error };
    const body = String(cards[i].body || '').replace(DRAFT_REF, (whole, n) => {
        const card = cards[Number(n) - 1];
        if (is_created(card)) return `${card.created.repo}#${card.created.number}`;
        // A title may itself mention a draft
        const title = String(card?.title || '')
            .replace(DRAFT_REF, 'draft $1')
            .trim();
        return title ? `"${title}"` : `draft ${n}`;
    });
    return { ok: true, body };
}

/**
 * Which cards "Create all" files, in the order shown: the checked ones not created yet. A retry
 * runs it again, so drafts already created are skipped, never filed twice.
 */
export function to_create(cards) {
    return (cards || []).flatMap((c, i) => (c.include && !c.created ? [i] : []));
}

/**
 * Files the checked issue (`check_draft`'s) with the owner's token. Never retried: a retry
 * after GitHub created it would file it twice. First looks for an open issue with the same
 * title the owner opened in the last day, so a Create whose answer was lost doesn't file it
 * again; that one gets the asked-for labels it lacks (`agent` above all: "hand to agents" on a
 * draft filed before must still hand it over). Returns `{ ok: true, repo, number, url, existing }`
 * or `{ ok: false, error }`.
 */
export async function file_issue({ issue, session, fetch: f = fetch, now = Date.now() }) {
    const headers = {
        authorization: `Bearer ${session.token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28'
    };
    const api = `https://api.github.com/repos/${issue.repo}/issues`;
    try {
        const since = new Date(now - 24 * 3600 * 1000).toISOString();
        const q = new URLSearchParams({ state: 'open', creator: session.login, since, per_page: '100' });
        const seen = await f(`${api}?${q}`, { headers });
        if (seen.ok) {
            const same = (await seen.json()).find(i => !i.pull_request && i.title === issue.title);
            if (same) return add_missing_labels({ api, headers, issue, same, f });
        }
        const res = await f(api, {
            method: 'POST',
            headers: { ...headers, 'content-type': 'application/json' },
            body: JSON.stringify({ title: issue.title, body: issue.body, labels: issue.labels })
        });
        if (!res.ok) return { ok: false, error: github_error(res.status, await res.json().catch(() => ({}))) };
        const made = await res.json();
        return { ok: true, repo: issue.repo, number: made.number, url: made.html_url, existing: false };
    } catch {
        return { ok: false, error: 'Couldn’t reach GitHub. Try again.' };
    }
}

/**
 * The already-filed path: adds the labels `issue` asks for that `same` (GitHub's issue) lacks,
 * with the call the `agent` toggle makes. A refusal is an error naming the issue, so a retry
 * finds it again and tries the labels once more.
 */
async function add_missing_labels({ api, headers, issue, same, f }) {
    const done = { ok: true, repo: issue.repo, number: same.number, url: same.html_url, existing: true };
    const has = new Set((same.labels || []).map(l => String(typeof l === 'string' ? l : l?.name).toLowerCase()));
    const missing = issue.labels.filter(l => !has.has(l.toLowerCase()));
    if (!missing.length) return done;
    const res = await f(`${api}/${same.number}/labels`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ labels: missing })
    });
    if (res.ok) return done;
    const why = github_error(res.status, await res.json().catch(() => ({})));
    return { ok: false, error: `Already filed as ${issue.repo}#${same.number}, but adding ${missing.join(', ')} failed: ${why}` };
}

/** A GitHub refusal in plain words (no token, no headers: only its status and message). */
export function github_error(status, body) {
    const said = typeof body?.message === 'string' ? body.message.slice(0, 200) : '';
    if (status === 401) return 'GitHub refused the sign-in. Sign out and in again.';
    if (status === 403 || status === 404) {
        return `GitHub won’t let this sign-in file issues there (HTTP ${status}${said ? `: ${said}` : ''}).`;
    }
    if (status === 410) return 'Issues are turned off in that repo.';
    return `GitHub answered HTTP ${status}${said ? `: ${said}` : ''}.`;
}
