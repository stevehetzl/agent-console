import { test } from 'node:test';
import assert from 'node:assert/strict';
import { is_panel_key, panel_key } from '../lib/chat-turns.mjs';
import {
    MAX_TABS,
    MIRRORED,
    mirror_href,
    named_of_search,
    named_of_visit,
    about_of_href,
    about_tab,
    active_tab,
    add_tab,
    beside_tab,
    chat_about_href,
    chat_doc_href,
    chat_href,
    close_tab,
    fresh_tabs,
    linked_tabs,
    is_conversation_id,
    is_plain_click,
    new_tab,
    newest_first,
    open_tab,
    parse_tabs,
    save_tabs,
    set_tab_id,
    tab_title,
    tab_working,
    ticket_tabs
} from '../lib/chat-tabs.mjs';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

function keys() {
    let n = 0;
    return () => `k${++n}`;
}

test('is_conversation_id: a token, never anything with a slash, space or query', () => {
    assert.equal(is_conversation_id(A), true);
    assert.equal(is_conversation_id('abc_12-x'), true);
    assert.equal(is_conversation_id(''), false);
    assert.equal(is_conversation_id('../x'), false);
    assert.equal(is_conversation_id('a b'), false);
    assert.equal(is_conversation_id('a?b=1'), false);
    assert.equal(is_conversation_id(null), false);
    assert.equal(is_conversation_id(42), false);
    assert.equal(is_conversation_id('x'.repeat(101)), false);
});

test('parse_tabs: nothing usable is one new chat', () => {
    for (const raw of [null, undefined, '', 'not json', '{}', '{"ids":[]}', '{"ids":["../x", 3]}', '[]']) {
        const s = parse_tabs(raw, keys());
        assert.deepEqual(s, { tabs: [{ key: 'k1', id: null }], active: 'k1' }, String(raw));
    }
});

test('parse_tabs: saved ids in order, once each, the saved one shown', () => {
    const s = parse_tabs(JSON.stringify({ ids: [A, B, A, 'bad id', C], active: B }), keys());
    assert.deepEqual(
        s.tabs.map(t => t.id),
        [A, B, C]
    );
    assert.equal(active_tab(s).id, B);
});

test('parse_tabs: a shown id no longer open shows the first; at most MAX_TABS', () => {
    const ids = Array.from({ length: MAX_TABS + 3 }, (_, i) => `c${i}`);
    const s = parse_tabs(JSON.stringify({ ids, active: 'gone' }), keys());
    assert.equal(s.tabs.length, MAX_TABS);
    assert.equal(s.tabs[0].id, 'c3');
    assert.equal(active_tab(s).id, 'c3');
});

test('save_tabs round-trips through parse_tabs, leaving out new chats', () => {
    const state = {
        tabs: [
            { key: 'a', id: A },
            { key: 'n', id: null },
            { key: 'b', id: B }
        ],
        active: 'b'
    };
    assert.deepEqual(JSON.parse(save_tabs(state)), { ids: [A, B], active: B });
    const back = parse_tabs(save_tabs(state), keys());
    assert.deepEqual(
        back.tabs.map(t => t.id),
        [A, B]
    );
    assert.equal(active_tab(back).id, B);
    // A new chat shown saves no shown id
    assert.deepEqual(JSON.parse(save_tabs({ ...state, active: 'n' })), { ids: [A, B], active: null });
});

test('open_tab: an open conversation is shown, not opened twice', () => {
    const state = { tabs: [{ key: 'a', id: A }, { key: 'b', id: B }], active: 'b' };
    assert.deepEqual(open_tab(state, A, keys()), { ...state, active: 'a' });
});

test('open_tab: takes the shown new chat, unless it is answering', () => {
    const state = { tabs: [{ key: 'a', id: A }, { key: 'n', id: null }], active: 'n' };
    assert.deepEqual(open_tab(state, B, keys()), {
        tabs: [{ key: 'a', id: A }, { key: 'k1', id: B }],
        active: 'k1'
    });
    // The new chat is answering its first message: it stays, the conversation gets its own tab
    assert.deepEqual(open_tab(state, B, keys(), 'n'), {
        tabs: [{ key: 'a', id: A }, { key: 'n', id: null }, { key: 'k1', id: B }],
        active: 'k1'
    });
});

