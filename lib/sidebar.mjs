// The left sidebar (#223): which section a path belongs to, and whether this browser keeps the
// sidebar collapsed to icons. The components (components/sidebar.tsx, components/nav.tsx) use
// these; they are pure and tested in test/sidebar.test.mjs.

/** The localStorage key: '1' when the sidebar is collapsed, anything else (or none) expanded. */
export const SIDEBAR_KEY = 'sidebar-collapsed';

/** The attribute on <html> the inline script and the toggle set, so CSS shows it before paint. */
export const SIDEBAR_ATTR = 'data-sidebar';

/**
 * The sections in the sidebar's order (#240, Chat first since #267), shown to everyone (#504).
 * The `locked` ones (Chat, #225, and Library, #228) carry a lock for anyone but the signed-in
 * owner, who get a page that only says what the section is. A new section goes between Work and
 * Docs: Settings (#384) stays right below Docs, and Admin is last. Docs is the page at /about.
 */
export const SECTIONS = [
    { key: 'chat', label: 'Chat', href: '/chat', locked: true },
    { key: 'evals', label: 'Evals', href: '/evals', locked: false },
    { key: 'work', label: 'Work', href: '/boards', locked: false },
    { key: 'runs', label: 'Runs', href: '/runs', locked: false },
    { key: 'library', label: 'Library', href: '/library', locked: true },
    { key: 'about', label: 'Docs', href: '/about', locked: false },
    { key: 'settings', label: 'Settings', href: '/settings', locked: false },
    { key: 'admin', label: 'Admin', href: '/admin', locked: false }
];

/** Where `/`, the console's home, goes (#267): Chat, for everyone since #504. */
export const HOME = '/chat';

/**
 * The section a path is under, or null: `/evals` and everything below it (a project's pages)
 * is Evals, `/boards` and below (a ticket's page) Work, and so on. `/` is no section: it only
 * redirects (`HOME`). A query or hash is ignored; `/boardsx` is no section.
 * @param {string | null | undefined} path
 * @returns {string | null}
 */
export function section_of(path) {
    const p = String(path || '').split(/[?#]/)[0];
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
 * The inline script in <head> that marks <html> before the first paint: collapsed, so a browser
 * that saved it sees no jump. Without storage it does nothing.
 * @returns {string}
 */
export function sidebar_script() {
    return `try{if(localStorage.getItem(${JSON.stringify(SIDEBAR_KEY)})==='1')document.documentElement.setAttribute(${JSON.stringify(SIDEBAR_ATTR)},'collapsed')}catch(e){}`;
}
