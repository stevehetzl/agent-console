// The page in the console's frame. The browser keeps the unlock's token, for every tab, until it ends.
import { context_meter } from '/context.js';
import { $, button, icon, make } from '/dom.js';
import { edit_view } from '/edit.js';
import { image_view } from '/images.js';
import { chat_log } from '/log.js';
import { model_menu } from '/model.js';
import { side_pane } from '/pane.js';
import { projects_row } from '/projects.js';
import { running_menu } from '/running.js';
import { counts, leaving, still_running } from '/runs.js';
import { ago } from '/steps.js';
import { suggestions } from '/suggest.js';
import { tooltips } from '/dom.js';
import { both_texts, plain, tab_sync } from '/tabs.js';
import { chats_about, theirs_to_open, tickets_in, with_projects, with_ticket } from '/words.js';

const KEY = 'full-token';
/** In a ticket's Chats, that ticket: only the chats about it show. The frame of the panel and the Chat page has none. */
const ticket = new URLSearchParams(location.search).get('ticket')?.toLowerCase() || null;
// A ticket's tabs are this browser's alone. Without a ticket: where the tabs were before the mini kept them (#528), taken over once.
// Every frame in the browser's tab shares its storage
const TABS = ticket ? `full-tabs:${ticket}` : 'full-tabs';
/** The tabs while the mini hasn't confirmed them all: a reload, also with the mini out of reach, goes on from there. */
const UNSENT = 'full-unsent';
/** The key of the tab in front: each device has its own, and a new window starts on the last one. */
const FRONT = 'full-front';
/** The chat picked in the console's Running list (running-page.js), until this page shows it. */
const PICKED = 'full-picked';
const MAX_FILE = 50 * 1024 * 1024;
const MAX_FILES = 20;
const text = $('text');
const token = () => localStorage.getItem(KEY);
const touch = matchMedia('(pointer: coarse)');
let unlocked = false;

/** `body`: what to send as JSON, or a file as it is. */
async function call(url, body) {
    const res = await fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: token() ? { authorization: `Bearer ${token()}` } : {},
        body: body instanceof Blob ? body : body && JSON.stringify(body)
    }).catch(() => null);
    if (!res) throw new Error('The Mac mini isn’t answering.');
    const value = await res.json();
    if (res.status === 401) show();
    if (!res.ok) throw Object.assign(new Error(value.error), { status: res.status });
    return value;
}
function problem(words) {
    $('problem').textContent = words ?? '';
    $('problem').hidden = !words;
}

// The lock

async function show() {
    const asked = token();
    const status = await call('/api/status').catch(() => null);
    // Locked or unlocked meanwhile, maybe in another tab: this answer is about the old token
    if (token() !== asked) return show();
    if (status && !status.unlocked) localStorage.removeItem(KEY);
    const before = unlocked;
    unlocked = !!status?.unlocked;
    if (!unlocked) tell_console(null);
    $('locked').hidden = unlocked;
    $('beside').hidden = !unlocked;
    document.querySelector('header').hidden = document.querySelector('main').hidden = !unlocked;
    $('unlock').hidden = !status || unlocked;
    $('lock-other').hidden = !status?.open_on?.length || unlocked;
    $('state').textContent = !status ? 'The Mac mini isn’t answering.' : status.open_on?.length ? `Unlocked on ${status.open_on.join(' and ')}, not here.` : 'Locked';
    if (unlocked) {
        if (!ticket) sync.start(unsent?.base);
        if (!before) show_tab(now);
        else if (!watching) watch();
        list();
        if (!before) model.load();
        open_named();
        take_picked();
    } else if (status) {
        // Locked: what was said must not stay on the screen, nor what was about to be
        leave();
        clear();
        pane.close();
        images.clear();
        edits.clear();
        if (ticket || kept) {
            for (const tab of tabs) Object.assign(tab, { text: '', files: [], projects: null });
            // The mini hasn't got these yet: their chats are all that stays
            if (!ticket) sessionStorage.setItem(TABS, JSON.stringify({ tabs: tabs.map(plain), at: tabs.indexOf(now) }));
            sync.stop();
        } else {
            // The mini has them, for the next unlock
            sync.stop();
            synced = false;
            tabs = [(now = new_tab())];
        }
        unsent = null;
        sessionStorage.removeItem(UNSENT);
        // Nor in what a ticket's Chats that was left had kept
        for (const key of Object.keys(sessionStorage)) if (key.startsWith('full-tabs:')) sessionStorage.removeItem(key);
        sessionStorage.removeItem(PICKED);
        subject = null;
        save();
        text.value = '';
        for (const e of ['tabs', 'found', 'attached', 'projects-button', 'projects-menu', 'chat-title', 'earlier']) $(e).replaceChildren();
        suggest.hide();
        looks.clear();
        $('find').value = '';
        problem();
        menu(false);
        running.clear();
        model.clear();
        new_pick = {};
        say_left(null);
        closing.clear();
        chats = null;
        folders = [];
        projects.close();
        projects.show([], []);
        $('projects-button').replaceChildren();
        $('chat-title').title = '';
        shown_tabs = '';
        for (const url of pictures.values()) url.then(URL.revokeObjectURL, () => {});
        pictures.clear();
    }
}