test('open_tab: never takes a new chat whose message waits for the turn', () => {
    // Tab a is answering; new chat n sent a message that waits for a's turn to end
    const state = { tabs: [{ key: 'a', id: A }, { key: 'n', id: null }], active: 'n' };
    assert.deepEqual(open_tab(state, B, keys(), ['a', 'n']), {
        tabs: [{ key: 'a', id: A }, { key: 'n', id: null }, { key: 'k1', id: B }],
        active: 'k1'
    });
    // Busy tabs elsewhere don't stop it taking an idle new chat
    assert.deepEqual(open_tab(state, B, keys(), ['a']), {
        tabs: [{ key: 'a', id: A }, { key: 'k1', id: B }],
        active: 'k1'
    });
});

test('new_tab: skips a new chat waiting to send', () => {
    const state = { tabs: [{ key: 'a', id: A }, { key: 'n', id: null }], active: 'a' };
    assert.deepEqual(new_tab(state, keys(), ['a', 'n']), {
        tabs: [...state.tabs, { key: 'k1', id: null }],
        active: 'k1'
    });
});

test('open_tab: otherwise a new tab right after the shown one', () => {
    const state = { tabs: [{ key: 'a', id: A }, { key: 'b', id: B }], active: 'a' };
    assert.deepEqual(open_tab(state, C, keys()), {
        tabs: [{ key: 'a', id: A }, { key: 'k1', id: C }, { key: 'b', id: B }],
        active: 'k1'
    });
});

test('new_tab: shows an open new chat, else adds one at the end', () => {
    const one = { tabs: [{ key: 'a', id: A }, { key: 'n', id: null }], active: 'a' };
    assert.deepEqual(new_tab(one, keys()), { ...one, active: 'n' });
    assert.deepEqual(new_tab(one, keys(), 'n'), {
        tabs: [...one.tabs, { key: 'k1', id: null }],
        active: 'k1'
    });
    const none = { tabs: [{ key: 'a', id: A }], active: 'a' };
    assert.deepEqual(new_tab(none, keys()), { tabs: [{ key: 'a', id: A }, { key: 'k1', id: null }], active: 'k1' });
});

test('add_tab: a new chat at the end, shown, even with an empty one open', () => {
    const state = { tabs: [{ key: 'n', id: null }, { key: 'a', id: A }], active: 'n' };
    const added = { tabs: [...state.tabs, { key: 'k1', id: null }], active: 'k1' };
    // The empty one is shown
    assert.deepEqual(add_tab(state, keys()), added);
    // It isn't: another tab is
    assert.deepEqual(add_tab({ ...state, active: 'a' }, keys()), added);
    // The only tab is an empty chat
    const only = { tabs: [{ key: 'n', id: null }], active: 'n' };
    assert.deepEqual(add_tab(only, keys()), { tabs: [{ key: 'n', id: null }, { key: 'k1', id: null }], active: 'k1' });
});

test('add_tab: the new chat starts with a copy of the shown chat’s projects (#411)', () => {
    const state = { tabs: [{ key: 'a', id: A }], active: 'a' };
    const shown = ['stevehetzl/dash', 'stevehetzl/invoke-db'];
    const next = add_tab(state, keys(), shown);
    assert.deepEqual(active_tab(next), { key: 'k1', id: null, working: shown });
    // The other tab is as it was
    assert.deepEqual(next.tabs[0], state.tabs[0]);
    // A copy: changing one chat's list leaves the other's
    assert.notEqual(active_tab(next).working, shown);
    // It's what the chat starts with, over a ticket's repo
    assert.deepEqual(tab_working(active_tab(next), ['stevehetzl/docket']), shown);
});

