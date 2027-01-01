// Where Full chat's one frame shows (#401): in the Chat panel, or full size on the Chat page. (A
// ticket's Chats has a frame of its own.) The panel (components/agent-panel.tsx) renders it once, into one element, and that element is moved
// between the panel's body and the page's slot (components/full-chat.tsx), so it's never remounted. The two meet
// here, in the browser; the page can be there before the panel or after it. Pure: no React, and of the DOM only
// `appendChild`, `moveBefore` and `parentNode` of what it's given (test/chat-place.test.mjs).

/**
 * @typedef {{ appendChild: (node: any) => unknown, moveBefore?: (node: any, before: null) => unknown }} Place  the panel's body, or the page's slot
 * @typedef {{ on_page: boolean, moves: number, loads: number }} Where
 *     `on_page`: a page has it. `moves` counts the times the element was moved, and `loads` those of them after
 *     which the frame in it loads again.
 */

/** @type {Readonly<Where>} */
const FIRST = Object.freeze({ on_page: false, moves: 0, loads: 0 });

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

    /** Puts the element where it belongs: 1 when that moved it, else 0. */
    const place = () => {
        const to = slot ?? home;
        if (!host || !to || host.parentNode === to) return 0;
        // Moved this way the frame goes on as it was. Safari can't, nor can it be done with a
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
    /** @param {Partial<Where>} [change] */
    const move = (change = {}) => {
        const moved = place();
        if (!moved && !Object.keys(change).length) return;
        now = { ...now, ...change, moves: now.moves + moved };
        for (const fn of [...seen]) fn();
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
         * The element the frame is rendered into, made once by the panel.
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
         * The panel's body, where the frame is unless a page has it.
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
         * A page is showing, with `el` for the frame.
         * @param {Place} el
         * @returns {() => void} the page was left: the frame goes back to the panel
         */
        visit(el) {
            slot = el;
            move({ on_page: true });
            return () => {
                if (slot !== el) return;
                slot = null;
                move({ on_page: false });
            };
        }
    };
}

/** The browser tab's one, shared by the panel and the pages (a module is loaded once per page). */
export const shared_frame = chat_place();