let popup = null;
$('unlock').addEventListener('click', () => {
    // In a window of its own, whose address the owner can see and no other page can frame
    const [width, height] = [440, 520];
    // In the middle of the browser's window, which these measure from inside the frame too
    const left = Math.round(screenX + (outerWidth - width) / 2);
    const top = Math.round(screenY + (outerHeight - height) / 2);
    popup = window.open('/unlock', 'full-unlock', `popup,width=${width},height=${height},left=${left},top=${top}`);
    if (!popup) $('state').textContent = 'Your browser blocked the unlock window. Allow pop-ups for this page.';
});
$('lock-other').addEventListener('click', lock_all);
/** Every device's unlock ends, and what runs stops. */
async function lock_all() {
    const done = await call('/api/lock', {}).catch(() => null);
    localStorage.removeItem(KEY);
    await show();
    if (done && done.stopped === null) $('state').textContent = 'Locked, but Claude’s runner didn’t answer: check the mini.';
}
window.addEventListener('message', event => {
    // Only from the unlock window itself: the console's messages are never listened to
    if (event.origin !== location.origin || event.source !== popup || typeof event.data?.token !== 'string') return;
    localStorage.setItem(KEY, event.data.token);
    show();
});
// Another tab locked or unlocked (null: all of it was cleared)
window.addEventListener('storage', event => (event.key === KEY || event.key === null) && show());

// The tabs: each a chat, or a new one (no id yet), with what's in its box and the projects ticked for it (null: none yet)

const new_tab = (id = null, projects = null) => ({ key: crypto.randomUUID(), id, text: '', files: [], projects });
/** Those of this browser. Null once the mini has them. */
let kept = JSON.parse(sessionStorage.getItem(TABS) ?? 'null');
/** What the mini hadn't confirmed before this page was loaded. Null once it has said what it has. */
let unsent = kept || ticket ? null : JSON.parse(sessionStorage.getItem(UNSENT) ?? 'null');
let tabs = kept?.tabs.map(t => ({ ...new_tab(), ...t })) ?? unsent?.tabs ?? [];
if (!tabs.length) tabs = [new_tab()];
let now = tabs[kept?.at] ?? tabs.find(t => t.key === sessionStorage.getItem(FRONT)) ?? tabs[0];
/** The mini's chats, newest first, once it has said. */
let chats = null;
/** The projects a chat can run in, the usual one first. */
let folders = [];
let shown_tabs = '';
/** What parts of the page last showed. Kept here, not on them: Lock must leave no names behind. */
const looks = new Map();
function is_new_look(e, look) {
    if (looks.get(e) === look) return false;
    looks.set(e, look);
    return true;
}
/** Chats that finished while another was looked at. */
const unseen = new Set();

/** A reload keeps the tabs and what wasn't sent yet: the mini has them, but for a ticket's. */
function save() {
    if (ticket) return sessionStorage.setItem(TABS, JSON.stringify({ tabs: tabs.map(plain), at: tabs.indexOf(now) }));
    const left = sync.unconfirmed();
    try {
        if (left) sessionStorage.setItem(UNSENT, JSON.stringify(left));
        else sessionStorage.removeItem(UNSENT);
    } catch {
        // More than the browser keeps: the mini gets it all the same
    }
    // Until the mini has said, the tab in front is only a stand-in
    if (!synced) return;
    for (const storage of [sessionStorage, localStorage]) storage.setItem(FRONT, now.key);
    sync.changed();
}
/** Whether the mini has said which tabs are open, since the unlock. */
let synced = false;
const sync = tab_sync({
    send: change => call('/api/tabs', change),
    async listen(got, signal) {
        const res = await fetch('/api/tabs', { headers: { authorization: `Bearer ${token()}` }, signal });
        if (!res.ok) return;
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let rest = '';
        while (true) {
            const { done, value } = await reader.read();
            if (done) return;
            const lines = (rest + value).split('\n');
            rest = lines.pop();
            for (const line of lines) got(line && JSON.parse(line));
        }
    },
    // What stood in until the mini had said isn't a tab the owner opened
    mine: () => (synced || unsent ? tabs : tabs.filter(t => !is_empty(t))),
    show: take_tabs,
    dropped: show,
    // Not that the mini doesn't answer: the page says so itself
    problem: e => e.status === 400 && problem(e.message)
});
/** The tabs as they are on every device now. The one in front stays, unless it was closed elsewhere. */
function take_tabs(next, first) {
    const at = tabs.indexOf(now);
    tabs = next.length ? next : [new_tab()];
    if (first) {
        synced = true;
        kept = unsent = null;
        sessionStorage.removeItem(TABS);
    }
    if (tabs.includes(now)) {
        // Sent or cleared elsewhere: it's another chat now
        if (now.id !== shown_id) show_tab(now, false);
        else if (now.text !== text.value) {
            suggest.hide();
            // The caret stays where it was, unless the change was before it
            const caret = text.selectionStart;
            const stays = now.text.startsWith(text.value.slice(0, caret));
            text.value = now.text;
            if (stays) text.setSelectionRange(caret, caret);
            grow();
        }
    } else {
        const front = [sessionStorage, localStorage].map(s => tabs.find(t => t.key === s.getItem(FRONT))).find(Boolean);
        const same = now.id && tabs.find(t => t.id === now.id);
        show_tab(same || (first ? (front ?? tabs.at(-1)) : tabs[Math.min(at, tabs.length - 1)]), false);
    }
    if (chats && tabs.some(t => t.id && !chat_of(t))) list();
    show_box();
    show_tabs();
    save();
}
/** The chat that shows, as its tab may have become another elsewhere. */
let shown_id = null;
/** A new chat nothing was written in yet: in a ticket's Chats its box has the ticket's name. */
const is_empty = tab => !tab.id && !tab.files.length && !tab.sending && (!tab.text || tab.text.trim().toLowerCase() === ticket);
/** The ticket's name and project, from the mini: the console isn't trusted. Asked for once. */
let subject = null;
const get_subject = () =>
    (subject ??= call(`/api/about?${new URLSearchParams({ ticket })}`).catch(e => {
        subject = null;
        throw e;
    }));