test('add_tab: with none ticked, none, or the page’s own (a ticket’s repo)', () => {
    const state = { tabs: [{ key: 'a', id: A }], active: 'a' };
    for (const shown of [[], undefined]) {
        const tab = active_tab(add_tab(state, keys(), shown));
        assert.equal('working' in tab, false);
        assert.equal(tab_working(tab, undefined), undefined);
        assert.deepEqual(tab_working(tab, ['stevehetzl/docket']), ['stevehetzl/docket']);
    }
});

test('new_tab: copies the projects only to a tab it adds (#411)', () => {
    const working = ['stevehetzl/dash'];
    const full = { tabs: [{ key: 'a', id: A }], active: 'a' };
    assert.deepEqual(active_tab(new_tab(full, keys(), null, working)).working, working);
    // An empty chat already open is shown as it was
    const empty = { tabs: [{ key: 'n', id: null, working: ['o/r'] }, { key: 'a', id: A }], active: 'a' };
    assert.deepEqual(new_tab(empty, keys(), null, working), { ...empty, active: 'n' });
    const bare = { tabs: [{ key: 'n', id: null }, { key: 'a', id: A }], active: 'a' };
    assert.deepEqual(new_tab(bare, keys(), null, working), { ...bare, active: 'n' });
    // One answering isn't reused: the added one copies
    assert.deepEqual(active_tab(new_tab(bare, keys(), 'n', working)).working, working);
});

test('“Chat about this” chooses its own projects, not those of a chat + opened (#411)', () => {
    const make_key = keys();
    const added = add_tab(fresh_tabs(make_key), make_key, ['stevehetzl/invoke-db']);
    const only = { tabs: [active_tab(added)], active: added.active };
    assert.deepEqual(active_tab(about_tab(only, { ticket: 'stevehetzl/dash#3' }, make_key)).working, ['stevehetzl/dash']);
    assert.equal(active_tab(about_tab(only, { doc: 'projects/x/PLAN.md' }, make_key)).working, undefined);
});

test('close_tab: the next tab shows, else the one before; the last leaves a new chat', () => {
    const state = {
        tabs: [
            { key: 'a', id: A },
            { key: 'b', id: B },
            { key: 'c', id: C }
        ],
        active: 'b'
    };
    assert.equal(close_tab(state, 'b', keys()).active, 'c');
    assert.equal(close_tab({ ...state, active: 'c' }, 'c', keys()).active, 'b');
    // Closing another tab keeps the shown one
    assert.deepEqual(close_tab(state, 'a', keys()), { tabs: state.tabs.slice(1), active: 'b' });
    assert.deepEqual(close_tab({ tabs: [{ key: 'a', id: A }], active: 'a' }, 'a', keys()), fresh_tabs(keys()));
    // An unknown tab changes nothing
    assert.equal(close_tab(state, 'zz', keys()), state);
});

test('set_tab_id: a new chat gets its id; a second tab of the same conversation closes', () => {
    const state = { tabs: [{ key: 'a', id: A }, { key: 'n', id: null }], active: 'n' };
    assert.deepEqual(set_tab_id(state, 'n', B), { tabs: [{ key: 'a', id: A }, { key: 'n', id: B }], active: 'n' });
    assert.deepEqual(set_tab_id(state, 'n', A), { tabs: [{ key: 'n', id: A }], active: 'n' });
    // The other tab was shown: this one shows instead
    assert.deepEqual(set_tab_id({ ...state, active: 'a' }, 'n', A), { tabs: [{ key: 'n', id: A }], active: 'n' });
    // Lost by the bridge: back to a new chat, nothing else closes
    const two = { tabs: [{ key: 'a', id: null }, { key: 'b', id: B }], active: 'b' };
    assert.deepEqual(set_tab_id(two, 'b', null), { tabs: [{ key: 'a', id: null }, { key: 'b', id: null }], active: 'b' });
    // Unchanged or unknown: the same state
    assert.equal(set_tab_id(state, 'a', A), state);
    assert.equal(set_tab_id(state, 'zz', C), state);
});

