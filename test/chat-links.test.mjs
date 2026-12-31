import { test } from 'node:test';
import assert from 'node:assert/strict';
import { about_of_href, chat_about_href, chat_doc_href, is_plain_click } from '../lib/chat-links.mjs';

test('the links’ addresses: a ticket, a workspace document, another repo’s', () => {
    assert.equal(chat_about_href('stevehetzl/invoke-db', 412), '/chat?ticket=stevehetzl%2Finvoke-db%23412');
    assert.equal(chat_doc_href('AGENTS.md'), '/chat?doc=AGENTS.md');
    assert.equal(chat_doc_href('AGENTS.md', 'made-up/apple'), '/chat?repo=apple&doc=AGENTS.md');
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
