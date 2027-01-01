import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chat_about_href, chat_doc_href } from '../lib/chat-links.mjs';
import { about_hash, about_store, full_src, full_url, is_there, read_counts, read_pane, read_running } from '../lib/full-chat.mjs';

test('the address: https with no path, or no Full chat', () => {
    assert.equal(full_url(' https://mini.example.ts.net:8444/ '), 'https://mini.example.ts.net:8444');
    for (const bad of [undefined, '', 'http://mini', 'https://mini/x', 'https://a@b', 'javascript:alert(1)', 'https://mini?x']) {
        assert.equal(full_url(bad), null, String(bad));
    }
    assert.equal(full_src('https://mini:8444', 'dark'), 'https://mini:8444/?theme=dark');
    assert.equal(full_src('https://mini:8444', 'system'), 'https://mini:8444/');
    assert.equal(full_src('https://mini:8444', 'dark', undefined, 'running'), 'https://mini:8444/running?theme=dark');
    assert.equal(full_src('https://mini:8444', 'system', undefined, 'running'), 'https://mini:8444/running');
    assert.equal(full_src('https://mini:8444', 'dark', undefined, 'settings'), 'https://mini:8444/settings?theme=dark');
    assert.equal(full_src('https://mini:8444', 'system', undefined, 'settings'), 'https://mini:8444/settings');
    assert.equal(full_src('https://mini:8444', 'dark', 'o/r#12'), 'https://mini:8444/?theme=dark&ticket=o%2Fr%2312');
    assert.equal(full_src('https://mini:8444', 'system', 'o/r#12'), 'https://mini:8444/?ticket=o%2Fr%2312');
    assert.equal(full_src('https://mini:8444', 'dark', undefined, '', 'comfortable'), 'https://mini:8444/?theme=dark');
    assert.equal(full_src('https://mini:8444', 'dark', undefined, '', 'compact'), 'https://mini:8444/?theme=dark&size=compact');
    assert.equal(full_src('https://mini:8444', 'system', 'o/r#12', '', 'compact'), 'https://mini:8444/?size=compact&ticket=o%2Fr%2312');
});

test('what the frame says: two numbers, and nothing else', () => {
    assert.deepEqual(read_counts({ full_chat: { running: 2, waiting: 1, title: 'x' } }), { running: 2, waiting: 1 });
    for (const bad of [null, 'x', {}, { full_chat: null }, { full_chat: { running: '2', waiting: 0 } }, { full_chat: { running: -1, waiting: 0 } }, { full_chat: { running: 1 } }]) {
        assert.equal(read_counts(bad), null);
    }
});

test('what the list of what runs says: its height, open or close, and nothing else', () => {
    for (const good of [120, 'open', 'close', 'left']) assert.equal(read_running({ full_running: good }), good);
    for (const bad of [null, 'open', {}, { full_running: 'a chat' }, { full_running: 0 }, { full_running: 1.5 }, { full_running: 1e9 }, { full_running: { open: 'x' } }]) assert.equal(read_running(bad), null);
});

test('“Chat about this”: what the frame is told, once', () => {
    const told = href => about_hash(Object.fromEntries(new URL(href, 'https://c').searchParams));
    assert.equal(told(chat_about_href('o/r', 12)), 'ticket=o%2Fr%2312');
    assert.equal(told(chat_doc_href('plans/a b.md')), 'doc=plans%2Fa+b.md');
    assert.equal(told(chat_doc_href('AGENTS.md', 'o/r')), 'doc=AGENTS.md&repo=r');
    assert.equal(told('/chat'), null);
    assert.equal(about_hash({ repo: 'r' }), null);
    // Given twice in the address
    assert.equal(about_hash({ ticket: ['a', 'b'] }), null);

    const store = about_store();
    let calls = 0;
    const stop = store.subscribe(() => calls++);
    const told_it = { hash: 'ticket=x', at: 'here' };
    store.put(told_it);
    assert.equal(store.read(), told_it);
    store.put(null);
    stop();
    store.put({ hash: 'doc=y', at: 'page' });
    assert.equal(calls, 2);
});

test('where the frame is told it: a button’s wherever it is, an address’s on the Chat page', () => {
    const places = ['page', 'panel'];
    const where = at => places.filter(place => is_there({ hash: 'ticket=x', at }, place));
    assert.deepEqual(where('here'), places);
    assert.deepEqual(where('page'), ['page']);
});

test('the frame says whether its pane is open, and nothing of what it shows', () => {
    assert.equal(read_pane({ full_pane: true, file: 'x' }), true);
    assert.equal(read_pane({ full_pane: false }), false);
    for (const odd of [null, 'x', {}, { full_pane: 'open' }, { full_pane: 1 }, { full_chat: { running: 1, waiting: 0 } }]) assert.equal(read_pane(odd), null);
});