test('/clear: the tab stays in place as an unused one, and a reload never brings the old chat back', () => {
    const list = [{ id: B, title: 'Fix the boards' }];
    const state = { tabs: [{ key: 'a', id: A }, { key: 'b', id: B }, { key: 'c', id: C }], active: 'b' };
    const cleared = set_tab_id(state, 'b', null);
    assert.deepEqual(cleared, { tabs: [{ key: 'a', id: A }, { key: 'b', id: null }, { key: 'c', id: C }], active: 'b' });
    assert.equal(tab_title(active_tab(cleared), list, { [B]: 'Fix the boards' }), 'New chat');
    const reloaded = parse_tabs(save_tabs(cleared), keys());
    assert.deepEqual(
        reloaded.tabs.map(t => t.id),
        [A, C]
    );
    // The only tab: a reload is one new chat
    const only = set_tab_id({ tabs: [{ key: 'a', id: A }], active: 'a' }, 'a', null);
    assert.equal(active_tab(parse_tabs(save_tabs(only), keys())).id, null);
    // The old conversation, picked from the menu, takes the emptied tab
    assert.deepEqual(
        open_tab(cleared, B, keys()).tabs.map(t => t.id),
        [A, B, C]
    );
    // And the next message's conversation is the tab's from then on
    assert.equal(active_tab(set_tab_id(cleared, 'b', 'd')).id, 'd');
});

test('/clear: a tab started by "Chat about this" is a new chat like any other afterwards', () => {
    const make_key = keys();
    const named = { ticket: 'stevehetzl/dash#3' };
    const first = about_tab(fresh_tabs(make_key), named, make_key);
    const cleared = set_tab_id(set_tab_id(first, first.active, A), first.active, null);
    assert.equal('draft' in active_tab(cleared), false);
    // Holding new text, it isn't taken for the ticket's chat: the ticket gets its own
    const next = about_tab(cleared, named, make_key, [first.active]);
    assert.equal(next.tabs.length, 2);
    assert.equal(active_tab(next).draft, 'stevehetzl/dash#3');
});

test('beside_tab: /clear while a chat answers leaves it and opens a new one after it', () => {
    const state = { tabs: [{ key: 'a', id: A }, { key: 'b', id: B }], active: 'a' };
    const next = beside_tab(state, 'a', ['stevehetzl/dash'], keys());
    assert.deepEqual(next, {
        tabs: [
            { key: 'a', id: A },
            { key: 'k1', id: null, working: ['stevehetzl/dash'], focus: true },
            { key: 'b', id: B }
        ],
        active: 'k1'
    });
    // Its projects are the answering chat's, none included, not a ticket page's own
    assert.deepEqual(tab_working(active_tab(next), ['stevehetzl/invoke-db']), ['stevehetzl/dash']);
    const none = beside_tab(state, 'a', [], keys());
    assert.deepEqual(tab_working(active_tab(none), ['stevehetzl/invoke-db']), []);
});

test('tab_title: the list’s title, New chat, or Conversation until listed', () => {
    const list = [{ id: A, title: 'Fix the boards' }];
    assert.equal(tab_title({ key: 'a', id: A }, list), 'Fix the boards');
    assert.equal(tab_title({ key: 'n', id: null }, list), 'New chat');
    assert.equal(tab_title({ key: 'b', id: B }, list), 'Conversation');
    assert.equal(tab_title({ key: 'b', id: B }, null), 'Conversation');
});

test('chat_href: the conversation in the query, escaped; none is /chat', () => {
    assert.equal(chat_href(A), `/chat?c=${A}`);
    assert.equal(chat_href(null), '/chat?new=1');
    assert.equal(chat_href(undefined), '/chat?new=1');
    assert.equal(chat_href('a b'), '/chat?new=1');
});

test('newest_first: by updated_at, unreadable last, the input untouched', () => {
    const list = [
        { id: 'old', updated_at: '2026-12-01T00:00:00Z' },
        { id: 'bad', updated_at: 'x' },
        { id: 'new', updated_at: '2026-12-20T00:00:00Z' }
    ];
    assert.deepEqual(
        newest_first(list).map(c => c.id),
        ['new', 'old', 'bad']
    );
    assert.equal(list[0].id, 'old');
});

