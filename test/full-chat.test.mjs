import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chat_about_href, chat_doc_href, chat_href } from '../lib/chat-tabs.mjs';
import { about_hash, about_store, full_src, full_url, is_there, names_old_chat, read_counts } from '../lib/full-chat.mjs';

test('the address: https with no path, or no Full chat', () => {
    assert.equal(full_url(' https://mini.example.ts.net:8444/ '), 'https://mini.example.ts.net:8444');
    for (const bad of [undefined, '', 'http://mini', 'https://mini/x', 'https://a@b', 'javascript:alert(1)', 'https://mini?x']) {
        assert.equal(full_url(bad), null, String(bad));
    }
    assert.equal(full_src('https://mini:8444', 'dark'), 'https://mini:8444/?theme=dark');
    assert.equal(full_src('https://mini:8444', 'system'), 'https://mini:8444/');
});

test('what the frame says: two numbers, and nothing else', () => {
    assert.deepEqual(read_counts({ full_chat: { running: 2, waiting: 1, title: 'x' } }), { running: 2, waiting: 1 });
    for (const bad of [null, 'x', {}, { full_chat: null }, { full_chat: { running: '2', waiting: 0 } }, { full_chat: { running: -1, waiting: 0 } }, { full_chat: { running: 1 } }]) {
        assert.equal(read_counts(bad), null);
    }
});

test('links to the read-only chat’s conversations and new chat still reach it', () => {
    assert.equal(names_old_chat({}), false);
    assert.equal(names_old_chat({ other: 'x' }), false);
    for (const key of ['c', 'new']) assert.equal(names_old_chat({ [key]: 'x' }), true);
    // Its new chat has an address of its own: a bare /chat is Full chat
    assert.equal(names_old_chat(Object.fromEntries(new URL(chat_href(null), 'https://c').searchParams)), true);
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

test('where the frame is told it: a button’s wherever it is, an address’s on the Chat page, a ticket’s in its Chats', () => {
    const places = ['page', 'ticket', 'panel'];
    const where = at => places.filter(place => is_there({ hash: 'ticket=x', at }, place));
    assert.deepEqual(where('here'), places);
    assert.deepEqual(where('page'), ['page']);
    assert.deepEqual(where('ticket'), ['ticket']);
});
