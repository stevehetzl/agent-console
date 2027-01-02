// The open tabs, the same on every device: the mini has them, and each page sends what changed in it and takes what
// changed elsewhere. What was changed here and isn't on the mini yet always stays. Tested in test/full-tabs.test.mjs.

const WAIT_MS = 400;
const RETRY_MS = 3000;
/** The mini says something every 15 seconds. */
const QUIET_MS = 20_000;

/** What the mini keeps of a tab: a file still on its way isn't there yet. */
export const plain = ({ key, id, text, projects, files }) => ({ key, id, text, projects, files: files.filter(f => !f.sending).map(({ id, name }) => ({ id, name })) });
const look = tab => JSON.stringify(plain(tab));

/** What to tell the mini, or null. `base`: the tabs as the mini has them. */
export function changes(mine, base) {
    const had = new Map(base.map(t => [t.key, look(t)]));
    const put = mine.flatMap((t, i) => (had.get(t.key) === look(t) ? [] : [{ ...plain(t), after: mine[i - 1]?.key ?? null }]));
    const close = base.filter(t => !mine.some(m => m.key === t.key)).map(t => t.key);
    return put.length || close.length ? { put, close } : null;
}

/** The tabs to show. `base`: what the mini had when last heard, `theirs`: what it has now. A tab that stays is the same object. */
export function merge(mine, base, theirs) {
    const had = new Map(base.map(t => [t.key, look(t)]));
    const next = [];
    for (const tab of theirs) {
        const own = mine.find(t => t.key === tab.key);
        // Closed here, and the mini hasn't been told
        if (!own && had.has(tab.key)) continue;
        if (own && look(own) === had.get(tab.key) && look(own) !== look(tab)) {
            const files = tab.files.map(f => own.files.find(x => x.id === f.id) ?? { ...f });
            Object.assign(own, { id: tab.id, text: tab.text, projects: tab.projects, files: [...files, ...own.files.filter(f => f.sending)] });
        }
        next.push(own ?? { ...tab, files: tab.files.map(f => ({ ...f })) });
    }
    for (const [i, own] of mine.entries()) {
        if (next.includes(own)) continue;
        // Closed elsewhere, and nothing was done in it here since. Or its chat has a tab there already
        if (had.get(own.key) === look(own) || (own.id && next.some(t => t.id === own.id))) continue;
        next.splice(next.indexOf(mine[i - 1]) + 1, 0, own);
    }
    return next;
}

/**
 * `send(changes)`: tells the mini, and gives its `{ rev, tabs }`. `listen(got, signal)`: calls `got` with each `{ rev, tabs }`, and with
 * nothing when the mini only shows it's there, until it ends. `mine()`: the page's tabs. `show(tabs, first)`: the tabs to show from now on.
 */
export function tab_sync({ send, listen, mine, show, dropped = () => {}, problem = () => {}, wait_ms = WAIT_MS, retry_ms = RETRY_MS }) {
    /** What the mini has, as far as is known here. Null: not heard yet. */
    let base = null;
    let rev = -1;
    /** While a change is on its way: what came meanwhile may be from before it. */
    let sending = null;
    let held = null;
    let timer = null;
    let line = null;
    let heard = 0;

    function take(state) {
        // The same one again still counts: it may be the mini's no to a second tab for a chat
        if (state.rev < rev) return;
        const first = !base;
        const next = merge(mine(), base ?? [], state.tabs);
        rev = state.rev;
        base = state.tabs.map(plain);
        show(next, first);
        later();
    }
    function later(ms = wait_ms) {
        if (!base || sending || !changes(mine(), base)) return;
        timer ??= setTimeout(flush, ms);
    }
    async function flush() {
        clearTimeout(timer);
        timer = null;
        const change = base && !sending && changes(mine(), base);
        if (!change) return;
        const from = line;
        const sent = (sending = mine().map(plain));
        let failed = null;
        const reply = await send(change).catch(e => void (failed = e));
        // Locked meanwhile, and maybe unlocked again
        if (line !== from) return;
        sending = null;
        if (reply) base = sent;
        const newest = [reply, held].filter(Boolean).sort((a, b) => b.rev - a.rev)[0];
        held = null;
        if (newest) take(newest);
        if (failed) problem(failed);
        later(failed ? retry_ms : wait_ms);
    }
    async function connect() {
        const from = line;
        const call = (line.call = new AbortController());
        heard = Date.now();
        let fresh = true;
        const got = state => {
            if (line !== from || from.call !== call) return;
            heard = Date.now();
            if (!state) return;
            // The mini may have started over
            if (fresh && !sending) rev = -1;
            fresh = false;
            if (sending) held = state;
            else take(state);
        };
        await listen(got, call.signal).catch(() => {});
        if (line !== from || from.call !== call) return;
        setTimeout(() => {
            if (line !== from || from.call !== call) return;
            connect();
            dropped();
        }, retry_ms);
    }
    return {
        start() {
            if (line) return;
            line = {};
            connect();
        },
        /** Locked: nothing of the tabs stays here. */
        stop() {
            line?.call.abort();
            clearTimeout(timer);
            line = base = sending = held = timer = null;
            rev = -1;
        },
        changed: () => later(),
        flush,
        /** What the mini hasn't got, for a page that's about to go. */
        unsent: () => base && changes(mine(), sending ?? base),
        /** The page shows again: a phone that slept may hold a dead line. */
        wake() {
            if (!line || Date.now() - heard < QUIET_MS) return;
            line.call.abort();
            connect();
        }
    };
}