test('ticket_tabs: the ticket’s newest chat, else a new one', () => {
    const chats = [
        { id: A, updated_at: '2026-12-01T00:00:00Z' },
        { id: B, updated_at: '2026-12-20T00:00:00Z' },
        { id: C, updated_at: '2026-12-10T00:00:00Z' }
    ];
    assert.deepEqual(ticket_tabs(chats, keys()), { tabs: [{ key: 'k1', id: B }], active: 'k1' });
    assert.deepEqual(ticket_tabs([chats[0]], keys()), { tabs: [{ key: 'k1', id: A }], active: 'k1' });
    assert.deepEqual(ticket_tabs([], keys()), fresh_tabs(keys()));
});

test('ticket tabs: a past chat already open shows its tab; an untouched new one gives way', () => {
    const make_key = keys();
    const chats = [{ id: A, updated_at: '2026-12-01T00:00:00Z' }];
    const added = add_tab(ticket_tabs(chats, make_key), make_key);
    const shown = open_tab(added, A, make_key);
    assert.deepEqual(shown, { tabs: added.tabs, active: added.tabs[0].key });
    assert.deepEqual(open_tab(ticket_tabs([], make_key), B, make_key).tabs.map(t => t.id), [B]);
});

test('tab_working: a new chat starts with the page’s projects, a conversation with its own', () => {
    const repo = ['stevehetzl/dash'];
    assert.deepEqual(tab_working({ key: 'n', id: null }, repo), repo);
    assert.equal(tab_working({ key: 'a', id: A }, repo), undefined);
    assert.equal(tab_working({ key: 'n', id: null }, undefined), undefined);
    // "Chat about this" chose its own
    assert.deepEqual(tab_working({ key: 'n', id: null, working: ['o/r'] }, repo), ['o/r']);
});

test('linked_tabs: on a first load, the URL’s conversation opens on top of the saved tabs', () => {
    const raw = JSON.stringify({ ids: [A, B], active: A });
    const load = (saved, c) => {
        const make_key = keys();
        return linked_tabs(parse_tabs(saved, make_key), { c }, make_key);
    };
    assert.equal(active_tab(load(raw, B)).id, B);
    const s = load(raw, C);
    assert.deepEqual(
        s.tabs.map(t => t.id),
        [A, C, B]
    );
    assert.equal(active_tab(s).id, C);
    // Nothing saved: the URL's conversation takes the new chat
    assert.deepEqual(load(null, A).tabs.map(t => t.id), [A]);
    // A bad id is ignored
    assert.equal(active_tab(load(raw, '../x')).id, A);
});

// The page shown again (#295): the tabs it has, so each chat (named by its key) stays
const kept = { tabs: [{ key: 'a', id: A }, { key: 'n', id: null }], active: 'n' };

test('linked_tabs: nothing named keeps every tab and key, new chats too', () => {
    assert.equal(linked_tabs(kept, {}, keys()), kept);
    assert.equal(linked_tabs(kept, { c: null, ticket: null, doc: null, repo: null }, keys(), ['n']), kept);
});

test('linked_tabs: an open conversation is shown, its tab as it was', () => {
    assert.deepEqual(linked_tabs(kept, { c: A }, keys(), ['n']), { tabs: kept.tabs, active: 'a' });
});

test('linked_tabs: a conversation never takes a new chat with something in it', () => {
    assert.deepEqual(linked_tabs(kept, { c: B }, keys(), ['n']).tabs, [...kept.tabs, { key: 'k1', id: B }]);
    // An untouched one gives way
    assert.deepEqual(linked_tabs(kept, { c: B }, keys()).tabs, [kept.tabs[0], { key: 'k1', id: B }]);
});

