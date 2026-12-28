// One reply at a time across every chat in the browser tab (#225): the tabs of the Chat panel and
// page (one set, #401) and those of a ticket's Chats section (#309). The bridge runs one turn at a
// time and answers 429 to a second, so a chat takes the turn before it sends; while another chat
// holds it, the message waits and goes when that turn ends. Pure: no React, no DOM.

/**
 * A lock keyed by chat: `claim(key, start)` takes the turn if nobody (or `key`) holds it, else
 * keeps `start` (one per key, oldest first) and calls it when the holder lets go;
 * `release(key)` lets go if `key` holds it; `drop(key)` forgets a chat's waiting `start`;
 * `holder()` is who holds it (null: nobody); `busy()` is every chat holding it or waiting for it
 * (a waiter let go of by `release` counts until its `start` runs); `subscribe(fn)` calls `fn(holder)` on every change
 * and returns the unsubscribe; `on_free(fn)` calls `fn` each time a turn ends, the same way.
 * @param {(fn: () => void) => void} [later] how a waiting `start` is called (default: right away)
 */
export function turn_lock(later = fn => fn()) {
    /** @type {string | null} */
    let held = null;
    /** @type {Map<string, () => void>} */
    const waiters = new Map();
    /** @type {Set<string>} waiters `release` let go of, until `later` runs their `start` */
    const starting = new Set();
    /** @type {Set<(holder: string | null) => void>} */
    const seen = new Set();
    const tell = () => {
        for (const fn of [...seen]) fn(held);
    };
    /** @param {(holder: string | null) => void} fn */
    const subscribe = fn => {
        seen.add(fn);
        return () => {
            seen.delete(fn);
        };
    };
    return {
        holder: () => held,
        /** @returns {string[]} */
        busy() {
            return [...new Set([...(held === null ? [] : [held]), ...waiters.keys(), ...starting])];
        },
        /** @param {string} key @param {() => void} start */
        claim(key, start) {
            if (held === null || held === key) {
                waiters.delete(key);
                if (held !== key) {
                    held = key;
                    tell();
                }
                return true;
            }
            waiters.set(key, start);
            return false;
        },
        /** @param {string} key */
        release(key) {
            if (held !== key) return;
            held = null;
            tell();
            const next = waiters.entries().next().value;
            if (next) {
                const [next_key, start] = next;
                waiters.delete(next_key);
                starting.add(next_key);
                later(() => {
                    if (!starting.delete(next_key)) return;
                    start();
                });
            }
        },
        /** @param {string} key */
        drop(key) {
            waiters.delete(key);
            starting.delete(key);
        },
        subscribe,
        /** @param {() => void} fn */
        on_free(fn) {
            return subscribe(holder => {
                if (holder === null) fn();
            });
        }
    };
}

/**
 * What the Chat panel's and page's tabs' keys start with (a ticket's tab's key is base-36, never a
 * hyphen).
 */
export const PANEL_KEY = 'agent-panel';

/**
 * A key for one of the panel's and page's tabs (#320), so a ticket's chats can tell it's the
 * panel that's answering.
 * @param {string} key
 */
export const panel_key = key => `${PANEL_KEY}-${key}`;

/**
 * Whether a key is one of the panel's and page's tabs'.
 * @param {string | null | undefined} key
 */
export const is_panel_key = key => !!key && key.startsWith(`${PANEL_KEY}-`);

/**
 * The browser tab's one lock, shared by every chat tab (a module is loaded once
 * per page, so all get this same one). Only claimed from the browser, never on the server.
 */
export const shared_turn = turn_lock(fn => setTimeout(fn, 0));
