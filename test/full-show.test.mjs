import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { file_store } from '../full/files.mjs';
import { SHOW as PAGE_SHOW, step, summary } from '../full/page/steps.js';
import { read_message } from '../full/runner/messages.mjs';
import { create_runner } from '../full/runner/runner.mjs';
import { MAX_IMAGE, MAX_SHOWN, SHOW, image_type, read_shown, show_images } from '../full/runner/show.mjs';

const PNG = Buffer.from('\x89PNG\r\n\x1a\nrest', 'latin1');
function folder() {
    const at = mkdtempSync(path.join(tmpdir(), 'full-show-'));
    const put = (name, bytes) => (writeFileSync(path.join(at, name), bytes), path.join(at, name));
    return { put, store: file_store(path.join(at, 'data')) };
}

test('an image is known by its bytes, not its name', () => {
    assert.equal(image_type(PNG), 'png');
    assert.equal(image_type(Buffer.from('\xff\xd8\xff\xe0', 'latin1')), 'jpg');
    assert.equal(image_type(Buffer.from('GIF89a')), 'gif');
    assert.equal(image_type(Buffer.from('RIFF1234WEBPVP8 ')), 'webp');
    for (const none of ['', '<svg xmlns="x"/>', 'KEY=secret', 'RIFF1234WAVE']) assert.equal(image_type(Buffer.from(none)), null);
});

test('what is shown is a copy, and reads back', () => {
    const { put, store } = folder();
    const where = put('my design.PNG', PNG);
    const shown = read_shown(show_images([{ path: where, caption: ' One\n' }, { path: where, caption: 'Two' }], store.save));
    rmSync(where);
    assert.deepEqual(shown.map(s => [s.name, s.caption]), [['my-design.png', 'One'], ['my-design.png', 'Two']]);
    assert.notEqual(shown[0].id, shown[1].id);
    assert.deepEqual(readFileSync(store.find(shown[0].id)), PNG);
});

test('anything but an image is refused, and then none is kept', () => {
    const { put, store } = folder();
    const good = put('a.png', PNG);
    let kept = 0;
    const save = (...args) => (kept++, store.save(...args));
    const tried = (...paths) => () => show_images(paths.map(p => ({ path: p, caption: '' })), save);
    assert.throws(tried(good, put('secret.png', 'KEY=secret')), /isn’t a PNG/);
    assert.throws(tried(good, '/no/such.png'), /no such file/);
    assert.throws(tried(good, path.dirname(good)), /no such file/);
    assert.throws(tried('a.png'), /whole path/);
    assert.throws(tried(put('big.png', Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE)]))), /over 20 MB/);
    assert.throws(tried(), /from 1 to/);
    assert.throws(tried(...Array(MAX_SHOWN + 1).fill(good)), /from 1 to/);
    assert.equal(kept, 0);
});

test('the page is told of the images, live and when a chat is read back', () => {
    const images = Array.from({ length: MAX_SHOWN }, (_, i) => ({ id: `id-${i}`, name: 'a.png', caption: 'x'.repeat(200) }));
    const result = (text, more) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't', content: [{ type: 'text', text }], ...more }] } });
    const said = `Shown to the owner:\n${JSON.stringify(images)}`;
    for (const past of [false, true]) {
        const items = read_message(result(said), { past });
        assert.deepEqual(items.map(i => i.kind), ['tool_done', 'shown']);
        assert.deepEqual(items[1], { kind: 'shown', id: 't', images });
    }
    assert.deepEqual(read_message(result(said, { is_error: true })).map(i => i.kind), ['tool_done']);
    for (const odd of ['Shown to the owner:\nnot json', 'Shown to the owner:\n{}', 'Shown to the owner:\n[null]', 'ls']) assert.deepEqual(read_message(result(odd)).map(i => i.kind), ['tool_done']);
});

test('its step says what was shown', () => {
    assert.equal(PAGE_SHOW, SHOW);
    const call = input => read_message({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name: SHOW, input }] } })[0].about;
    assert.equal(call({ images: [{ path: '/a', caption: 'One' }, { path: '/b', caption: 'Two' }] }), 'One, Two');
    assert.equal(call({ images: 'odd' }), '');
    assert.deepEqual(step(SHOW, 'One, Two'), { verb: 'Showed', what: 'One, Two' });
    assert.equal(summary(['Read', SHOW, SHOW]), 'Read 1 file, showed images');
});

test('each session gets servers of its own', async () => {
    const given = [];
    const query = ({ options }) => {
        given.push(options.mcpServers);
        return { close() {}, async *[Symbol.asyncIterator]() {} };
    };
    const runner = create_runner({ query, history: async () => [], load: () => [], save() {}, folders: () => new Map([['usual', '/x']]), servers: () => ({ console: {} }) });
    await runner.send(null, 'one');
    await runner.send(null, 'two');
    assert.equal(given.length, 2);
    assert.notEqual(given[0].console, given[1].console);
});
