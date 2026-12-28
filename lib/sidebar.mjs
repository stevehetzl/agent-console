// The left sidebar (#223): which section a path belongs to, and whether this browser keeps the
// sidebar collapsed to icons. The components (components/sidebar.tsx, components/nav.tsx) use
// these; they are pure and tested in test/sidebar.test.mjs.

/** The localStorage key: '1' when the sidebar is collapsed, anything else (or none) expanded. */
export const SIDEBAR_KEY = 'sidebar-collapsed';

/** The attribute on <html> the inline script and the toggle set, so CSS shows it before paint. */
export const SIDEBAR_ATTR = 'data-sidebar';

/**
 * The sections in the sidebar's order (#240, Chat first since #267); the `owner` ones (Chat,
 * #225, Library, #228, and Admin) show only for the signed-in owner. A new section goes between
 * Work and Docs: Docs stays right above Admin, and Settings (#384) right above Docs. Docs is the
 * page at /about.
 */
export const SECTIONS = [
    { key: 'chat', label: 'Chat', href: '/chat', owner: true },
    { key: 'evals', label: 'Evals', href: '/evals', owner: false },
    { key: 'work', label: 'Work', href: '/boards', owner: false },
    { key: 'runs', label: 'Runs', href: '/runs', owner: false },
    { key: 'library', label: 'Library', href: '/library', owner: true },
    { key: 'settings', label: 'Settings', href: '/settings', owner: false },
    { key: 'about', label: 'Docs', href: '/about', owner: false },
    { key: 'admin', label: 'Admin', href: '/admin', owner: true }
];

/**
 * Where `/`, the console's home, goes (#267): Chat for the signed-in owner, Evals for anyone
 * else, a session that has expired or sign-in that isn't set up included.
 * @param {object | null} session what `session()` answered
 * @returns {string}
 */
export function home_path(session) {
    return session ? '/chat' : '/evals';
}

/**
 * The layout hint cookie (#240): '1' in a browser where the owner is signed in, so the sidebar
 * keeps room for the owner's links before the server has said who is asking, and nothing moves.
 * It grants nothing and is never trusted: the links and their pages check the session.
 */
export const OWNER_COOKIE = 'sidebar-owner';

/** The attribute on <html> the inline script sets from the hint, so CSS keeps the room. */
export const OWNER_ATTR = 'data-owner';

/**
 * The `document.cookie` string that sets the hint for `seconds`, or clears it.
 * @param {boolean} owner
 * @param {number} [seconds]
 */
export function owner_cookie(owner, seconds = 0) {
    return `${OWNER_COOKIE}=${owner ? '1' : ''}; Path=/; Max-Age=${owner ? seconds : 0}; SameSite=Lax; Secure`;
}

/**
 * The section a path is under, or null: `/evals` and everything below it (a project's pages)
 * is Evals, `/boards` and below (a ticket's page) Work, and so on. `/` is no section: it only
 * redirects (`home_path`). A query or hash is ignored; `/boardsx` is no section.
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
 * that saved it sees no jump, and the owner's hint, so the room for their links is there from
 * the start. Without storage or cookies it does nothing.
 * @returns {string}
 */
export function sidebar_script() {
    const hint = new RegExp(`(^|; )${OWNER_COOKIE}=1(;|$)`);
    return (
        `try{if(localStorage.getItem(${JSON.stringify(SIDEBAR_KEY)})==='1')document.documentElement.setAttribute(${JSON.stringify(SIDEBAR_ATTR)},'collapsed')}catch(e){}` +
        `try{if(${hint}.test(document.cookie))document.documentElement.setAttribute(${JSON.stringify(OWNER_ATTR)},'')}catch(e){}`
    );
}