/** Puts the ticket in an empty new chat's box. */
async function name_ticket(tab) {
    try {
        const { text: name, folder } = await get_subject();
        if (!unlocked || !tabs.includes(tab) || !is_empty(tab) || tab.text) return;
        Object.assign(tab, { text: `${name} `, projects: tab.projects ?? [folder] });
        save();
        if (tab !== now) return;
        text.value = tab.text;
        grow();
        show_box();
    } catch (e) {
        if (tab === now) problem(e.message);
    }
}
const chat_of = tab => chats?.find(c => c.id === tab.id);
/** The projects ticked: until the owner changes them, those its chat was told of. The usual folder isn't one: Claude always has it. */
const ticks = tab => (tab.projects ?? chat_of(tab)?.projects ?? []).filter(name => name !== folders[0]);
/** Where a chat runs: a new one in the usual folder. */
const folder_of = tab => chat_of(tab)?.folder ?? folders[0];
const tick = names => {
    now.projects = names;
    save();
    show_projects();
};
const projects = projects_row(tick);
const show_projects = () => {
    const chosen = ticks(now);
    // One whose folder is gone stays, ticked
    if (folders.length) projects.show([...new Set([...folders.slice(1), ...chosen])], chosen, folders[0]);
};
/** What a new chat starts with: the last model and effort picked in any. */
let new_pick = {};
const model = model_menu({
    load: () => call('/api/models'),
    async change(pick) {
        const tab = now;
        problem();
        try {
            const { pick: set } = await call('/api/model', { chat: tab.id, ...pick });
            new_pick = set;
            const chat = chat_of(tab);
            if (chat) Object.assign(chat, set);
        } catch (e) {
            problem(e.message);
        }
    },
    settled() {
        show_box();
        list();
    }
});
/** `focus`: not for what another device did. */
function show_tab(tab, focus = true) {
    suggest.hide();
    pane.close();
    now = tab;
    shown_id = tab.id;
    unseen.delete(tab.id);
    save();
    leave();
    clear();
    problem();
    text.value = tab.text;
    // Another tab's files may have the same names
    looks.delete($('attached'));
    show_box();
    grow();
    show_tabs();
    // Also when it was open already, and the row was scrolled away from it
    to_current();
    watch();
    if (focus && !touch.matches) text.focus();
    // Once it's known that no chat about it is there to open instead
    if (ticket && chats && !tab.text && is_empty(tab)) name_ticket(tab);
}
function open_chat(id) {
    let tab = tabs.find(t => t.id === id);
    if (!tab) {
        tab = new_tab(id);
        // An empty new chat gives its place
        const spare = is_empty(now);
        tabs.splice(tabs.indexOf(now) + (spare ? 0 : 1), spare ? 1 : 0, tab);
    }
    menu(false);
    show_tab(tab);
}
/** What the console's "Chat about this" named, after the address's `#`, until the page is unlocked. */
let named = null;
function read_address() {
    if (location.hash.length < 2) return;
    named = location.hash.slice(1);
    // Taken once, not again by a reload
    history.replaceState(null, '', location.pathname + location.search);
}
/** A new chat with it in the box, never sent by itself. The mini says what it is: the console isn't trusted. */
async function open_named() {
    if (!named) return;
    const about_it = new URLSearchParams(named);
    named = null;
    const asked = `/api/about?${about_it}`;
    try {
        const { text: about, folder } = await call(asked);
        if (!unlocked) return;
        const words = `${about} `;
        let tab = tabs.find(t => !t.id && !t.sending && t.text === words) ?? tabs.find(t => !t.id && !t.sending && !t.text && !t.files.length);
        if (!tab) tabs.push((tab = new_tab()));
        Object.assign(tab, { text: words, projects: [folder] });
        menu(false);
        show_tab(tab);
    } catch (e) {
        problem(e.message);
    }
}
window.addEventListener('hashchange', () => {
    read_address();
    if (unlocked) open_named();
});
/** Opens what was picked in the console's Running list, once this frame is in sight. A ticket's Chats leaves it to the panel's. */
function take_picked() {
    const id = !ticket && unlocked && seen_now() && sessionStorage.getItem(PICKED);
    if (!id) return;
    sessionStorage.removeItem(PICKED);
    open_chat(id);
}
window.addEventListener('storage', event => event.storageArea === sessionStorage && event.key === PICKED && take_picked());
function add_tab() {
    // With no projects ticked, as /new
    const tab = new_tab();
    tabs.push(tab);
    show_tab(tab);
}
/** Only the tab goes: the chat stays, and so does what Claude is doing in it. */
function close_tab(tab) {
    const at = tabs.indexOf(tab);
    const left = still_running(chat_of(tab));
    tabs = tabs.filter(t => t !== tab);
    if (!tabs.length) tabs = [new_tab()];
    if (tab === now) show_tab(tabs[Math.min(at, tabs.length - 1)]);
    else {
        save();
        show_tabs();
    }
    say_left(left);
}
/** Chats closed with /close that are still on the Running list: each leaves it once it's idle, never in the middle of work. */
let closing = new Set();
function close_chat(tab) {
    const left = still_running(chat_of(tab));
    if (tab.id) closing.add(tab.id);
    close_tab(tab);
    if (left) say_left(`${left} It leaves Running when that’s done.`);
    list();
}
/** With a list just read. */
function end_closed() {
    const { idle, wait } = leaving(chats, closing, tabs.flatMap(t => t.id ?? []));
    // Those being ended are out of it meanwhile, as lists may come close together
    closing = new Set(wait);
    for (const id of idle)
        // Refused when it's at work again: the next list tells
        call('/api/end', { chat: id }).then(list, () => unlocked && closing.add(id));
}
let left_until = null;
/** For a moment: what goes on without its tab. */
function say_left(words) {
    clearTimeout(left_until);
    $('left').textContent = words ?? '';
    $('left').hidden = !words;
    if (words) left_until = setTimeout(say_left, 8000);
}
const state_of = chat => (chat?.waiting ? 'waiting' : chat?.working ? 'working' : unseen.has(chat?.id) ? 'done' : '');
const STATES = { waiting: 'waits for you', working: 'working', done: 'finished' };
function mark(state) {
    const e = make('span', { className: `mark ${state}` });
    e.setAttribute('role', 'img');
    e.setAttribute('aria-label', STATES[state]);
    return e;
}
function show_tabs() {
    const rows = tabs.map(tab => {
        const chat = chats?.find(c => c.id === tab.id);
        return { title: tab.id ? (chat?.title ?? '…') : 'New chat', about: chat?.about, state: state_of(chat), current: tab === now };
    });
    // Only when something changed: a button must not move from under the pointer
    if (shown_tabs === (shown_tabs = JSON.stringify(rows))) return;
    // In full, as its tab cuts it off
    $('chat-title').textContent = $('chat-title').title = chat_of(now)?.title ?? '';
    const focused = $('tabs').contains(document.activeElement);
    // As it was last drawn: the running count may have just made the row narrower
    const [at, seen] = [tab_row.scrollLeft, in_sight];
    $('tabs').replaceChildren(
        ...rows.map(({ title, about, state, current }, i) => {
            const tab = tabs[i];
            const name = make('button', { type: 'button', className: 'name', title: about ? `${title} - ${about}` : title, onclick: () => show_tab(tab) }, ...(state ? [mark(state)] : []), make('span', { textContent: title }));
            if (current) name.setAttribute('aria-current', 'page');
            const close = button(`Close ${title}`, { className: 'close', title: 'Close the tab. The chat stays.', onclick: () => close_tab(tab) }, icon('close'));
            return make('div', { className: current ? 'tab current' : 'tab' }, name, close);
        })
    );
    // A new mark or title leaves the row where the owner scrolled it. The titles that came may push out a tab that showed
    tab_row.scrollLeft = at;
    if (focused) tab_row.querySelector('.current .name').focus({ preventScroll: true });
    if (seen) to_current();
    look_at_row();
}
const tab_row = $('tabs');
/** Whether the open chat's tab showed when the row was last scrolled or drawn. */
let in_sight = true;
function current_shows() {
    const [row, tab] = [tab_row, tab_row.querySelector('.current')].map(e => e?.getBoundingClientRect());
    return !!tab && tab.left >= row.left - 1 && tab.right <= row.right + 1;
}
function to_current() {
    tab_row.querySelector('.current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    look_at_row();
}
function look_at_row() {
    in_sight = current_shows();
    $('tabs-back').hidden = tab_row.scrollLeft < 2;
    $('tabs-on').hidden = tab_row.scrollLeft + tab_row.clientWidth > tab_row.scrollWidth - 2;
}
/** Most of a row on, so that one tab stays to go by. */
function more_tabs(way) {
    const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    tab_row.scrollBy({ left: way * Math.max(tab_row.clientWidth - 120, 80), behavior });
}
$('tabs-back').addEventListener('click', () => more_tabs(-1));
$('tabs-on').addEventListener('click', () => more_tabs(1));
tab_row.addEventListener('scroll', look_at_row);
// A mouse's wheel only goes up and down. A trackpad's sideways swipe stays the browser's. Over the arrows too
$('tab-row').addEventListener(
    'wheel',
    event => {
        if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX) || tab_row.scrollWidth <= tab_row.clientWidth) return;
        event.preventDefault();
        tab_row.scrollLeft += event.deltaY * (event.deltaMode ? 30 : 1);
    },
    { passive: false }
);
// Also when the page shows after it was hidden, where nothing scrolls. The running count resizes the row too: that leaves it where the owner scrolled it
let was_hidden = true;
new ResizeObserver(() => {
    if (was_hidden || in_sight) to_current();
    else look_at_row();
    was_hidden = !tab_row.clientWidth;
}).observe(tab_row);
$('add').addEventListener('click', add_tab);

