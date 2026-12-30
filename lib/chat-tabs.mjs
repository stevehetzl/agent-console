// The chat's tabs (components/chat-tabs.tsx), in the Chat panel and on the Chat page (#225,
// #320; one set of tabs for both, #401) and in a ticket's Chats section (#309): which
// conversations are open, which one shows, and what a browser tab remembers of the panel's and
// the page's over a reload. Pure and tested (test/chat-tabs.test.mjs); the components keep the
// state, and only the panel's and the page's is saved.
//
// A tab is { key, id }: `key` names the tab on this page (it stays, so the chat in it keeps its
// stream and its box), `id` is the bridge's conversation id, null for a new chat until its first
// turn starts. Closing a tab never deletes the conversation; it stays in the list.

import { parse_conversation_list, parse_ticket_ref } from './agent-chat.mjs';
import { short_repo } from './boards.mjs';
import { LIBRARY_REPO, doc_ref, is_doc_path } from './library.mjs';

/**
 * The sessionStorage key holding the Chat panel's and page's open tabs and the shown one: they
 * last over a reload and end with the browser tab (#419).
 */
export const CHAT_TABS_KEY = 'chat-tabs';

/** At most this many tabs are remembered (the oldest opened go first). */
export const MAX_TABS = 12;

/**
 * @typedef {{ key: string, id: string | null }} Tab
 * @typedef {{ tabs: Tab[], active: string }} Tabs
 */

