// The open tabs, the same on every device: the mini has them, and each page sends what changed in it and takes what
// changed elsewhere. What was changed here and isn't on the mini yet always stays. Tested in test/full-tabs.test.mjs.

const WAIT_MS = 400;
const RETRY_MS = 3000;
/** The mini says something every 15 seconds. */
const QUIET_MS = 20_000;

/** What the mini keeps of a tab: a file still on its way isn't there yet. */
export const plain = ({ key, id, text, projects, files }) => ({ key, id, text, projects, files: files.filter(f => !f.sending).map(({ id, name }) => ({ id, name })) });
const look = tab => JSON.stringify(plain(tab));
const EMPTY = { id: null, text: '', projects: null, files: [] };
const FIELDS = ['id', 'text', 'projects', 'files'];
const differ = (a, b) => FIELDS.filter(f => JSON.stringify(plain(a)[f]) !== JSON.stringify(plain(b)[f]));
export const MAX_FILES = 20;
export const MAX_TEXT = 512 * 1024;
/** What two tabs of one chat hold that isn't sent yet, for the one that stays. Said twice, it's there once. */
export const both = (stays, goes) => ({
    text: stays.text.includes(goes.text) ? stays.text : [stays.text, goes.text].filter(Boolean).join('\n'),
    files: [...stays.files, ...goes.files.filter(f => !f.id || !stays.files.some(x => x.id === f.id))].slice(0, MAX_FILES)
});
/** Whether something was written, attached or sent in a tab since it was `was`: then closing it, by who didn't know, mustn't lose that. */
export const gained = (was, now) =>
    (!!now.text.trim() && now.text !== was.text) || (!!now.id && now.id !== was.id) || now.files.some(f => !was.files.some(x => x.id === f.id));

/** What was changed in `was`: `put` took the place of what's between `from` and `to`. */
function edit(was, is) {
    // Written before or after it all: by letters alone it could seem to start inside a word
    if (is.startsWith(was)) return { from: was.length, to: was.length, put: is.slice(was.length) };
    if (is.endsWith(was)) return { from: 0, to: 0, put: is.slice(0, is.length - was.length) };
    const most = Math.min(was.length, is.length);
    let from = 0;
    while (from < most && was[from] === is[from]) from++;
    // Never half an emoji
    if (/[\uD800-\uDBFF]/.test(was[from - 1] ?? '')) from--;
    let end = 0;
    while (end < most - from && was.at(-1 - end) === is.at(-1 - end)) end++;
    if (end && /[\uDC00-\uDFFF]/.test(was.at(-end))) end--;
    return { from, to: was.length - end, put: is.slice(from, is.length - end) };
}
/** A text that two devices changed since it was `was`, with what each did. In the same place: one after the other. */
export function both_texts(was, mine, theirs) {
    if (mine === theirs || theirs === was) return mine;
    if (mine === was) return theirs;
    const [a, b] = [edit(was, mine), edit(was, theirs)];
    const same_place = a.from === b.from && a.to === b.to;
    if (!same_place && (a.to <= b.from || b.to <= a.from)) {
        const [one, two] = a.to <= b.from ? [a, b] : [b, a];
        return was.slice(0, one.from) + one.put + was.slice(one.to, two.from) + two.put + was.slice(two.to);
    }
    const [from, to] = [Math.min(a.from, b.from), Math.max(a.to, b.to)];
    const [m, t] = [a, b].map(e => was.slice(from, e.from) + e.put + was.slice(e.to, to));
    // The start of the other: typed on from there, and the mini had heard only that much
    const put = m.startsWith(t) ? m : t.startsWith(m) ? t : `${t}\n${m}`;
    return was.slice(0, from) + put + was.slice(to);
}
/** The same for its files: none that either added is lost, and one that either took out goes. */
export function both_files(was, mine, theirs) {
    const has = (files, f) => files.some(x => x.id === f.id);
    const stay = theirs.filter(f => has(mine, f) || !has(was, f)).map(f => mine.find(x => x.id === f.id) ?? { ...f });
    return [...stay, ...mine.filter(f => !f.id || (!has(was, f) && !has(theirs, f)))].slice(0, MAX_FILES);
}