/** Whether the frame shows: the console loads it hidden, and keeps it so while it isn't wanted. Not until the browser says so. */
let in_view = false;
const seen_now = () => in_view && !document.hidden;
function seen_again() {
    if (!unlocked || !seen_now()) return;
    take_picked();
    if (!ticket) sync.wake();
    list();
}
new IntersectionObserver(entries => {
    in_view = entries.at(-1).isIntersecting;
    seen_again();
}).observe(document.documentElement);
document.addEventListener('visibilitychange', () => {
    seen_again();
    if (document.hidden) sync.flush();
});
// A reload right after a key: what the mini hasn't got yet still goes
window.addEventListener('pagehide', () => {
    const body = unlocked && sync.unsent();
    if (body) fetch('/api/tabs', { method: 'POST', keepalive: true, headers: { authorization: `Bearer ${token()}` }, body: JSON.stringify(body) }).catch(() => {});
});

async function list() {
    const asked = new Set(tabs.map(t => t.id));
    // What the owner has seen isn't told on Telegram
    const looking = seen_now() && now.id;
    const got = await call(looking ? `/api/chats?looking=${encodeURIComponent(looking)}` : '/api/chats').catch(() => null);
    if (!got || !unlocked) return;
    const before = ticket && chats;
    for (const c of got.chats) {
        const was = chats?.find(x => x.id === c.id);
        if (was?.working && !c.working && c.id !== now.id) unseen.add(c.id);
    }
    chats = got.chats;
    folders = got.folders;
    new_pick = got.pick ?? {};
    // What runs is about every chat: the panel has it
    if (!ticket) running.show(chats, got.places, folders[0], tabs.flatMap(t => t.id ?? []));
    tell_console(counts(chats));
    // One the mini no longer has. Not one that was made since it was asked
    for (const tab of tabs) if (tab.id && asked.has(tab.id) && !chats.some(c => c.id === tab.id)) close_tab(tab);
    if (ticket) open_theirs(before);
    end_closed();
    show_tabs();
    show_box();
    show_found();
}
/** A ticket's Chats: opens the chats about it that weren't there `before` (null: a first look, which starts on the newest). */
function open_theirs(before) {
    // One being sent is in the list before its tab knows its id
    if (before && tabs.some(t => t.sending)) return;
    const theirs = theirs_to_open(chats, ticket, before);
    const added = theirs.filter(id => !tabs.some(t => t.id === id)).map(id => new_tab(id));
    if (before) {
        tabs.push(...added);
        if (added.length) save();
        return;
    }
    const stay = !is_empty(now);
    tabs = [...added, ...tabs.filter(t => !is_empty(t))];
    if (!tabs.length) tabs = [new_tab()];
    if (stay) save();
    else show_tab(tabs.find(t => t.id && t.id === theirs[0]) ?? tabs[0]);
}

