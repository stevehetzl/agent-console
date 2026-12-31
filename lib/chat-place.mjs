// Where the one set of chats shows (#401): in the Chat panel, or full size on the Chat page. The
// panel (components/agent-panel.tsx) renders them once, into one element, and that element is
// moved between the panel's body and the page's slot (components/chat-page.tsx), so no chat is
// ever remounted and a reply goes on. Full chat's frame (components/full-chat.tsx) goes the same way, in a
// place of its own. The two meet here, in the browser; the page can be there
// before the panel or after it. Pure: no React, and of the DOM only `appendChild`, `moveBefore` and
// `parentNode` of what it's given (test/chat-place.test.mjs).

/**
 * @typedef {{ appendChild: (node: any) => unknown, moveBefore?: (node: any, before: null) => unknown }} Place  the panel's body, or the page's slot
 * @typedef {{ c: string | null, ticket: string | null, doc: string | null, repo: string | null }} Named
 *     what the page's address named (`named_of_visit` in lib/chat-tabs.mjs)
 * @typedef {{
 *     on_page: boolean,
 *     arrival: Named | null,
 *     visits: number,
 *     moves: number,
 *     loads: number,
 *     status: 'checking' | 'online' | 'offline' | 'refused'
 * }} Where
 *     `on_page`: the Chat page is showing. `arrival`: what its address named, until the tabs have
 *     taken it. `visits` counts the times the page was shown, `moves` the times the chats' element
 *     was moved (which loses its scroll position), and `loads` those of them after which a frame in it
 *     loads again. `status`: whether the bridge answers.
 */

/** @type {Readonly<Where>} */
const FIRST = Object.freeze({ on_page: false, arrival: null, visits: 0, moves: 0, loads: 0, status: 'checking' });

export function chat_place() {
    /** @type {{ parentNode: unknown, remove: () => void } | null} */
    let host = null;
    /** @type {Place | null} */
    let home = null;
    /** @type {Place | null} */
    let slot = null;
    /** @type {Readonly<Where>} */
    let now = FIRST;
    /** @type {Set<() => void>} */
    const seen = new Set();

    /** Puts the chats' element where it belongs: 1 when that moved it, else 0. */
    const place = () => {
        const to = slot ?? home;
        if (!host || !to || host.parentNode === to) return 0;
        // Moved this way a frame (Full chat's) goes on as it was. Safari can't, nor can it be done with a
        // place that isn't on the page: then the frame loads again
        try {
            if (!to.moveBefore) throw new Error('not in this browser');
            to.moveBefore(host, null);
        } catch {
            to.appendChild(host);
            now = { ...now, loads: now.loads + 1 };
        }
        return 1;
    };
    /** @param {Partial<Where>} change */
    const set = change => {
        now = { ...now, ...change };
        for (const fn of [...seen]) fn();
    };
    /** @param {Partial<Where>} [change] */
    const move = (change = {}) => {
        const moved = place();
        if (moved || Object.keys(change).length) set({ ...change, moves: now.moves + moved });
    };

    return {
        /** @param {() => void} fn */
        subscribe(fn) {
            seen.add(fn);
            return () => {
                seen.delete(fn);
            };
        },
        /** The same object until something changes. */
        read: () => now,
        /** What there is on the server, and while hydrating. */
        initial: () => FIRST,
        /**
         * The element the chats are rendered into, made once by the panel.
         * @param {{ parentNode: unknown, remove: () => void }} el
         * @returns {() => void} takes it away again
         */
        hold(el) {
            host = el;
            move();
            return () => {
                if (host !== el) return;
                el.remove();
                host = null;
            };
        },
        /**
         * The panel's body, where the chats are unless the page is showing.
         * @param {Place} el
         * @returns {() => void}
         */
        settle(el) {
            home = el;
            move();
            return () => {
                if (home === el) home = null;
            };
        },
        /**
         * The Chat page is showing, with `el` for the chats and `named` from its address.
         * @param {Place} el
         * @param {Named | null} named
         * @returns {() => void} the page was left: the chats go back to the panel, and an address
         *     the tabs never took is dropped
         */
        visit(el, named) {
            slot = el;
            move({ on_page: true, arrival: named, visits: now.visits + 1 });
            return () => {
                if (slot !== el) return;
                slot = null;
                move({ on_page: false, arrival: null });
            };
        },
        /**
         * The tabs have taken what the address named: it's used once.
         * @param {Named} arrival
         */
        arrived(arrival) {
            if (now.arrival === arrival) set({ arrival: null });
        },
        /** Whether the bridge answers, as the shown chat found it. */
        say(/** @type {Where['status']} */ status) {
            if (status !== now.status) set({ status });
        }
    };
}

/** The browser tab's one, shared by the panel and the page (a module is loaded once per page). */
export const shared_chats = chat_place();

/** And Full chat's frame's. */
export const shared_frame = chat_place();