const is_too_long = tab => tab.text.length > MAX_TEXT;
/** What to tell the mini, or null. `base`: the tabs as the mini has them. */
export function changes(mine, base) {
    const put = mine.flatMap((t, i) => {
        const had = base.find(b => b.key === t.key);
        // Too long to keep, or to send: it mustn't hold up the other tabs
        if (is_too_long(t)) return [];
        const { text, files } = had ?? EMPTY;
        const changed = differ(t, had ?? EMPTY);
        return !had || changed.length ? [{ ...plain(t), after: mine[i - 1]?.key ?? null, changed, had: { text, files } }] : [];
    });
    const close = base.filter(t => !mine.some(m => m.key === t.key)).map(({ key, id, text, files }) => ({ key, had: { id, text, files } }));
    return put.length || close.length ? { put, close } : null;
}

/** The tabs to show. `base`: what the mini had when last heard, `theirs`: what it has now. A tab that stays is the same object. */
export function merge(mine, base, theirs) {
    const had = new Map(base.map(t => [t.key, t]));
    const next = [];
    for (const tab of theirs) {
        const own = mine.find(t => t.key === tab.key);
        // Closed here, and the mini hasn't been told. Unless more came in it since
        if (!own && had.has(tab.key) && !gained(had.get(tab.key), tab)) continue;
        if (own) {
            // One the mini got from here without the page hearing so started empty
            const was = had.get(tab.key) ?? EMPTY;
            const changed = differ(own, was);
            own.text = both_texts(was.text, own.text, tab.text);
            own.files = both_files(was.files, own.files, tab.files);
            for (const field of ['id', 'projects']) if (!changed.includes(field)) own[field] = tab[field];
        }
        next.push(own ?? { ...tab, files: tab.files.map(f => ({ ...f })) });
    }
    for (const [i, own] of mine.entries()) {
        if (next.includes(own)) continue;
        // Closed elsewhere, and nothing was done in it here since, nor is on its way
        const busy = own.sending || own.files.some(f => f.sending);
        if (!busy && had.has(own.key) && look(had.get(own.key)) === look(own)) continue;
        // Its chat has a tab there already: that one stays, unless this one is sending, and has what wasn't sent in either
        const other = own.id ? next.findIndex(t => t.id === own.id) : -1;
        if (other >= 0) {
            if (own.sending) next[other] = Object.assign(own, both(own, next[other]));
            else Object.assign(next[other], both(next[other], own));
            continue;
        }
        // Beside its neighbour. One from before the mini was heard goes last
        const left = next.indexOf(mine[i - 1]);
        next.splice(left < 0 && !base.length ? next.length : left + 1, 0, own);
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
    /** What it had before this page was loaded again, until it's heard. */
    let before = null;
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
        const next = merge(mine(), base ?? before ?? [], state.tabs);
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
        // One too long to be sent stays as the mini had it
        const sent = (sending = mine().flatMap(t => (is_too_long(t) ? base.filter(b => b.key === t.key) : [plain(t)])));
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
        /** `had`: what `unconfirmed` gave as `base` before a reload, when the page's tabs are its `tabs`. */
        start(had = null) {
            if (line) return;
            before = had;
            line = {};
            connect();
        },
        /** Locked: nothing of the tabs stays here. */
        stop() {
            line?.call.abort();
            clearTimeout(timer);
            line = base = before = sending = held = timer = null;
            rev = -1;
        },
        changed: () => later(),
        flush,
        /** What the mini hasn't said it got, for a page that's about to go, which ends what's on its way. Told twice, it counts once. */
        unsent: () => base && changes(mine(), base),
        /** The page's tabs and what the mini had of them, to go on from after a reload, or null when it has them all. */
        unconfirmed() {
            const had = base ?? before ?? [];
            const now = mine();
            return changes(now, had) || now.some(is_too_long) ? { base: had, tabs: now.map(plain) } : null;
        },
        /** The page shows again: a phone that slept may hold a dead line. */
        wake() {
            if (!line || Date.now() - heard < QUIET_MS) return;
            line.call.abort();
            connect();
        }
    };
}
