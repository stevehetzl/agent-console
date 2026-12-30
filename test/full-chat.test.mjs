import assert from 'node:assert/strict';
import { test } from 'node:test';
import { full_src, full_url, names_old_chat } from '../lib/full-chat.mjs';

test('the address: https with no path, or no Full chat', () => {
    assert.equal(full_url(' https://mini.example.ts.net:8444/ '), 'https://mini.example.ts.net:8444');
    for (const bad of [undefined, '', 'http://mini', 'https://mini/x', 'https://a@b', 'javascript:alert(1)', 'https://mini?x']) {
        assert.equal(full_url(bad), null, String(bad));
    }
    assert.equal(full_src('https://mini:8444', 'dark'), 'https://mini:8444/?theme=dark');
});

test('links to the read-only chat’s conversations, tickets and documents still reach it', () => {
    assert.equal(names_old_chat({}), false);
    assert.equal(names_old_chat({ other: 'x' }), false);
    for (const key of ['c', 'ticket', 'doc']) assert.equal(names_old_chat({ [key]: 'x' }), true);
});
