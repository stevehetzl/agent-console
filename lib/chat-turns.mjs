// Which chats in the browser tab are answering and which wait to send (#400): the tabs of the Chat
// page (#225), of a ticket's page (#309) and of the Chat panel (#320), which stays mounted
// (hidden) on /chat. The bridge answers several conversations at once, so a chat sends as soon as
// it likes; the one it refuses (full, or that conversation still answering) waits here and is
// tried again when a place is free, whoever held it (another browser tab, another device). Pure:
// no React, no DOM.

/** How often the bridge is asked whether a waiting message can go. */
export const WAIT_MS = 2000;

/**
 * The chats' turns, keyed by chat. `start(key)`: it sends; `end(key)`: its turn is over;
 * `refused(key)`: the bridge didn't take the message, so there was no turn. `wait(key, free, send)`:
 * `send()` once `free()` says there's a place, asked every `every` ms and whenever a turn here
 * ends, the longest waiting first and one chat at a time; a chat refused again keeps its place.
 * `drop(key)` forgets what a chat has waiting (also once the bridge took its message).
 * `answering()` is the chats sending, `busy()` those and the waiting ones; `subscribe(fn)` calls
 * `fn(answering())` on every change and `on_end(fn)` calls `fn` each time a turn ends; both return
 * the unsubscribe.
 * @param {{ every?: number, later?: (fn: () => void, ms: number) => unknown, cancel?: (timer: any) => void }} [clock]
 */
export function chat_turns({
    every = WAIT_MS,
    later = (fn, ms) => setTimeout(fn, ms),
    cancel = timer => clearTimeout(timer)
} = {}) {
    /** @type {Set<string>} */
    const running = new Set();
    /** @type {Map<string, { free: () => Promise<boolean>, send: () => void, sent: boolean }>} */
    const waiting = new Map();
    /** @type {Set<(answering: string[]) => void>} */
    const seen = new Set();
    /** @type {Set<() => void>} */
    const ended = new Set();
    /** @type {unknown} */
    let timer = null;
    let passing = false;
    let again = false;

    const tell = () => {
        for (const fn of [...seen]) fn([...running]);
    };
    const schedule = () => {
        if (timer !== null || passing || ![...waiting.values()].some(w => !w.sent)) return;
        timer = later(() => {
            timer = null;
            void pass();
        }, every);
    };
    // Sends the longest waiting message that has a place
    async function pass() {
        if (passing) {
            again = true;
            return;
        }
        passing = true;
        try {
            do {
                again = false;
                for (const [key, w] of [...waiting]) {
                    if (w.sent || waiting.get(key) !== w) continue;
                    const free = await w.free().catch(() => false);
                    // Dropped, or waiting afresh, while the bridge was asked
                    if (!free || waiting.get(key) !== w) continue;
                    w.sent = true;
                    w.send();
                    break;
                }
            } while (again);
        } finally {
            passing = false;
            schedule();
        }
    }
    /** A place may be free: ask now rather than at the next tick. */
    const nudge = () => {
        if (timer !== null) cancel(timer);
        timer = null;
        void pass();
    };

    return {
        /** @returns {string[]} */
        answering: () => [...running],
        /** @returns {string[]} */
        busy: () => [...new Set([...running, ...waiting.keys()])],
        /** @param {string} key */
        start(key) {
            if (running.has(key)) return;
            running.add(key);
            tell();
        },
        /** @param {string} key */
        end(key) {
            if (!running.delete(key)) return;
            tell();
            for (const fn of [...ended]) fn();
            nudge();
        },
        /** @param {string} key */
        refused(key) {
            if (running.delete(key)) tell();
        },
        /** @param {string} key @param {() => Promise<boolean>} free @param {() => void} send */
        wait(key, free, send) {
            // A key already waiting keeps its place in the line
            waiting.set(key, { free, send, sent: false });
            schedule();
        },
        /** @param {string} key */
        drop(key) {
            waiting.delete(key);
        },
        /** @param {(answering: string[]) => void} fn */
        subscribe(fn) {
            seen.add(fn);
            return () => {
                seen.delete(fn);
            };
        },
        /** @param {() => void} fn */
        on_end(fn) {
            ended.add(fn);
            return () => {
                ended.delete(fn);
            };
        }
    };
}

/** What the Chat panel's tabs' keys start with (a page's tab's key is base-36, never a hyphen). */
export const PANEL_KEY = 'agent-panel';

/**
 * A panel tab's key (#320), so the panel knows its own tabs' turns from the pages'.
 * @param {string} key
 */
export const panel_key = key => `${PANEL_KEY}-${key}`;

/**
 * Whether a key is one of the panel's tabs'.
 * @param {string | null | undefined} key
 */
export const is_panel_key = key => !!key && key.startsWith(`${PANEL_KEY}-`);

/**
 * The browser tab's one record of turns, shared by every chat tab, the panel's too (a module is
 * loaded once per page, so all get this same one). Only used from the browser, never on the server.
 */
export const shared_turns = chat_turns();
