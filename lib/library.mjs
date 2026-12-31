// The Library page's rules (#228, app/library): which files are documents and in which tab
// (#273: Context, the workspace repo's plans and handoffs; Instructions, what the agents are
// told), the folder trees and their filter, the links between documents, their images and what
// the image route answers (#274), the request that reads when a repo's documents last changed
// and what a refused read says. Pure and tested
// (test/library.test.mjs, on made-up documents: the repo is private, so none of its text or
// names belong here); the two tabs' reads take their readers as an argument. The requests are
// lib/library-read.ts; nothing here logs.

import { short_repo } from './boards.mjs';
import { is_sandbox_project } from './projects.mjs';

/** The private repo whose Markdown the Library shows. */
export const LIBRARY_REPO = 'stevehetzl/workspace';

/** A repo whose agents' instructions show though it isn't a project. */
export const PIPELINE_REPO = 'stevehetzl/agent-pipeline';

/** Where what Chat is told lives, shown under Instructions as `CHAT_NAME`. */
export const CHAT_REPO = 'stevehetzl/agent-console';
export const CHAT_PATH = 'bridge/planner-prompt.md';
export const CHAT_NAME = 'Chat';

/** The workspace repo's name in addresses and folders. */
const WORKSPACE = short_repo(LIBRARY_REPO);

/** At most this many documents' times are asked for in one request; the rest show none. */
export const MAX_TIMED = 300;

/**
 * @typedef {{ path: string, sha: string }} Doc
 * @typedef {{ name: string, path: string, href: string, at: string | null, ago: string | null }} TreeFile
 * @typedef {{ name: string, path: string, count: number, folders: TreeFolder[], files: TreeFile[] }} TreeFolder
 * @typedef {{ key: string, repo: string, instructions: boolean, chat: boolean }} Source
 *   a repo the Library reads: `key` names it in addresses and folders; with `instructions` its
 *   AGENTS.md and skills show, with `chat` what Chat is told does
 * @typedef {{ root: TreeFolder | null, truncated: boolean, failures: string[] }} Side
 *   one tab's tree (null when nothing could be read) and what went wrong
 * @typedef {{
 *   tree: (repo: string) => Promise<{ docs: Doc[], truncated: boolean }>,
 *   text: (repo: string, sha: string) => Promise<string>,
 *   times: (repo: string, paths: string[]) => Promise<Record<string, string>>
 * }} Readers
 */

/**
 * Whether a string can name a document: a relative `.md` path with no empty, `.` or `..` part,
 * no backslash and no control character. Being one doesn't mean the repo has it (`find_doc`).
 * @param {unknown} path
 * @returns {path is string}
 */
export function is_doc_path(path) {
    return is_repo_path(path) && /\.md$/i.test(path);
}

/**
 * Whether a string can name a file of a repo: relative, with no empty, `.` or `..` part, no
 * backslash and no control character.
 * @param {unknown} path
 * @returns {path is string}
 */
function is_repo_path(path) {
    if (typeof path !== 'string' || !path || path.length > 500) return false;
    if (/[\u0000-\u001f\u007f\\]/.test(path)) return false;
    return path.split('/').every(part => part !== '' && part !== '.' && part !== '..');
}

/**
 * The documents in a git tree (`GET /repos/{repo}/git/trees/HEAD?recursive=1`): its `.md`
 * files, never a symlink (mode 120000), a submodule or a folder.
 * @param {Array<{ path?: string, mode?: string, type?: string, sha?: string }> | null | undefined} entries
 * @returns {Doc[]}
 */
export function docs_of_tree(entries) {
    return files_of_tree(entries, is_doc_path);
}

/**
 * The pictures in a git tree (#274): its files of a type the Library shows, never a symlink.
 * @param {Parameters<typeof docs_of_tree>[0]} entries
 * @returns {Doc[]}
 */
export function images_of_tree(entries) {
    return files_of_tree(entries, path => image_type(path) !== null);
}

/**
 * @param {Array<{ path?: string, mode?: string, type?: string, sha?: string }> | null | undefined} entries
 * @param {(path: unknown) => boolean} wanted
 * @returns {Doc[]}
 */