// What runs, with a tab or not

const running = running_menu({
    open_chat,
    opened: () => {
        menu(false);
        list();
    },
    stop_task: (chat, task) => call('/api/stop-task', { chat, task }).then(list),
    end: chat => call('/api/end', { chat }).then(list),
    lock: lock_all
});
/** The console's button gets two numbers, or null while locked: never a name. Only the consoles may frame this page (its CSP), so nobody else hears it. */
function tell_console(numbers) {
    if (parent !== window) parent.postMessage({ full_chat: numbers }, '*');
}

/** Whether the pane is open, so that the Chat page gives it room (#503): never what's in it. */
function tell_console_pane(open) {
    if (parent !== window) parent.postMessage({ full_pane: open }, '*');
}

// All chats

const chat_row = c => {
    const state = state_of(c);
    const row = make('button', { type: 'button', className: 'chat-row', title: c.title }, make('span', { className: 'title', textContent: c.title }));
    if (state) row.prepend(mark(state));
    if (c.old) row.append(make('span', { className: 'where', textContent: 'read only' }));
    else if (c.folder !== folders[0]) row.append(make('span', { className: 'where', textContent: c.folder }));
    row.append(make('span', { className: 'ago', textContent: ago(c.at) }));
    row.addEventListener('click', () => open_chat(c.id));
    return row;
};
function show_found() {
    if ($('chats').hidden || !chats) return;
    const wanted = $('find').value.trim().toLowerCase();
    const rows = chats_about(chats, ticket).filter(c => c.title.toLowerCase().includes(wanted) || c.tickets.some(t => t.includes(wanted)));
    // Drawn again only when it would look different: it may be under the pointer
    if (!is_new_look($('found'), JSON.stringify(rows.map(c => [c.id, c.title, c.folder, state_of(c), ago(c.at)])))) return;
    $('found').replaceChildren(...(rows.length ? rows.map(chat_row) : [make('p', { className: 'note', textContent: 'No chats.' })]));
}
function menu(open) {
    $('chats').hidden = !open;
    if (open) running.open(false);
    $('past').setAttribute('aria-expanded', String(open));
    if (!open) return;
    $('find').value = '';
    show_found();
    list();
    if (!touch.matches) $('find').focus();
}
$('past').addEventListener('click', () => menu($('chats').hidden));
$('find').addEventListener('input', show_found);
$('chats').addEventListener('keydown', event => {
    const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!by) return;
    event.preventDefault();
    const stops = [$('find'), ...$('found').querySelectorAll('button')];
    stops[Math.max(0, Math.min(stops.length - 1, stops.indexOf(document.activeElement) + by))].focus();
});
document.addEventListener('pointerdown', event => {
    if (!$('chats').hidden && !$('chats').contains(event.target) && !$('past').contains(event.target)) menu(false);
});