/** A conversation id as the bridge makes them: a short token, nothing that needs escaping. */
const ID = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * Whether a string can be a conversation id (so a URL's `c` or a stored value is used only then).
 * @param {unknown} id
 * @returns {id is string}
 */
export function is_conversation_id(id) {
    return typeof id === 'string' && ID.test(id);
}

/**
 * A page with one new chat.
 * @param {() => string} make_key
 * @returns {Tabs}
 */
export function fresh_tabs(make_key) {
    const key = make_key();
    return { tabs: [{ key, id: null }], active: key };
}

/**
 * The tabs this browser tab saved, checked: only tabs with a conversation id, each once, at most
 * `MAX_TABS`; the shown one is the saved one if it's still there, else the first. Nothing usable
 * (missing, unreadable, empty) is one new chat.
 * @param {string | null | undefined} raw
 * @param {() => string} make_key
 * @returns {Tabs}
 */
export function parse_tabs(raw, make_key) {
    let saved;
    try {
        saved = JSON.parse(String(raw || ''));
    } catch {
        return fresh_tabs(make_key);
    }
    const ids = Array.isArray(saved?.ids) ? saved.ids.filter(is_conversation_id) : [];
    const unique = [...new Set(ids)].slice(-MAX_TABS);
    if (!unique.length) return fresh_tabs(make_key);
    const tabs = unique.map(id => ({ key: make_key(), id }));
    const shown = tabs.find(t => t.id === saved.active) ?? tabs[0];
    return { tabs, active: shown.key };
}

/**
 * What to save: the open conversations' ids in tab order and the shown one's. A new chat with no
 * conversation yet isn't saved (after a reload it would be empty anyway).
 * @param {Tabs} state
 * @returns {string}
 */
export function save_tabs(state) {
    const ids = state.tabs.map(t => t.id).filter(is_conversation_id);
    const shown = state.tabs.find(t => t.key === state.active)?.id ?? null;
    return JSON.stringify({ ids: ids.slice(-MAX_TABS), active: shown });
}

/**
 * The tab that shows.
 * @param {Tabs} state
 * @returns {Tab}
 */
export function active_tab(state) {
    return state.tabs.find(t => t.key === state.active) ?? state.tabs[0];
}

/**
 * The busy tabs' keys as a set (one key, a list of them, or none).
 * @param {string | null | readonly string[] | undefined} busy
 * @returns {Set<string>}
 */
function busy_keys(busy) {
    if (busy === null || busy === undefined) return new Set();
    return new Set(typeof busy === 'string' ? [busy] : busy);
}

/**
 * Opens a conversation: shows its tab if one is open; else it takes the shown tab if that is a
 * new chat with nothing to lose, else a new tab after the shown one. `keep` names the tabs never
 * taken: those answering, with a message waiting for the turn, or holding text, screenshots or
 * messages.
 * @param {Tabs} state
 * @param {string} id
 * @param {() => string} make_key
 * @param {string | null | readonly string[]} [keep]
 * @returns {Tabs}
 */
export function open_tab(state, id, make_key, keep = null) {
    const taken = busy_keys(keep);
    const open = state.tabs.find(t => t.id === id);
    if (open) return { ...state, active: open.key };
    const shown = active_tab(state);
    const tab = { key: make_key(), id };
    if (shown && shown.id === null && !taken.has(shown.key)) {
        return { tabs: state.tabs.map(t => (t.key === shown.key ? tab : t)), active: tab.key };
    }
    const at = state.tabs.findIndex(t => t.key === shown?.key);
    const tabs = [...state.tabs];
    tabs.splice(at + 1, 0, tab);
    return { tabs, active: tab.key };
}

/**
 * Adds a new-chat tab at the end and shows it, whatever else is open (the page's + button, #287).
 * It starts with a copy of `working`, the projects ticked in the chat that was showing (#411);
 * with none, with the page's for a new chat (`tab_working`).
 * @param {Tabs} state
 * @param {() => string} make_key
 * @param {readonly string[]} [working]
 * @returns {Tabs & { tabs: Array<Tab & { working?: string[] }> }}
 */
export function add_tab(state, make_key, working = []) {
    const key = make_key();
    const tab = { key, id: null, ...(working.length ? { working: [...working] } : {}) };
    return { tabs: [...state.tabs, tab], active: key };
}

/**
 * A new chat (`/new`, "Chat about this"): shows a new-chat tab that is already open (and not
 * answering or waiting to send, `busy`), else adds one at the end. Only an added one starts with
 * `working` (`add_tab`, #411): an open one keeps its own projects.
 * @param {Tabs} state
 * @param {() => string} make_key
 * @param {string | null | readonly string[]} [busy]
 * @param {readonly string[]} [working]
 * @returns {Tabs}
 */
export function new_tab(state, make_key, busy = null, working = []) {
    const taken = busy_keys(busy);
    const empty = state.tabs.find(t => t.id === null && !taken.has(t.key));
    if (empty) return { ...state, active: empty.key };
    return add_tab(state, make_key, working);
}

/**
 * `/clear` in a tab that is answering or has a message waiting (#367): that tab is left as it is,
 * as when a conversation is picked from the menu there, and a new chat with its chosen projects
 * opens after it, its box focused.
 * @param {Tabs} state
 * @param {string} key the tab the command was typed in
 * @param {string[]} working
 * @param {() => string} make_key
 * @returns {Tabs & { tabs: Array<Tab & { working?: string[], focus?: boolean }> }}
 */
export function beside_tab(state, key, working, make_key) {
    const at = state.tabs.findIndex(t => t.key === key);
    const tab = { key: make_key(), id: null, working, focus: true };
    const tabs = [...state.tabs];
    tabs.splice(at < 0 ? tabs.length : at + 1, 0, tab);
    return { tabs, active: tab.key };
}

/**
 * Closes a tab (the conversation stays on the bridge). The shown tab's neighbour shows next, the
 * one after it, else before it; closing the last tab leaves one new chat.
 * @param {Tabs} state
 * @param {string} key
 * @param {() => string} make_key
 * @returns {Tabs}
 */
export function close_tab(state, key, make_key) {
    const at = state.tabs.findIndex(t => t.key === key);
    if (at < 0) return state;
    const tabs = state.tabs.filter(t => t.key !== key);
    if (!tabs.length) return fresh_tabs(make_key);
    if (state.active !== key) return { tabs, active: state.active };
    return { tabs, active: tabs[Math.min(at, tabs.length - 1)].key };
}

/**
 * A tab's chat now has a conversation id (its first turn started), or none (`/clear`, #367, or the
 * bridge lost it: null). If another tab already has that conversation, that other tab closes, so
 * it's open once. A tab with a conversation is no longer the one a "Chat about this" started
 * (`draft` goes), so once cleared it's a new chat like any other.
 * @param {Tabs} state
 * @param {string} key
 * @param {string | null} id
 * @returns {Tabs}
 */
export function set_tab_id(state, key, id) {
    const tab = state.tabs.find(t => t.key === key);
    if (!tab || tab.id === id) return state;
    const tabs = state.tabs
        .filter(t => t.key === key || id === null || t.id !== id)
        .map(t => {
            if (t.key !== key) return t;
            const next = /** @type {Tab & { draft?: string }} */ ({ ...t, id });
            if (id !== null) delete next.draft;
            return next;
        });
    const active = tabs.some(t => t.key === state.active) ? state.active : key;
    return { tabs, active };
}

/**
 * A tab's title: the one written for its conversation (`named`, #270), else the bridge's list's,
 * "New chat" without a conversation, and "Conversation" until there's one.
 * @param {Tab} tab
 * @param {{ id: string, title: string }[] | null | undefined} list
 * @param {Record<string, string>} [named] the titles the bridge's events gave, by conversation id
 * @returns {string}
 */
export function tab_title(tab, list, named = {}) {
    if (!tab.id) return 'New chat';
    return named[tab.id] || list?.find(c => c.id === tab.id)?.title || 'Conversation';
}

/**
 * The bridge's list with the titles its events gave (#270), so a list read before a title was
 * written never puts the old one back.
 * @template {{ id: string, title: string }} T
 * @param {T[]} list
 * @param {Record<string, string>} named
 * @returns {T[]}
 */
export function with_titles(list, named) {
    return list.map(c => (named[c.id] ? { ...c, title: named[c.id] } : c));
}

/**
 * The Chat page's address for a conversation: `/chat?c=<id>`, or `/chat?new=1` for a chat with
 * none yet: a bare `/chat` is Full chat's (`names_old_chat` in lib/full-chat.mjs).
 * @param {string | null | undefined} id
 * @returns {string}
 */
export function chat_href(id) {
    return is_conversation_id(id) ? `/chat?c=${encodeURIComponent(id)}` : '/chat?new=1';
}

/**
 * The conversations newest activity first (by `updated_at`; one without a readable time last).
 * @template {{ updated_at: string }} T
 * @param {T[]} list
 * @returns {T[]}
 */
export function newest_first(list) {
    const t = (c) => {
        const v = Date.parse(c.updated_at);
        return Number.isFinite(v) ? v : -Infinity;
    };
    return [...list].sort((a, b) => t(b) - t(a));
}

/**
 * The conversations that mention a ticket (#229) or filed it (#317), newest activity first, from
 * the bridge's list (GET /conversations, each with its `tickets`).
 * @param {unknown} body
 * @param {string} ref `owner/name#123` (the repo in any case)
 */
export function ticket_chats(body, ref) {
    const want = ref.toLowerCase();
    const list = /** @type {any} */ (body)?.conversations;
    const mine = (Array.isArray(list) ? list : []).filter(
        c => Array.isArray(c?.tickets) && c.tickets.some(t => String(t).toLowerCase() === want)
    );
    return newest_first(parse_conversation_list({ conversations: mine }));
}

/**
 * The tabs a ticket's Chats section starts with (#309): one, its newest chat, or a new one when
 * there's none. They aren't saved: a reload starts here again.
 * @param {{ id: string, updated_at: string }[]} chats from ticket_chats
 * @param {() => string} make_key
 * @returns {Tabs}
 */
export function ticket_tabs(chats, make_key) {
    const newest = newest_first(chats)[0];
    if (!newest) return fresh_tabs(make_key);
    const key = make_key();
    return { tabs: [{ key, id: newest.id }], active: key };
}

/**
 * The projects a tab's chat starts with: its own ("Chat about this", `/clear`, or copied by + and
 * `/new`), else, for a new chat, the page's for one (a ticket's repo). A conversation's come back
 * with it.
 * @param {Tab & { working?: string[] }} tab
 * @param {string[] | undefined} new_working
 * @returns {string[] | undefined}
 */
export function tab_working(tab, new_working) {
    return tab.working ?? (tab.id ? undefined : new_working);
}

/**
 * "Chat about this" on a ticket's page (#226): the Chat page with the ticket's reference to put
 * in a new chat's box, `/chat?ticket=owner%2Fname%23123`. The link's address; a plain click
 * opens the Chat panel instead (#348, `about_tab`).
 * @param {string} repo
 * @param {number} number
 * @returns {string}
 */
export function chat_about_href(repo, number) {
    return `/chat?ticket=${encodeURIComponent(`${repo}#${Number(number)}`)}`;
}

/**
 * What a new chat about a ticket starts its box with.
 * @param {{ repo: string, number: number }} about from parse_ticket_ref
 */
function ticket_draft(about) {
    return `${about.repo}#${about.number}`;
}

/**
 * What a new chat about a document starts its box with: `<repo>/<path>`, or null when it isn't a
 * document's path or a repo's name.
 * @param {string | null | undefined} doc
 * @param {string | null | undefined} repo the repo's name; the workspace's without one
 * @returns {string | null}
 */
function doc_draft(doc, repo) {
    if (!is_doc_path(doc) || (repo && !/^(?!\.+$)[A-Za-z0-9_.-]+$/.test(repo))) return null;
    return doc_ref(doc, repo || LIBRARY_REPO);
}

/**
 * A file attached to a new chat as it starts (#414: why a ticket is stuck), in the shape the
 * chat sends files.
 * @typedef {{ name: string, media_type: string, data: string }} TabFile
 */

/**
 * The tabs with a new chat about a ticket shown (the URL's `?ticket=`, a full reference): its
 * box starts with the reference, not sent, with `files` attached, and the ticket's repo is its
 * chosen project. Not a reference: the tabs as they were.
 * @param {Tabs} state
 * @param {string | null | undefined} ticket
 * @param {() => string} make_key
 * @param {string | null | readonly string[]} [busy]
 * @param {TabFile[]} [files]
 * @returns {Tabs & { tabs: Array<Tab & { draft?: string, working?: string[], files?: TabFile[] }> }}
 */
export function ticket_tab(state, ticket, make_key, busy = null, files) {
    const about = parse_ticket_ref(ticket);
    if (!about) return state;
    const next = new_tab(state, make_key, busy);
    const draft = ticket_draft(about);
    return {
        ...next,
        tabs: next.tabs.map(t =>
            t.key === next.active ? { ...without_files(t), draft, working: [about.repo], ...(files ? { files } : {}) } : t
        )
    };
}

/** A tab without what an earlier "Chat about this" attached, for one taken for another. */
function without_files(tab) {
    const rest = /** @type {Tab & { files?: TabFile[] }} */ ({ ...tab });
    delete rest.files;
    return rest;
}

/**
 * "Chat about this" on a Library document (#228): the Chat page with the document to name in a
 * new chat's box, `/chat?doc=<path>`, with `repo=<name>` when it isn't the workspace's (#273).
 * @param {string} path
 * @param {string} [repo] owner/name
 * @returns {string}
 */
export function chat_doc_href(path, repo = LIBRARY_REPO) {
    const other = repo === LIBRARY_REPO ? '' : `repo=${encodeURIComponent(short_repo(repo))}&`;
    return `/chat?${other}doc=${encodeURIComponent(path)}`;
}

/**
 * The tabs with a new chat about a document shown (the URL's `?doc=` and `?repo=`): its box
 * starts with `<repo>/<path>`, not sent. Not a document's path or a repo's name: the tabs as
 * they were.
 * @param {Tabs} state
 * @param {string | null | undefined} doc
 * @param {() => string} make_key
 * @param {string | null | readonly string[]} [busy]
 * @param {string | null} [repo] the repo's name; the workspace's without one
 * @returns {Tabs & { tabs: Array<Tab & { draft?: string }> }}
 */
export function doc_tab(state, doc, make_key, busy = null, repo = null) {
    const draft = doc_draft(doc, repo);
    if (draft === null) return state;
    const next = new_tab(state, make_key, busy);
    return {
        ...next,
        // An empty tab reused may have a ticket's repo chosen (#226): a document's chat has none
        tabs: next.tabs.map(t => (t.key === next.active ? { ...without_files(t), draft, working: undefined } : t))
    };
}

/**
 * The tabs with what the page's URL names opened on top and shown: a conversation (`?c=`), then a
 * ticket (`?ticket=`) or a document (`?doc=`, `?repo=`). `state` is what this browser saved on a
 * first load, and the tabs the page already has when it shows again (#295: Next keeps a left
 * page), so each chat stays as it was left; `keep` then names those with something to lose, never
 * taken for another.
 * @param {Tabs} state
 * @param {{ c?: string | null, ticket?: string | null, doc?: string | null, repo?: string | null,
 *   files?: TabFile[] }} named `files` only from the panel's own request, never a URL
 * @param {() => string} make_key
 * @param {string | null | readonly string[]} [keep]
 * @returns {Tabs}
 */
export function linked_tabs(state, named, make_key, keep = null) {
    const opened = is_conversation_id(named.c) ? open_tab(state, named.c, make_key, keep) : state;
    const about = ticket_tab(opened, named.ticket, make_key, keep, named.files);
    const drafted = doc_tab(about, named.doc, make_key, keep, named.repo);
    if (drafted === opened || !state.tabs.some(t => t.key === drafted.active)) return drafted;
    // An empty chat already open took the draft: a chat reads it only as it starts, so this one
    // starts again, under a new key
    const key = make_key();
    return { tabs: drafted.tabs.map(t => (t.key === drafted.active ? { ...t, key } : t)), active: key };
}

/**
 * What a "Chat about this" link names, as `linked_tabs` takes it: its `?ticket=`, or its `?doc=`
 * and `?repo=`.
 * @param {string} href from chat_about_href or chat_doc_href
 */
export function about_of_href(href) {
    const params = new URLSearchParams(href.slice(href.indexOf('?') + 1));
    return { ticket: params.get('ticket'), doc: params.get('doc'), repo: params.get('repo') };
}

/**
 * What the Chat page's address names, as `linked_tabs` takes it: `?c=`, `?ticket=`, `?doc=` and
 * `?repo=`.
 * @param {string} search `location.search`
 */
export function named_of_search(search) {
    return { c: new URLSearchParams(search).get('c'), ...about_of_href(search) };
}

/**
 * The mark on a history entry whose address the Chat page wrote itself (#401): it says which tab
 * showed, so it isn't a link asking for one.
 */
export const MIRRORED = 'chatShown';

/**
 * What a showing of the Chat page asks of the tabs: what its address names (`named_of_search`),
 * used once. Coming back (`returning`: the page was shown before) to an address the page wrote
 * itself, as Back does, names nothing, so the tabs stay as they were left, wherever that was
 * (#401): a tab closed or switched in the panel since isn't undone.
 * @param {string} search `location.search`
 * @param {any} entry `history.state`
 * @param {boolean} returning
 */
export function named_of_visit(search, entry, returning) {
    return named_of_search(returning && entry?.[MIRRORED] ? '' : search);
}

/**
 * The Chat page's address to write over the one there is, so it shows the shown conversation's:
 * null when there's nothing to write, or away from `/chat`, whose address is never changed.
 * @param {{ pathname: string, search: string }} at `location`
 * @param {string | null} id the shown tab's conversation
 * @param {any} entry `history.state`
 * @returns {string | null}
 */
export function mirror_href(at, id, entry) {
    if (at.pathname !== '/chat') return null;
    const href = chat_href(id);
    return at.pathname + at.search === href && entry?.[MIRRORED] ? null : href;
}

/**
 * Whether a click is the plain one that "Chat about this" takes for the Chat panel (#348): the
 * main button with no modifier. Any other is the browser's (a new tab or window).
 * @param {{ button: number, metaKey: boolean, ctrlKey: boolean, shiftKey: boolean, altKey: boolean }} e
 */
export function is_plain_click(e) {
    return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

/**
 * The Chat panel's tabs after "Chat about this" (#348). A chat started for the same ticket or
 * document with no conversation yet, and still holding something, is shown again as it was left
 * (`refocus` counts up, so its box takes the focus). Else it's `linked_tabs`' new chat. A
 * request with files (#414) only shows again a chat that started with the same ones, so a newer
 * explanation is never dropped for an earlier one.
 * @param {Tabs & { tabs: Array<Tab & { draft?: string, refocus?: number, files?: TabFile[] }> }} state
 * @param {{ ticket?: string | null, doc?: string | null, repo?: string | null, files?: TabFile[] }} named
 *   from about_of_href, and the files to attach
 * @param {() => string} make_key
 * @param {string | null | readonly string[]} [keep] the tabs never taken, as in open_tab
 * @returns {Tabs}
 */
export function about_tab(state, named, make_key, keep = null) {
    const ticket = parse_ticket_ref(named.ticket);
    const draft = ticket ? ticket_draft(ticket) : doc_draft(named.doc, named.repo);
    if (draft === null) return state;
    const held = busy_keys(keep);
    const contents = files => files?.map(f => f.data).join();
    // One emptied since isn't held: it gives way, and starts with the reference again
    const same = state.tabs.find(
        t =>
            t.id === null &&
            t.draft === draft &&
            held.has(t.key) &&
            (!named.files || contents(t.files) === contents(named.files))
    );
    if (!same) return linked_tabs(state, named, make_key, keep);
    return {
        tabs: state.tabs.map(t => (t === same ? { ...t, refocus: (same.refocus ?? 0) + 1 } : t)),
        active: same.key
    };
}
