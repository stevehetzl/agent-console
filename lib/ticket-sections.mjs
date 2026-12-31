// The sections of a ticket's page (#283): which a viewer has and how the URL's `?tab=` is read.
// Part of lib/ticket.mjs's rules (which re-exports them), in a file of their own with no
// imports, because the section list runs in the browser (components/ticket-nav.tsx).

/** In the list's order; `tab` is the URL's `?tab=`, left out for the first, the default. */
const SECTIONS = [
    { tab: 'ticket', label: 'Ticket' },
    { tab: 'changes', label: 'Changes' },
    { tab: 'runs', label: 'Runs' },
    { tab: 'judges', label: 'Judges' },
    { tab: 'chats', label: 'Chats' }
];

/**
 * The sections this viewer has on this ticket: Runs and Judges only when its repo is a
 * project here, or the projects can't be read (so an asked-for one can say so instead of not
 * existing), Chats only for the signed-in owner with Full chat.
 * @param {{ project: boolean, unreadable?: boolean, chats: boolean }} has
 * @returns {{ tab: string, label: string }[]}
 */
export function ticket_sections({ project, unreadable = false, chats }) {
    return SECTIONS.filter(s => {
        if (s.tab === 'runs' || s.tab === 'judges') return project || unreadable;
        return s.tab !== 'chats' || chats;
    });
}

/**
 * The open section: the URL's `tab` when it's one of `sections`, else the Ticket (an unknown
 * one, or one this viewer doesn't have). A repeated `tab` counts its first value.
 * @param {string | string[] | null | undefined} tab
 * @param {{ tab: string }[]} sections from ticket_sections
 * @returns {string}
 */
export function ticket_section(tab, sections) {
    const want = Array.isArray(tab) ? tab[0] : tab;
    return sections.find(s => s.tab === want)?.tab ?? 'ticket';
}

/**
 * A section's address on the ticket's page at `path`.
 * @param {string} path
 * @param {string} tab
 * @returns {string}
 */
export function section_href(path, tab) {
    return tab === 'ticket' ? path : `${path}?tab=${encodeURIComponent(tab)}`;
}
