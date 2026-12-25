// The left sidebar (#223): which section a path belongs to, and whether this browser keeps the
// sidebar collapsed to icons. The components (components/sidebar.tsx, components/nav.tsx) use
// these; they are pure and tested in test/sidebar.test.mjs.

/** The localStorage key: '1' when the sidebar is collapsed, anything else (or none) expanded. */
export const SIDEBAR_KEY = 'sidebar-collapsed';

/** The attribute on <html> the inline script and the toggle set, so CSS shows it before paint. */
export const SIDEBAR_ATTR = 'data-sidebar';

/**
 * The sections in the sidebar's order; the `owner` ones (Chat, #225, Library, #228, and Admin)
 * show only for the signed-in owner, after the others.
 */
export const SECTIONS = [
    { key: 'evals', label: 'Evals', href: '/evals', owner: false },
    { key: 'work', label: 'Work', href: '/boards', owner: false },
    { key: 'about', label: 'About', href: '/about', owner: false },
    { key: 'chat', label: 'Chat', href: '/chat', owner: true },
    { key: 'library', label: 'Library', href: '/library', owner: true },
    { key: 'admin', label: 'Admin', href: '/admin', owner: true }
];

/**
 * The section a path is under, or null: `/evals` and everything below it (a project's pages)
 * is Evals, `/boards` and below (a ticket's page) Work, and so on. `/` opens Evals.
 * A query or hash is ignored; `/boardsx` is no section.
 * @param {string | null | undefined} path
 * @returns {string | null}
 */
export function section_of(path) {
    const p = String(path || '').split(/[?#]/)[0];
    if (p === '/') return 'evals';
    for (const s of SECTIONS) if (p === s.href || p.startsWith(`${s.href}/`)) return s.key;
    return null;
}

/**
 * Whether the saved value means collapsed: only '1'; missing, unreadable or anything else is
 * expanded (the default).
 * @param {string | null | undefined} raw
 * @returns {boolean}
 */
export function parse_collapsed(raw) {
    return raw === '1';
}

/**
 * The value to save for a state.
 * @param {boolean} collapsed
 * @returns {string}
 */
export function save_collapsed(collapsed) {
    return collapsed ? '1' : '0';
}

/**
 * The inline script in <head> that marks <html> collapsed before the first paint, so a browser
 * that saved collapsed sees no jump; without storage it does nothing.
 * @returns {string}
 */
export function sidebar_script() {
    return `try{if(localStorage.getItem(${JSON.stringify(SIDEBAR_KEY)})==='1')document.documentElement.setAttribute(${JSON.stringify(SIDEBAR_ATTR)},'collapsed')}catch(e){}`;
}
