// Full chat on the Chat page (full/README.md): its address, and when the page shows it. Pure, tested
// in test/full-chat.test.mjs.

/**
 * The gate's address from `FULL_CHAT_URL`, or null: https, with no path.
 * @param {string | undefined} value
 * @returns {string | null}
 */
export function full_url(value) {
    const v = String(value || '').trim().replace(/\/+$/, '');
    return /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(v) ? v : null;
}

/**
 * Whether an address names one of the read-only chat's own things: a conversation or a new chat
 * (`chat_href`).
 * @param {Record<string, string | string[] | null | undefined>} query
 */
export const names_old_chat = query => ['c', 'new'].some(k => query[k]);

/**
 * What a "Chat about this" link names (`chat_about_href`, `chat_doc_href`), as the frame is told it
 * after its address's `#`; null for an address that names nothing. Full chat's own page checks it.
 * @param {Record<string, string | string[] | null | undefined>} query
 * @returns {string | null}
 */
export function about_hash(query) {
    if (!query.ticket && !query.doc) return null;
    const named = ['ticket', 'doc', 'repo'].flatMap(k => (typeof query[k] === 'string' ? [[k, query[k]]] : []));
    return new URLSearchParams(/** @type {[string, string][]} */ (named)).toString() || null;
}

/**
 * The frame's address. The theme is all it says, and System is left out: the page then
 * follows the device by itself, with no new address, which would load it again.
 * @param {string} url `full_url`'s
 * @param {string} theme
 */
export const full_src = (url, theme) => (theme === 'dark' || theme === 'light' ? `${url}/?theme=${theme}` : `${url}/`);

/**
 * How many chats run, and how many of them wait for the owner: all the frame ever tells the console. Null while
 * locked, and for anything else a message says.
 * @param {unknown} data
 * @returns {{ running: number, waiting: number } | null}
 */
export function read_counts(data) {
    const told = /** @type {any} */ (data)?.full_chat;
    const number = (/** @type {unknown} */ n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < 100;
    return number(told?.running) && number(told?.waiting) ? { running: told.running, waiting: told.waiting } : null;
}

/** After the frame's `#`: its list of what runs. */
export const RUNNING = 'running=1';

/**
 * What the frame is to be told, and where it has to be for that: on the Chat page (`page`: its address named
 * it), in a ticket's Chats (`ticket`), or wherever it is (`here`: a button's, which moves nothing).
 * @typedef {{ hash: string, at: 'page' | 'ticket' | 'here' }} Told
 */

/**
 * Whether the frame is where `told` waits for. Told on the way there, Safari would lose it: the move loads the
 * frame again.
 * @param {Told} told
 * @param {'page' | 'ticket' | 'panel'} place where the frame is
 */
export const is_there = (told, place) => told.at === 'here' || told.at === place;

/** What "Chat about this" named, until the frame has been told it: one thing, for useSyncExternalStore. */
export function about_store() {
    /** @type {Told | null} */
    let about = null;
    /** @type {Set<() => void>} */
    const listeners = new Set();
    /** @param {Told | null} value */
    const put = value => {
        about = value;
        for (const fn of listeners) fn();
    };
    return {
        put,
        read: () => about,
        /** @param {() => void} fn */
        subscribe(fn) {
            listeners.add(fn);
            return () => void listeners.delete(fn);
        }
    };
}

/** The browser tab's one: the Chat page's frame is kept, while the link that names something is a page of its own. */
export const shared_about = about_store();
