// The Evals pages' navigation (#49): the project picker's links and the All table's sorting.
// Pure: no I/O.

/**
 * The tabs every project has below its overview, as the first path segment after its slug.
 * Scorecards (#424) is one project's alone, so the picker goes to an overview from it.
 */
export const TABS = ['runs', 'signal', 'judges', 'replays'];

/**
 * The project slug of an Evals path: 'invokedb' from '/evals/invokedb/runs/123', null for
 * '/evals' (All) or a path outside Evals.
 * @param {string} path
 * @returns {string | null}
 */
export function current_project(path) {
    const [, root, slug] = (path || '').split('?')[0].split('/');
    if (root !== 'evals' || !slug) return null;
    try {
        return decodeURIComponent(slug);
    } catch {
        return slug;
    }
}

/**
 * The tab of an Evals path: '/runs' from '/evals/invokedb/runs/123' (a run's page counts as
 * Runs, since another project hasn't that run), '' for an overview or All.
 * @param {string} path
 * @returns {string}
 */
export function current_tab(path) {
    const tab = (path || '').split('?')[0].split('/')[3];
    return TABS.includes(tab) ? `/${tab}` : '';
}

/**
 * Where the picker goes for a project (null for All): the same tab of that project, or
 * `/evals` for All. Filters (`?agent=…`) are dropped, since they name the old project's data.
 * @param {string} path the current path
 * @param {string | null} slug
 * @returns {string}
 */
export function picker_href(path, slug) {
    if (!slug) return '/evals';
    return `/evals/${encodeURIComponent(slug)}${current_tab(path)}`;
}

/**
 * The All table's columns: `text` ones sort A to Z first, the rest largest (or newest) first.
 * @type {{ key: string, label: string, text?: boolean }[]}
 */
export const PROJECT_COLUMNS = [
    { key: 'name', label: 'Project', text: true },
    { key: 'repo', label: 'Repo', text: true },
    { key: 'runs', label: 'Runs' },
    { key: 'cost', label: 'Cost' },
    { key: 'success_rate', label: 'Success' },
    { key: 'last_ms', label: 'Last run' }
];

/**
 * The sort asked for in the URL, checked: an unknown column means the table's own order
 * (`key` null), and the direction defaults to the column's first one.
 * @param {string | undefined} sort
 * @param {string | undefined} dir
 * @returns {{ key: string | null, dir: 'asc' | 'desc' }}
 */
export function parse_sort(sort, dir) {
    const col = PROJECT_COLUMNS.find(c => c.key === sort);
    if (!col) return { key: null, dir: 'asc' };
    const first = col.text ? 'asc' : 'desc';
    return { key: col.key, dir: dir === 'asc' || dir === 'desc' ? dir : first };
}

/**
 * The link a column header makes: its first direction, or the other one when it's the column
 * already sorted on.
 * @param {{ key: string | null, dir: 'asc' | 'desc' }} current
 * @param {string} key
 * @param {number} [days] the range shown (#185), kept in the link; 0 (All) is left out
 * @returns {string}
 */
export function sort_href(current, key, days = 0) {
    const col = PROJECT_COLUMNS.find(c => c.key === key);
    const first = col?.text ? 'asc' : 'desc';
    const dir = current.key === key ? (current.dir === 'asc' ? 'desc' : 'asc') : first;
    return evals_href({ days, sort: { key, dir } });
}

/** The ranges Evals' pages offer (#185): `?days=7|30|90`, All (0) by default. */
export const RANGES = [
    { days: 7, label: '7 days' },
    { days: 30, label: '30 days' },
    { days: 90, label: '90 days' },
    { days: 0, label: 'All' }
];

/**
 * The range asked for in the URL: 7, 30 or 90, else 0 (All).
 * @param {string | undefined} value
 * @returns {number}
 */
export function parse_days(value) {
    return RANGES.some(r => r.days && String(r.days) === value) ? Number(value) : 0;
}

/**
 * `/evals` with a range and a sort (#185), each left out at its default.
 * @param {{ days?: number, sort?: { key: string | null, dir: 'asc' | 'desc' } }} o
 * @returns {string}
 */
export function evals_href({ days = 0, sort }) {
    const q = [];
    if (sort?.key) q.push(`sort=${encodeURIComponent(sort.key)}`, `dir=${sort.dir}`);
    if (days) q.push(`days=${days}`);
    return q.length ? `/evals?${q.join('&')}` : '/evals';
}

/**
 * The rows sorted by a column (a copy). Missing values (no runs, no success rate) go last in
 * either direction; ties keep the table's order.
 * @template {object} T
 * @param {T[]} rows
 * @param {{ key: string | null, dir: 'asc' | 'desc' }} sort
 * @returns {T[]}
 */
export function sort_projects(rows, sort) {
    if (!sort.key) return [...rows];
    const key = sort.key;
    const sign = sort.dir === 'asc' ? 1 : -1;
    const missing = (/** @type {unknown} */ v) =>
        v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v));
    return rows
        .map((row, i) => ({ row, i }))
        .sort((a, b) => {
            const x = /** @type {Record<string, unknown>} */ (a.row)[key];
            const y = /** @type {Record<string, unknown>} */ (b.row)[key];
            if (missing(x) || missing(y)) {
                return missing(x) === missing(y) ? a.i - b.i : missing(x) ? 1 : -1;
            }
            const c =
                typeof x === 'number' && typeof y === 'number'
                    ? x - y
                    : String(x).localeCompare(String(y), 'en', { sensitivity: 'base' });
            return c * sign || a.i - b.i;
        })
        .map(({ row }) => row);
}