// One chat, as it happens

const scroll = $('scroll');
const at_end = () => scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 80;
const to_end = () => (scroll.scrollTop = scroll.scrollHeight);
let low = true;
const send_now = id => call('/api/send-now', { chat: now.id, message: id }).catch(e => problem(e.message));
const log = chat_log($('log'), {
    queued: $('queued'),
    send_now,
    answer: (id, answer) => call('/api/answer', { chat: now.id, id, ...answer }),
    sent_file,
    picture,
    open_image(file) {
        // One still opening mustn't take its place
        edits.left();
        images.open(file);
    },
    open_edit: edit => edits.open(edit, now.id),
    on_images: () => images.update(),
    on_state: () => low && to_end()
});
const pane = side_pane({
    closed: () => touch.matches || text.focus(),
    changed(open) {
        if (!open) edits.left();
        tell_console_pane(open);
    }
});
const images = image_view({ pane, picture, shown: log.images });
const edits = edit_view({ pane, call, tell: words => unlocked && problem(words) });
let working = false;
function set_working(is) {
    if (!is) log.end_reply();
    working = is;
    show_working();
}
function show_working() {
    // While a card waits, it's the owner's turn
    $('working').hidden = !working || !!log.waiting();
    show_box();
    show_latest();
}
/** How full Claude's context is, as a meter: the number shows on hover, focus or a tap (style.css). */
function show_context(percent) {
    const meter = context_meter(percent);
    $('context').hidden = !meter;
    if (!meter) return;
    $('context').dataset.level = meter.level;
    $('context').setAttribute('aria-valuenow', meter.fill);
    $('context').setAttribute('aria-valuetext', meter.words);
    $('context-fill').style.width = `${meter.fill}%`;
}
function clear() {
    log.clear();
    show_context(null);
    low = true;
    set_working(false);
}
function show_latest() {
    const waiting = log.waiting();
    $('latest').hidden = low;
    $('latest').classList.toggle('waiting', !!waiting);
    $('latest').replaceChildren(icon('down'), waiting ? 'Claude needs you' : 'Latest');
}
scroll.addEventListener('scroll', () => {
    low = at_end();
    show_latest();
});
// The box grows, a phone's keyboard opens: the end stays in sight
new ResizeObserver(() => low && to_end()).observe(scroll);
$('latest').addEventListener('click', () => {
    const waiting = log.waiting();
    if (waiting) waiting.scrollIntoView({ block: 'center' });
    else to_end();
});
function add(item) {
    if (item.kind === 'state') {
        set_working(item.working);
        list();
    } else if (item.kind === 'context') show_context(item.percent);
    else log.add(item);
}

let watching = null;
function leave() {
    watching?.abort();
    watching = null;
}
async function watch() {
    if (!now.id) return;
    const mine = (watching = new AbortController());
    try {
        const res = await fetch(`/api/watch?chat=${encodeURIComponent(now.id)}`, {
            headers: { authorization: `Bearer ${token()}` },
            signal: mine.signal
        });
        if (res.ok && watching === mine) {
            // The whole chat comes again, so a dropped line can't leave a gap
            clear();
            const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
            let rest = '';
            while (true) {
                const { done, value } = await reader.read();
                if (done || watching !== mine) break;
                const lines = (rest + value).split('\n');
                rest = lines.pop();
                const follow = low;
                const items = lines.filter(Boolean).map(line => JSON.parse(line));
                items.forEach(add);
                // The tab's mark, right away
                if (items.some(i => ['ask', 'question', 'answered'].includes(i.kind))) list();
                if (follow) to_end();
                low = at_end();
                show_working();
            }
        }
    } catch {
        // Dropped: tried again below
    }
    if (watching !== mine) return;
    setTimeout(() => {
        if (watching !== mine) return;
        watching = null;
        if (unlocked) show();
    }, 2000);
}

// Files. A tab's are `{ id, name }`, and `sending` until the mini has one

/** Pictures by their file's id: each is fetched once, as the page alone holds the unlock. */
const pictures = new Map();
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
const type_of = name => TYPES[name.split('.').pop().toLowerCase()];