test('linked_tabs: a ticket or document never takes a new chat with something in it', () => {
    for (const named of [{ ticket: 'stevehetzl/dash#3' }, { doc: 'README.md' }]) {
        const next = linked_tabs(kept, named, keys(), ['n']);
        assert.deepEqual(next.tabs.slice(0, 2), kept.tabs);
        assert.equal(next.tabs.length, 3);
        assert.equal(active_tab(next).id, null);
        assert.ok(active_tab(next).draft);
    }
});

test('linked_tabs: an untouched new chat starts again with a link’s draft, under a new key', () => {
    for (const named of [{ ticket: 'stevehetzl/dash#3' }, { doc: 'README.md' }]) {
        const next = linked_tabs(kept, named, keys());
        assert.equal(next.tabs.length, 2);
        // A chat reads its draft only as it starts, so the key must change
        assert.notEqual(next.active, 'n');
        assert.ok(active_tab(next).draft);
        assert.deepEqual(next.tabs[0], kept.tabs[0]);
    }
});

test('about_of_href: what a “Chat about this” link names', () => {
    assert.deepEqual(about_of_href(chat_about_href('stevehetzl/dash', 3)), {
        ticket: 'stevehetzl/dash#3',
        doc: null,
        repo: null
    });
    assert.deepEqual(about_of_href(chat_doc_href('notes/a b&c.md')), {
        ticket: null,
        doc: 'notes/a b&c.md',
        repo: null
    });
    assert.deepEqual(about_of_href(chat_doc_href('AGENTS.md', 'stevehetzl/dash')), {
        ticket: null,
        doc: 'AGENTS.md',
        repo: 'dash'
    });
});

test('is_plain_click: the main button alone; anything else is the browser’s', () => {
    const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
    assert.equal(is_plain_click(click), true);
    const others = [
        { button: 1 },
        { button: 2 },
        { metaKey: true },
        { ctrlKey: true },
        { shiftKey: true },
        { altKey: true }
    ];
    for (const other of others) {
        assert.equal(is_plain_click({ ...click, ...other }), false, JSON.stringify(other));
    }
});

const TICKET = { ticket: 'stevehetzl/dash#3' };
const DOC = { doc: 'README.md' };

test('about_tab: an untouched new chat gives way to one with the reference, under a new key', () => {
    const next = about_tab(fresh_tabs(() => 'n'), TICKET, keys());
    assert.equal(next.tabs.length, 1);
    assert.notEqual(next.active, 'n');
    assert.deepEqual(active_tab(next), {
        key: next.active,
        id: null,
        draft: 'stevehetzl/dash#3',
        working: ['stevehetzl/dash']
    });
    // A document's chat has no project chosen
    const doc = active_tab(about_tab(fresh_tabs(() => 'n'), DOC, keys()));
    assert.equal(doc.draft, 'workspace/README.md');
    assert.equal(doc.working, undefined);
});

test('about_tab: a tab answering, waiting or holding something is never taken', () => {
    for (const named of [TICKET, DOC]) {
        const next = about_tab(kept, named, keys(), ['a', 'n']);
        assert.deepEqual(next.tabs.slice(0, 2), kept.tabs);
        assert.equal(next.tabs.length, 3);
        assert.equal(next.active, next.tabs[2].key);
    }
});

test('about_tab: asked again, the chat already started for it is shown and focused', () => {
    for (const named of [TICKET, DOC]) {
        const make_key = keys();
        const first = about_tab(fresh_tabs(make_key), named, make_key);
        const held = [first.active];
        const away = add_tab(first, make_key);
        const again = about_tab(away, named, make_key, held);
        assert.equal(again.tabs.length, 2);
        assert.equal(again.active, first.active);
        assert.deepEqual(active_tab(again), { ...active_tab(first), refocus: 1 });
        assert.equal(active_tab(about_tab(again, named, make_key, held)).refocus, 2);
    }
});