function files_of_tree(entries, wanted) {
    return (entries ?? [])
        .filter(e => e.type === 'blob' && (e.mode === '100644' || e.mode === '100755') && wanted(e.path) && e.sha)
        .map(e => ({ path: /** @type {string} */ (e.path), sha: /** @type {string} */ (e.sha) }));
}

/**
 * The repo's document at exactly this path, or null.
 * @param {Doc[]} docs
 * @param {unknown} path
 * @returns {Doc | null}
 */
export function find_doc(docs, path) {
    if (!is_doc_path(path)) return null;
    return docs.find(d => d.path === path) ?? null;
}

/**
 * Whether a path is one of a repo's instructions for agents: its root `AGENTS.md` or
 * `CLAUDE.md`, or a Markdown file of its skills (`.agents/skills/`).
 * @param {string} path
 */
export function is_instruction_path(path) {
    return path === 'AGENTS.md' || path === 'CLAUDE.md' || /^\.agents\/skills\/.+\.md$/i.test(path);
}

/**
 * Whether a `CLAUDE.md` only imports `AGENTS.md` (headings and comments aside), so it adds
 * nothing to show.
 * @param {string} text
 */
export function only_imports_agents(text) {
    const lines = String(text)
        .replace(/<!--[\s\S]*?-->/g, '')
        .split('\n')
        .map(line => line.trim())
        .filter(line => line && !/^#{1,6}\s/.test(line));
    return lines.length > 0 && lines.every(line => /^@(\.\/)?AGENTS\.md$/.test(line));
}

/**
 * The repos the Library reads: the workspace, each active project's (never the sandbox),
 * agent-pipeline, and this one for what Chat is told. A repo appears once, under its name
 * (with its owner when another already has that name).
 * @param {Array<{ project: string, repo: string }>} projects the active ones
 * @returns {Source[]}
 */
export function library_sources(projects) {
    /** @type {Source[]} */
    const out = [];
    const source = (/** @type {string} */ repo) => {
        let found = out.find(s => s.repo.toLowerCase() === repo.toLowerCase());
        if (!found) {
            const name = short_repo(repo);
            const taken = out.some(s => s.key.toLowerCase() === name.toLowerCase());
            found = { key: taken ? repo : name, repo, instructions: false, chat: false };
            out.push(found);
        }
        return found;
    };
    source(LIBRARY_REPO).instructions = true;
    for (const p of projects) if (!is_sandbox_project(p)) source(p.repo).instructions = true;
    source(PIPELINE_REPO).instructions = true;
    source(CHAT_REPO).chat = true;
    return out;
}

/**
 * The files of a repo's tree the Library may open: every document of the workspace, and of any
 * other repo only its instructions and what Chat is told.
 * @param {Source} source
 * @param {Doc[]} docs the repo's own tree (`docs_of_tree`)
 * @returns {Doc[]}
 */
export function allowed_docs(source, docs) {
    if (source.repo === LIBRARY_REPO) return docs;
    return docs.filter(
        d => (source.instructions && is_instruction_path(d.path)) || (source.chat && d.path === CHAT_PATH)
    );
}

/** A path as part of an address: every part encoded, the slashes kept readable. */
const encode_path = (/** @type {string} */ path) => path.split('/').map(encodeURIComponent).join('/');

/**
 * A document's address in the Library. A workspace one that isn't an instruction keeps the
 * short `/library?doc=<path>`; an instruction names its tab, and its repo when that isn't the
 * workspace.
 * @param {string} path
 * @param {string} [key] the repo's `Source.key`
 */
export function doc_href(path, key = WORKSPACE) {
    const workspace = key === WORKSPACE;
    if (workspace && !is_instruction_path(path)) return `/library?doc=${encode_path(path)}`;
    const repo = workspace ? '' : `&repo=${encode_path(key)}`;
    return `/library?tab=instructions${repo}&doc=${encode_path(path)}`;
}

/**
 * What an address shows: the tab, the repo (`Source.key`) and the document's path. With a
 * document the tab is the one it's in, so an old `?doc=` link lands on the right one.
 * @param {{ tab?: unknown, repo?: unknown, doc?: unknown }} params
 * @returns {{ tab: 'context' | 'instructions', repo: string, doc: string | null }}
 */
export function library_view({ tab, repo, doc }) {
    const key = typeof repo === 'string' && repo ? repo : WORKSPACE;
    const path = typeof doc === 'string' && doc ? doc : null;
    const instructions = path ? key !== WORKSPACE || is_instruction_path(path) : tab === 'instructions';
    return { tab: instructions ? 'instructions' : 'context', repo: key, doc: path };
}

/**
 * A document on GitHub, on the default branch.
 * @param {string} path
 * @param {string} [repo] owner/name
 */
export function doc_github_url(path, repo = LIBRARY_REPO) {
    return `https://github.com/${repo}/blob/HEAD/${encode_path(path)}`;
}

/**
 * How a document is named to Claude on the Mac mini, which reads the repos: `<repo>/<path>`
 * ("Chat about this").
 * @param {string} path
 * @param {string} [repo] owner/name, or the name alone
 */
export function doc_ref(path, repo = LIBRARY_REPO) {
    return `${short_repo(repo)}/${path}`;
}

/**
 * The document a relative link in another one points to, or null: not a relative link (a
 * scheme, `//host`, only `#anchor`), above the repo's root, or no such document. A leading `/`
 * is the repo's root, as on GitHub; an anchor or query is dropped.
 * @param {string} from the document holding the link
 * @param {string} href the link as written
 * @param {ReadonlySet<string>} paths the repo's documents
 * @returns {string | null}
 */
export function resolve_doc_link(from, href, paths) {
    let link = String(href ?? '');
    if (link.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(link)) return null;
    link = link.split('#')[0].split('?')[0];
    if (!link) return null;
    try {
        link = decodeURIComponent(link);
    } catch {
        return null;
    }
    const parts = link.startsWith('/') ? [] : from.split('/').slice(0, -1);
    for (const part of link.split('/')) {
        if (part === '' || part === '.') continue;
        if (part !== '..') parts.push(part);
        else if (parts.length) parts.pop();
        else return null;
    }
    const target = parts.join('/');
    return paths.has(target) ? target : null;
}

/**
 * Where a link written in a document goes (#274): `#section` to a heading of the same one,
 * another document of the repo to its Library address, its `#section` kept, anything else
 * nowhere.
 * @param {string} from the document holding the link
 * @param {string} href the link as written
 * @param {ReadonlySet<string>} paths the repo's documents
 * @param {string} [key] the repo's `Source.key`
 * @returns {string | null}
 */
export function doc_link(from, href, paths, key) {
    const link = String(href ?? '');
    const hash = link.indexOf('#');
    const anchor = hash >= 0 && hash < link.length - 1 ? link.slice(hash) : '';
    if (hash === 0) return anchor || null;
    const target = resolve_doc_link(from, link, paths);
    return target ? `${doc_href(target, key)}${anchor}` : null;
}

/** The pictures the Library shows, by their file's ending. */
const IMAGE_TYPES = new Map([
    ['png', 'image/png'],
    ['jpg', 'image/jpeg'],
    ['jpeg', 'image/jpeg'],
    ['gif', 'image/gif'],
    ['webp', 'image/webp'],
    ['svg', 'image/svg+xml']
]);

/**
 * The type a picture at this path is sent as, or null when it isn't one the Library shows.
 * @param {unknown} path
 * @returns {string | null}
 */
export function image_type(path) {
    if (!is_repo_path(path)) return null;
    return IMAGE_TYPES.get(/\.([^./]+)$/.exec(path)?.[1].toLowerCase() ?? '') ?? null;
}

/**
 * The address of a repo's picture on the console (app/library/image).
 * @param {string} path
 * @param {string} [key] the repo's `Source.key`
 */
export function image_href(path, key = WORKSPACE) {
    return `/library/image?${new URLSearchParams({ repo: key, path })}`;
}

/** On every answer of the image route: nothing keeps it, and its type is the one said. */
const PRIVATE_HEADERS = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' };

/** Lets an SVG opened by itself run nothing and load nothing. */
export const IMAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

/**
 * What the image route answers (#274): the bytes of a picture in the tree of one of the
 * Library's repos, for the owner alone. Nothing is read before `signed_in` says so, and only a
 * path of an image type that the repo's own tree holds is fetched, by the blob the tree names.
 * @param {{ repo: string | null, path: string | null }} asked the address's `repo` (a
 *   `Source.key`, the workspace without one) and `path`
 * @param {{
 *   signed_in: () => Promise<boolean>,
 *   can_read: () => boolean,
 *   projects: () => Promise<Array<{ project: string, repo: string }>>,
 *   tree: (repo: string) => Promise<{ images: Doc[] }>,
 *   bytes: (repo: string, sha: string) => Promise<BodyInit | null>
 * }} deps
 * @returns {Promise<Response>}
 */
export async function image_response({ repo, path }, deps) {
    const refuse = (/** @type {number} */ status, /** @type {string} */ why) =>
        new Response(why, {
            status,
            headers: { ...PRIVATE_HEADERS, 'content-type': 'text/plain; charset=utf-8' }
        });
    const none = () => refuse(404, 'No such image.');
    if (!(await deps.signed_in())) return refuse(401, 'Sign in first.');
    const type = image_type(path);
    if (!type || !deps.can_read()) return none();
    const key = repo || WORKSPACE;
    let source = library_sources([])[0];
    if (key !== source.key) {
        const list = await deps.projects().catch(() => null);
        const found = library_sources(list ?? []).find(s => s.key === key);
        if (!found) return list ? none() : refuse(503, 'Couldn’t read the projects just now.');
        source = found;
    }
    try {
        const image = (await deps.tree(source.repo)).images.find(i => i.path === path);
        if (!image) return none();
        return new Response(await deps.bytes(source.repo, image.sha), {
            headers: { ...PRIVATE_HEADERS, 'content-type': type, 'content-security-policy': IMAGE_CSP }
        });
    } catch {
        return refuse(502, 'Couldn’t read it from GitHub just now.');
    }
}

/**
 * The one GraphQL request for when each of a repo's documents last changed: the newest commit on
 * the default branch touching each path (`MAX_TIMED` at most). The paths go as variables.
 * @param {string[]} paths
 * @param {string} [repo] owner/name
 * @returns {{ query: string, variables: Record<string, string> }}
 */
export function times_query(paths, repo = LIBRARY_REPO) {
    const [owner, name] = repo.split('/');
    /** @type {Record<string, string>} */
    const variables = { owner, name };
    const declared = ['$owner: String!', '$name: String!'];
    const fields = paths.slice(0, MAX_TIMED).map((path, i) => {
        variables[`p${i}`] = path;
        declared.push(`$p${i}: String!`);
        return `f${i}: history(first: 1, path: $p${i}) { nodes { committedDate } }`;
    });
    const query = `query(${declared.join(', ')}) { repository(owner: $owner, name: $name) { defaultBranchRef { target { ... on Commit { ${fields.join(' ')} } } } } }`;
    return { query, variables };
}

/**
 * The answer to `times_query` as path → time; a path GitHub didn't answer for is left out.
 * @param {any} data the answer's `data`
 * @param {string[]} paths as given to `times_query`
 * @returns {Record<string, string>}
 */
export function parse_times(data, paths) {
    const commit = data?.repository?.defaultBranchRef?.target;
    /** @type {Array<[string, string]>} */
    const out = [];
    paths.slice(0, MAX_TIMED).forEach((path, i) => {
        const at = commit?.[`f${i}`]?.nodes?.[0]?.committedDate;
        if (typeof at === 'string') out.push([path, at]);
    });
    return Object.fromEntries(out);
}

/**
 * How long ago a time was, short enough for the tree ("5 min ago", "3 d ago", "2 mo ago"), or
 * null when it isn't a time.
 * @param {string | null | undefined} at ISO 8601
 * @param {number} [now] ms
 * @returns {string | null}
 */
export function ago(at, now = Date.now()) {
    const ms = Date.parse(String(at ?? ''));
    if (!Number.isFinite(ms)) return null;
    const minutes = Math.floor(Math.max(0, now - ms) / 60_000);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} h ago`;
    const days = Math.floor(hours / 24);
    if (days < 60) return `${days} d ago`;
    if (days < 730) return `${Math.floor(days / 30.4)} mo ago`;
    return `${Math.floor(days / 365.25)} y ago`;
}

/**
 * How big a document is, for its header (#449): `129 KB · 132,016 characters`. KB is its size
 * in UTF-8 bytes / 1024, with one decimal under 10 KB; characters is the text's length.
 * @param {string} text the document's text, as Raw shows it
 */
export function doc_size(text) {
    const kb = new TextEncoder().encode(text).length / 1024;
    // By the rounded number, so 9.96 KB reads "10 KB", not "10.0 KB"
    const digits = Math.round(kb * 10) < 100 ? 1 : 0;
    const size = kb.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
    return `${size} KB · ${text.length.toLocaleString('en-US')} ${text.length === 1 ? 'character' : 'characters'}`;
}

/** @param {string} name @param {string} path @returns {TreeFolder} */
const folder = (name, path) => ({ name, path, count: 0, folders: [], files: [] });

const by_name = (/** @type {{ name: string }} */ a, /** @type {{ name: string }} */ b) =>
    a.name.localeCompare(b.name, 'en');

/**
 * The documents as folders (the root is the returned one), folders and files each by name;
 * `count` is how many documents a folder holds, its subfolders' too. A document without its own
 * `href` is one of the workspace's.
 * @param {Array<{ path: string, href?: string }>} docs
 * @param {Record<string, string>} [times] path → when it last changed
 * @param {number} [now] ms
 * @returns {TreeFolder}
 */
export function folder_tree(docs, times = {}, now = Date.now()) {
    const root = folder('', '');
    for (const { path, href = doc_href(path) } of docs) {
        const parts = path.split('/');
        let node = root;
        node.count++;
        for (let i = 0; i < parts.length - 1; i++) {
            const at_path = parts.slice(0, i + 1).join('/');
            let child = node.folders.find(f => f.path === at_path);
            if (!child) {
                child = folder(parts[i], at_path);
                node.folders.push(child);
            }
            node = child;
            node.count++;
        }
        const at = Object.hasOwn(times, path) ? times[path] : null;
        node.files.push({ name: parts[parts.length - 1], path, href, at, ago: ago(at, now) });
    }
    const sort = (/** @type {TreeFolder} */ node) => {
        node.folders.sort(by_name).forEach(sort);
        node.files.sort(by_name);
    };
    sort(root);
    return root;
}

/**
 * The tree filtered by name (any case): the documents whose name has the text, and everything
 * in a folder whose name has it; folders left empty go, and counts are of what's left.
 * @param {TreeFolder} root
 * @param {string} query
 * @returns {TreeFolder}
 */
export function filter_tree(root, query) {
    const want = query.trim().toLowerCase();
    if (!want) return root;
    const has = (/** @type {string} */ name) => name.toLowerCase().includes(want);
    /** @param {TreeFolder} node @returns {TreeFolder} */
    const walk = node => {
        if (node.path && has(node.name)) return node;
        const folders = node.folders.map(walk).filter(f => f.count);
        const files = node.files.filter(f => has(f.name));
        const count = folders.reduce((n, f) => n + f.count, files.length);
        return { ...node, folders, files, count };
    };
    return walk(root);
}

/**
 * The folders a document is in, outermost first.
 * @param {string | null | undefined} path
 * @returns {string[]}
 */
export function folders_of(path) {
    const parts = String(path ?? '').split('/');
    return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/'));
}

/**
 * Where in a tree the file with this address is (its `path`), or null.
 * @param {TreeFolder} root
 * @param {string | null} href
 * @returns {string | null}
 */
export function path_of_href(root, href) {
    const file = root.files.find(f => f.href === href);
    if (file) return file.path;
    for (const f of root.folders) {
        const found = path_of_href(f, href);
        if (found) return found;
    }
    return null;
}

/**
 * What a refused read says, in plain words, for the owner alone: GitHub's status and what to do.
 * Never the token or a document's path.
 * @param {unknown} status GitHub's HTTP status; anything else when it didn't answer
 * @param {string} [name] what was being read
 */
export function github_failure(status, name = 'the workspace repo') {
    if (status === 401) return 'GitHub answered 401: GITHUB_READ_TOKEN is wrong or expired.';
    if (status === 403) {
        return 'GitHub answered 403: the rate limit is used up, or the token isn’t allowed to read this.';
    }
    if (status === 404) {
        return `GitHub answered 404: GITHUB_READ_TOKEN can’t see ${name}. It needs the classic “repo” scope (GitHub answers 404 for a private repo a token can’t see).`;
    }
    if (typeof status === 'number') return `GitHub answered HTTP ${status}. Try again.`;
    return 'Couldn’t read it from GitHub just now. Try again.';
}

/** An error's HTTP status, when GitHub answered one. */
export const status_of = (/** @type {any} */ error) => error?.status ?? null;

/**
 * The Context tab: every document of the workspace but its instructions.
 * @param {Readers} readers
 * @param {number} [now] ms
 * @returns {Promise<Side>}
 */
export async function context_side(readers, now = Date.now()) {
    let tree;
    try {
        tree = await readers.tree(LIBRARY_REPO);
    } catch (error) {
        return { root: null, truncated: false, failures: [github_failure(status_of(error))] };
    }
    const docs = tree.docs.filter(d => !is_instruction_path(d.path));
    const times = await readers.times(
        LIBRARY_REPO,
        docs.map(d => d.path)
    );
    return { root: folder_tree(docs, times, now), truncated: tree.truncated, failures: [] };
}

/**
 * One repo's instructions, as the files of the Instructions tree.
 * @param {Source} source
 * @param {Readers} readers
 */
async function source_files(source, readers) {
    const tree = await readers.tree(source.repo);
    const chat = (/** @type {Doc} */ d) => source.chat && d.path === CHAT_PATH;
    let docs = allowed_docs(source, tree.docs).filter(d => is_instruction_path(d.path) || chat(d));
    const claude = docs.find(d => d.path === 'CLAUDE.md');
    if (claude) {
        // When it can't be read it's shown, rather than left out unseen
        const imports = await readers.text(source.repo, claude.sha).then(only_imports_agents, () => false);
        if (imports) docs = docs.filter(d => d !== claude);
    }
    const times = await readers.times(
        source.repo,
        docs.map(d => d.path)
    );
    const files = docs.map(d => ({
        path: chat(d) ? CHAT_NAME : `${source.key}/${d.path}`,
        href: doc_href(d.path, source.key),
        at: Object.hasOwn(times, d.path) ? times[d.path] : null
    }));
    return { files, truncated: tree.truncated };
}

/**
 * The Instructions tab: a folder per repo that has any, and what Chat is told. A repo that
 * can't be read says so and doesn't hide the others.
 * @param {Source[]} sources from `library_sources`
 * @param {Readers} readers
 * @param {number} [now] ms
 * @returns {Promise<Side & { root: TreeFolder }>}
 */
export async function instructions_side(sources, readers, now = Date.now()) {
    const read = await Promise.all(
        sources.map(async source => {
            try {
                return { ...(await source_files(source, readers)), failure: null };
            } catch (error) {
                const name = source.repo === LIBRARY_REPO ? undefined : source.repo;
                const failure = `${source.key}: ${github_failure(status_of(error), name)}`;
                return { files: [], truncated: false, failure };
            }
        })
    );
    const files = read.flatMap(r => r.files);
    const times = Object.fromEntries(
        files.flatMap(f => (f.at ? [/** @type {[string, string]} */ ([f.path, f.at])] : []))
    );
    return {
        root: folder_tree(files, times, now),
        truncated: read.some(r => r.truncated),
        failures: read.flatMap(r => (r.failure ? [r.failure] : []))
    };
}