async function fetch_picture({ id, name }) {
    const res = await fetch(`/api/file?id=${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${token()}` } });
    if (!res.ok) throw new Error('gone');
    return URL.createObjectURL(new Blob([await res.arrayBuffer()], { type: type_of(name) }));
}
/** A picture, or the file's name in its place when it can't be shown. */
function picture(file) {
    const img = make('img', { alt: file.name });
    if (!pictures.has(file.id)) pictures.set(file.id, fetch_picture(file));
    const failed = () => img.replaceWith(make('span', { textContent: file.name }));
    img.addEventListener('error', failed);
    pictures.get(file.id).then(
        url => (img.src = url),
        () => {
            pictures.delete(file.id);
            failed();
        }
    );
    return img;
}
function sent_file(file) {
    if (!type_of(file.name)) return make('span', { className: 'file' }, icon('file'), file.name);
    const img = picture(file);
    const e = make('button', { type: 'button', className: 'picture loading', title: file.name }, img);
    // Its real size on this screen: a Retina screenshot has two pixels for each of the page's
    img.addEventListener('load', () => {
        img.style.setProperty('--width', `${img.naturalWidth / devicePixelRatio}px`);
        img.style.setProperty('--ratio', img.naturalWidth / img.naturalHeight);
        e.classList.remove('loading');
    });
    e.addEventListener('click', () => e.classList.toggle('whole'));
    return e;
}
/** Chats there were already about a ticket that a new one's box names. */
function show_earlier() {
    const about = now.id ? [] : tickets_in(text.value);
    const rows = about.length ? chats_about(chats ?? [], ticket).filter(c => c.tickets.some(t => about.includes(t))).slice(0, 3) : [];
    if (!is_new_look($('earlier'), JSON.stringify(rows.map(c => [c.id, c.title])))) return;
    $('earlier').hidden = !rows.length;
    $('earlier').replaceChildren(
        'Earlier chats about this:',
        ...rows.map(c => make('button', { type: 'button', title: c.title, textContent: c.title, onclick: () => open_chat(c.id) }))
    );
}
/** An attached image, small: a click opens it in the pane, with the others attached. */
function attached_image(file) {
    return button(
        `Open ${file.name}`,
        {
            className: 'look',
            title: 'Open',
            onclick() {
                edits.left();
                images.open(file, () => now.files.filter(f => f.id && type_of(f.name)));
            }
        },
        picture(file)
    );
}
/** The shown tab's files and buttons. */
function show_box() {
    const { files, sending } = now;
    const look = JSON.stringify(files.map(f => [f.id, f.name, !!f.sending]));
    if (is_new_look($('attached'), look)) {
        $('attached').hidden = !files.length;
        $('attached').replaceChildren(
            ...files.map(file => {
                const seen = !file.sending && type_of(file.name) ? attached_image(file) : icon('file');
                const remove = button(`Remove ${file.name}`, { title: 'Remove' }, icon('close'));
                remove.addEventListener('click', () => {
                    drop_file(file);
                    file.let_go?.();
                });
                return make('span', { className: file.sending ? 'file sending' : 'file' }, seen, make('span', { textContent: file.name }), remove);
            })
        );
        images.update();
    }
    // One of the chat before this one can only be read
    const old = !!chat_of(now)?.old;
    $('old').hidden = !old;
    $('box').hidden = $('under').hidden = $('projects').hidden = old;
    const something = !!text.value.trim() || files.length > 0;
    text.readOnly = !!sending;
    show_projects();
    model.show(chat_of(now) ?? new_pick, now);
    show_earlier();
    $('welcome').hidden = !!now.id;
    $('send').disabled = !!sending || !something;
    $('stop').hidden = $('key-stop').hidden = $('key-now').hidden = !working;
    $('key-enter').textContent = working ? 'queue' : 'send';
    $('send').title = working ? 'Queue (Enter), or send now (Ctrl+Enter)' : 'Send (Enter)';
    // One button while Claude works, until there's something to add
    $('send').hidden = working && !something;
}
function drop_file(file) {
    for (const tab of tabs) tab.files = tab.files.filter(f => f !== file);
    save();
    show_box();
}
function attach(chosen) {
    if (!unlocked || chat_of(now)?.old) return;
    problem();
    const tab = now;
    for (const f of chosen) {
        if (tab.files.length >= MAX_FILES) {
            problem(`At most ${MAX_FILES} files a message.`);
            break;
        }
        if (f.size > MAX_FILE) {
            problem(`${f.name} is over 50 MB.`);
            continue;
        }
        const file = { name: f.name };
        const sent = call(`/api/file?name=${encodeURIComponent(f.name)}`, f)
            .then(({ id, name }) => {
                Object.assign(file, { id, name, sending: null });
                save();
                show_box();
                return true;
            })
            .catch(e => {
                // Taken out by hand, or by the lock: nobody waits for it
                if (tab.files.includes(file)) problem(`${f.name} wasn’t attached: ${e.message}`);
                drop_file(file);
                return false;
            });
        // Taking it out ends the wait for it, too
        file.sending = Promise.race([sent, new Promise(done => (file.let_go = () => done(true)))]);
        tab.files.push(file);
    }
    show_box();
}