test('about_tab: another ticket, or one with a conversation by now, gets its own chat', () => {
    const make_key = keys();
    const first = about_tab(fresh_tabs(make_key), TICKET, make_key);
    const held = [first.active];
    const other = about_tab(first, { ticket: 'stevehetzl/dash#4' }, make_key, held);
    assert.equal(other.tabs.length, 2);
    assert.equal(active_tab(other).draft, 'stevehetzl/dash#4');
    const sent = set_tab_id(first, first.active, A);
    const next = about_tab(sent, TICKET, make_key, held);
    assert.equal(next.tabs.length, 2);
    assert.equal(active_tab(next).id, null);
    assert.equal(active_tab(next).draft, 'stevehetzl/dash#3');
});

test('about_tab: one emptied since gives way and starts with the reference again', () => {
    const make_key = keys();
    const first = about_tab(fresh_tabs(make_key), TICKET, make_key);
    const again = about_tab(first, TICKET, make_key);
    assert.equal(again.tabs.length, 1);
    assert.notEqual(again.active, first.active);
    assert.equal(active_tab(again).draft, 'stevehetzl/dash#3');
});

test('about_tab: nothing usable named changes nothing', () => {
    for (const named of [{}, { ticket: '#3' }, { doc: '../x.md' }, { doc: 'a.md', repo: '..' }]) {
        assert.equal(about_tab(kept, named, keys()), kept, JSON.stringify(named));
    }
});

test('named_of_search: what the Chat page’s address names', () => {
    assert.deepEqual(named_of_search(''), { c: null, ticket: null, doc: null, repo: null });
    assert.deepEqual(named_of_search(`?c=${A}`), { c: A, ticket: null, doc: null, repo: null });
    assert.equal(named_of_search('?ticket=stevehetzl%2Fdash%233').ticket, 'stevehetzl/dash#3');
    const doc = named_of_search('?repo=dash&doc=docs%2Fa.md');
    assert.deepEqual([doc.doc, doc.repo], ['docs/a.md', 'dash']);
});

test('named_of_visit: an address the page wrote itself is used once, so Back changes nothing', () => {
    const written = { [MIRRORED]: true };
    // A first load (a reload, a bookmark) goes by the address
    assert.equal(named_of_visit(`?c=${A}`, written, false).c, A);
    // A link there, as "Open in Chat" is, names it
    assert.equal(named_of_visit(`?c=${A}`, { __NA: true }, true).c, A);
    assert.equal(named_of_visit(`?c=${A}`, null, true).c, A);
    // Coming back to it doesn't: a tab closed or switched in the panel since stays so
    const named = named_of_visit(`?c=${A}`, written, true);
    assert.deepEqual(named, { c: null, ticket: null, doc: null, repo: null });
    const closed = { tabs: [{ key: 'b', id: B }], active: 'b' };
    assert.equal(linked_tabs(closed, named, keys()), closed);
});

test('mirror_href: the shown conversation’s address, written on /chat alone', () => {
    const at = (pathname, search = '') => ({ pathname, search });
    const written = { [MIRRORED]: true };
    assert.equal(mirror_href(at('/chat'), A, written), `/chat?c=${A}`);
    assert.equal(mirror_href(at('/chat', `?c=${A}`), B, written), `/chat?c=${B}`);
    assert.equal(mirror_href(at('/chat', '?ticket=x'), null, null), '/chat?new=1');
    assert.equal(mirror_href(at('/chat', `?c=${A}`), A, written), null);
    // The same address not yet marked is written again, so it's marked
    assert.equal(mirror_href(at('/chat', `?c=${A}`), A, { __NA: true }), `/chat?c=${A}`);
    for (const path of ['/boards', '/boards/dash/3', '/library', '/chatter', '/']) {
        assert.equal(mirror_href(at(path), A, null), null, path);
    }
});

test('saved tabs: the panel and the page start from the same ones, keyed as the panel’s', () => {
    const make_key = keys();
    const panel = () => panel_key(make_key());
    const state = parse_tabs(JSON.stringify({ ids: [A, B], active: B }), panel);
    assert.ok(state.tabs.every(t => is_panel_key(t.key)));
    assert.equal(active_tab(state).id, B);
    assert.equal(linked_tabs(state, named_of_search(''), panel), state);
    assert.equal(linked_tabs(state, named_of_search('?new=1'), panel), state);
});
