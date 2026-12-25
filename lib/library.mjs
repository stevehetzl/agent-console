// The Library page's rules (#228, app/library): which files of the owner's workspace repo are
// documents, the folder tree and its filter, the links between documents and the one request
// that reads when each last changed. Pure and tested (test/library.test.mjs, on made-up
// documents: the repo is private, so none of its text or names belong here). The reads are
// lib/library-read.ts; nothing here logs.

/** The private repo whose Markdown the Library shows. */
export const LIBRARY_REPO = 'stevehetzl/workspace';

/** At most this many documents' times are asked for in the one request; the rest show none. */
export const MAX_TIMED = 300;

/**
 * @typedef {{ path: string, sha: string }} Doc
 * @typedef {{ name: string, path: string, at: string | null, ago: string | null }} TreeFile
 * @typedef {{ name: string, path: string, count: number, folders: TreeFolder[], files: TreeFile[] }} TreeFolder
 */

/**
 * Whether a string can name a document: a relative `.md` path with no empty, `.` or `..` part,
 * no backslash and no control character. Being one doesn't mean the repo has it (`find_doc`).
 * @param {unknown} path
 * @returns {path is string}
 */
export function is_doc_path(path) {
    if (typeof path !== 'string' || !path || path.length > 500) return false;
    if (/[\u0000-\u001f\u007f\\]/.test(path) || !/\.md$/i.test(path)) return false;
    return path.split('/').every(part => part !== '' && part !== '.' && part !== '..');
}

/**
 * The documents in a git tree (`GET /repos/{repo}/git/trees/HEAD?recursive=1`): its `.md`
 * files, never a symlink (mode 120000), a submodule or a folder.
 * @param {Array<{ path?: string, mode?: string, type?: string, sha?: string }> | null | undefined} entries
 * @returns {Doc[]}
 */
export function docs_of_tree(entries) {
    return (entries ?? [])
        .filter(e => e.type === 'blob' && (e.mode === '100644' || e.mode === '100755') && is_doc_path(e.path) && e.sha)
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

/** A path as part of an address: every part encoded, the slashes kept readable. */
const encode_path = (/** @type {string} */ path) => path.split('/').map(encodeURIComponent).join('/');

/**
 * A document's address in the Library: `/library?doc=<path>`.
 * @param {string} path
 */
export function doc_href(path) {
    return `/library?doc=${encode_path(path)}`;
}

/**
 * A document on GitHub, on the default branch.
 * @param {string} path
 */
export function doc_github_url(path) {
    return `https://github.com/${LIBRARY_REPO}/blob/HEAD/${encode_path(path)}`;
}

/**
 * How a document is named to Claude on the Mac mini, which reads the workspace repo:
 * `workspace/<path>` ("Chat about this").
 * @param {string} path
 */
export function doc_ref(path) {
    return `${LIBRARY_REPO.split('/')[1]}/${path}`;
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
 * The one GraphQL request for when each document last changed: the newest commit on the default
 * branch touching each path (`MAX_TIMED` at most). The paths go as variables.
 * @param {string[]} paths
 * @returns {{ query: string, variables: Record<string, string> }}
 */
export function times_query(paths) {
    const [owner, name] = LIBRARY_REPO.split('/');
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

/** @param {string} name @param {string} path @returns {TreeFolder} */
const folder = (name, path) => ({ name, path, count: 0, folders: [], files: [] });

const by_name = (/** @type {{ name: string }} */ a, /** @type {{ name: string }} */ b) =>
    a.name.localeCompare(b.name, 'en');

/**
 * The documents as folders (the root is the returned one), folders and files each by name;
 * `count` is how many documents a folder holds, its subfolders' too.
 * @param {Array<{ path: string }>} docs
 * @param {Record<string, string>} [times] path → when it last changed
 * @param {number} [now] ms
 * @returns {TreeFolder}
 */
export function folder_tree(docs, times = {}, now = Date.now()) {
    const root = folder('', '');
    for (const { path } of docs) {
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
        node.files.push({ name: parts[parts.length - 1], path, at, ago: ago(at, now) });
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