$('attach').addEventListener('click', () => $('pick').click());
$('pick').addEventListener('change', () => {
    attach([...$('pick').files]);
    // So that the same file can be picked again
    $('pick').value = '';
    text.focus();
});
document.addEventListener('paste', event => {
    const { files, types } = event.clipboardData;
    // Cells and formatted text come with a picture of themselves: the words are what's meant
    if (!files.length || (types.includes('text/plain') && types.includes('text/html'))) return;
    event.preventDefault();
    attach([...files]);
});
const has_files = event => event.dataTransfer?.types.includes('Files');
document.addEventListener('dragover', event => {
    if (!has_files(event)) return;
    event.preventDefault();
    document.body.classList.add('dropping');
});
document.addEventListener('dragleave', event => event.relatedTarget || document.body.classList.remove('dropping'));
document.addEventListener('drop', event => {
    // Always: the browser would open the file in place of the page
    if (!has_files(event)) return;
    event.preventDefault();
    document.body.classList.remove('dropping');
    attach([...event.dataTransfer.files]);
});

// Saying something

function grow() {
    // Hidden (its frame is, or it's locked) it has no height: measured once it shows
    if (!text.clientWidth) return;
    text.style.height = 'auto';
    text.style.height = `${text.scrollHeight}px`;
}
let wide = 0;
new ResizeObserver(() => {
    // Shown again, or the lines wrap elsewhere
    if (wide !== (wide = text.clientWidth)) grow();
}).observe(text);
function typed() {
    now.text = text.value;
    save();
    grow();
    show_box();
}
text.addEventListener('input', typed);
const suggest = suggestions({
    box: text,
    list: $('suggest'),
    async ask(sign, words) {
        const ticked = ticks(now);
        const { found } = await call(`/api/find?${new URLSearchParams([['sign', sign], ['words', words], ['folder', folder_of(now) ?? ''], ...ticked.map(name => ['project', name])])}`);
        return sign === '@' ? with_projects(found, words, folders.slice(1).filter(name => !ticked.includes(name))) : found;
    },
    add: name => tick([...ticks(now), name]),
    changed: typed,
    // On a phone, Return is a new line
    send: () => !touch.matches && $('say').requestSubmit()
});
text.addEventListener('keydown', event => {
    if (suggest.key(event)) return;
    const at_once = event.ctrlKey || event.metaKey;
    // On a phone, Return is a new line
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || (touch.matches && !at_once)) return;
    event.preventDefault();
    say(at_once);
});
// A click anywhere in the box is meant for the text
$('box').addEventListener('click', event => event.target === $('box') && text.focus());

/** `at_once`: Claude reads it right away, which ends what it's doing. With nothing typed that's what is queued. */
async function say(at_once = false) {
    // Another tab may be picked while files are on their way
    const tab = now;
    const words = tab.text;
    if (tab.sending) return;
    if (!words.trim() && !tab.files.length) {
        const waits = at_once && log.next_queued();
        if (waits) send_now(waits);
        return;
    }
    problem();
    // Nor may a late answer open it over the emptied box
    suggest.hide();
    // As in the terminal: a new chat, with no projects ticked
    if (/^\/(clear|new|reset)\s*$/.test(words)) {
        Object.assign(tab, { projects: null, id: null, text: '' });
        return show_tab(tab);
    }
    // More than its ✕: the chat leaves the Running list too
    if (/^\/close\s*$/.test(words)) return close_chat(tab);
    // Typed into Claude Code it would change the session behind the menu's back
    if (/^\/(model|effort)(\s|$)/.test(words)) {
        tab.text = text.value = '';
        typed();
        return model.open();
    }
    tab.sending = true;
    show_box();
    try {
        const with_it = [...tab.files];
        // One that failed has said so: the message waits for the owner to look
        if ((await Promise.all(with_it.map(f => f.sending ?? true))).includes(false)) return;
        const files = with_it.filter(f => tab.files.includes(f));
        if (!words.trim() && !files.length) return;
        // One started in a ticket's Chats is about it, whatever became of its name in the box
        const said = ticket && !tab.id && !tickets_in(words).includes(ticket) ? with_ticket(words, (await get_subject()).text) : words;
        const sent = await call('/api/send', { chat: tab.id, text: said, files: files.map(f => f.id), projects: ticks(tab), at_once });
        const is_new = tab.id !== sent.chat;
        // What another device wrote in it meanwhile wasn't sent
        Object.assign(tab, { id: sent.chat, text: both_texts(words, '', tab.text).trimStart(), files: tab.files.filter(f => !files.includes(f)), sending: false });
        save();
        if (tab === now) {
            text.value = tab.text;
            grow();
            if (is_new) show_tab(tab);
            to_end();
        }
        list();
    } catch (e) {
        problem(e.message);
    } finally {
        tab.sending = false;
        show_box();
    }
}
$('say').addEventListener('submit', event => {
    event.preventDefault();
    say();
});
const stop = () => call('/api/stop', { chat: now.id }).catch(e => problem(e.message));
$('stop').addEventListener('click', stop);
document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.isComposing) return;
    if (!$('chats').hidden) {
        menu(false);
        $('past').focus();
    } else if (working) stop();
});

if (ticket) {
    $('running-button').hidden = true;
    $('past').title = 'Chats about this ticket';
    $('past').setAttribute('aria-label', 'Chats about this ticket');
}
tooltips();
read_address();
show();
setInterval(show, 30_000);
// The other tabs' marks
setInterval(() => unlocked && !document.hidden && list(), 5000);
