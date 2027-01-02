// Full chat's open tabs, the same on every device (full/README.md): kept by the gate, in the order they show.
// A change is told to every page that watches. Tested in test/full-tabs.test.mjs.

import { MAX_FILES, MAX_TEXT, both, both_files, both_texts, gained } from './page/tabs.js';

export const MAX_TABS = 100;
const KEY = /^[\w-]{8,64}$/;
const is_short = s => typeof s === 'string' && s.length > 0 && s.length <= 300;

const FIELDS = ['id', 'text', 'projects', 'files'];
/** A tab as it's kept, and nothing else of what came. */
function read_tab({ key, id, text, projects, files } = {}) {
    const good =
        typeof key === 'string' &&
        KEY.test(key) &&
        (id === null || is_short(id)) &&
        typeof text === 'string' &&
        text.length <= MAX_TEXT &&
        (projects === null || (Array.isArray(projects) && projects.length <= 100 && projects.every(is_short))) &&
        Array.isArray(files) &&
        files.length <= MAX_FILES &&
        files.every(f => is_short(f?.id) && is_short(f.name));
    if (!good) throw new Error('This tab can’t be kept for your other devices.');
    return { key, id, text, projects, files: files.map(({ id, name }) => ({ id, name })) };
}

const kept_of = (stays, goes) => {
    const { text, files } = both(stays, goes);
    return { text: text.slice(0, MAX_TEXT), files };
};

/** `kept`: what `save` was last given, or null. `has_file`: whether an attached file is still there. */
export function tab_store({ kept, save, has_file = () => true }) {
    let { rev, tabs } = kept ?? { rev: 0, tabs: [] };
    const watchers = new Set();
    const state = () => ({ rev, tabs });
    function set(next) {
        if (JSON.stringify(next) === JSON.stringify(tabs)) return;
        save({ rev: rev + 1, tabs: next });
        [rev, tabs] = [rev + 1, next];
        for (const tell of [...watchers]) tell(state());
    }
    return {
        state,
        /**
         * `put`: tabs that are new or changed, each with the key it comes `after` if it's new (null: first) and the fields that `changed`, so that
         * the rest stays as another device left it, and the text and files it `had` before that: where another device changed those since, both count. `close`: each with its key and what it
         * `had`, as one in which more was written since stays. All of it or none.
         */
        change({ put = [], close = [] }) {
            if (!Array.isArray(put) || !Array.isArray(close)) throw new Error('not a list');
            // First: a chat's tab may have been closed and opened again
            const next = tabs.filter(t => {
                const closed = close.find(c => c?.key === t.key);
                return !closed || gained(read_tab({ ...t, id: null, text: '', files: [], ...closed.had }), t);
            });
            for (const given of put) {
                let tab = read_tab(given);
                const at = next.findIndex(t => t.key === tab.key);
                if (at >= 0 && Array.isArray(given.changed)) {
                    const now = next[at];
                    const had = read_tab({ ...now, text: '', files: [], ...given.had });
                    tab = { ...now, ...Object.fromEntries(FIELDS.filter(f => given.changed.includes(f)).map(f => [f, tab[f]])) };
                    if (given.changed.includes('text')) tab.text = both_texts(had.text, tab.text, now.text).slice(0, MAX_TEXT);
                    if (given.changed.includes('files')) tab.files = both_files(had.files, tab.files, now.files);
                    tab = read_tab(tab);
                }
                // One tab a chat: two devices may open it at the same moment
                const other = tab.id ? next.findIndex(t => t.id === tab.id && t.key !== tab.key) : -1;
                if (other >= 0) {
                    // What wasn't sent yet goes to the one that stays
                    next[other] = read_tab({ ...next[other], ...kept_of(next[other], tab) });
                    if (at >= 0) next.splice(at, 1);
                } else if (at >= 0) next[at] = tab;
                else {
                    const before = next.findIndex(t => t.key === given.after);
                    next.splice(given.after === null ? 0 : before < 0 ? next.length : before + 1, 0, tab);
                }
            }
            if (next.length > MAX_TABS) throw new Error(`At most ${MAX_TABS} tabs. Close some first.`);
            set(next);
            return state();
        },
        /** Files are removed after a while: a tab mustn't name one that's gone. */
        sweep() {
            set(tabs.map(t => ({ ...t, files: t.files.filter(f => has_file(f.id)) })));
        },
        /** Calls `tell` with every change, until the function it gives is called. */
        watch(tell) {
            watchers.add(tell);
            return () => watchers.delete(tell);
        }
    };
}
