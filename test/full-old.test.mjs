import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { runner_server } from '../full/runner/http.mjs';
import { old_chats } from '../full/runner/old.mjs';

const ID = '1ce4f66a-15f0-4030-a008-d91fdd526dba';
const BLOCK = '```issue-drafts\n[{"body":"with ```js in it"}]\n```';
const CHAT = {
    id: ID,
    title: 'Fix the login',
    created_at: '2026-12-01T10:00:00.000Z',
    updated_at: '2026-12-02T10:00:00.000Z',
    created_tickets: ['Me/app#9'],
    turns: [
        { role: 'you', text: 'Look at Me/app#7', images: 2, files: ['a.pdf'] },
        { role: 'claude', text: `Here it is.\n\n${BLOCK}`, tools: ['Read /repos/app/a.mjs', 'Grep: x y'], drafts: [{ repo: 'Me/app', title: 'Login', body: 'Do it' }, { repo: null, title: 'Other', body: 'Later' }], error: null },
        { role: 'you', text: 'And?' },
        { role: 'claude', text: 'See Me/app#8', tools: [], drafts: [], error: 'Stopped.' },
        { role: 'claude', text: '', error: 'claude exited with 1' }
    ]
};
function folder_with(files) {
    const folder = mkdtempSync(path.join(tmpdir(), 'full-old-'));
    for (const [name, value] of Object.entries(files)) writeFileSync(path.join(folder, name), typeof value === 'string' ? value : JSON.stringify(value));
    return folder;
}

test('an old chat is listed with its tickets, and reads back whole', () => {
    const folder = folder_with({ [`${ID}.json`]: CHAT, 'half.json': '{"id":', 'odd.json': [], 'none.json': 'null', 'turns.json': { ...CHAT, id: 'b', turns: [null, { role: 'you', text: 5 }, { role: 'claude', text: null, tools: [null], drafts: [null], error: 7 }], created_tickets: [1] }, 'x.json.tmp': CHAT });
    const old = old_chats(folder);
    // A damaged one never takes the others with it
    const [chat, ...more] = old.list();
    assert.deepEqual(more.map(c => [c.id, c.tickets]), [['b', []]]);
    assert.deepEqual(old.items('b'), [{ kind: 'you', text: '5' }, { kind: 'note', failed: true, text: '7' }]);
    assert.deepEqual(chat, { id: ID, title: 'Fix the login', at: Date.parse(CHAT.updated_at), folder: null, tickets: ['me/app#7', 'me/app#9'], projects: [], working: false, waiting: false, old: true });
    assert.deepEqual(old.items(ID), [
        { kind: 'you', text: 'Look at Me/app#7' },
        { kind: 'note', text: 'Sent with it, not kept: a.pdf, 2 pictures' },
        { kind: 'tool', id: '1-0', name: 'Read', about: '/repos/app/a.mjs' },
        { kind: 'tool', id: '1-1', name: 'Grep', about: 'x y' },
        { kind: 'text', text: 'Here it is.' },
        { kind: 'text', text: '**Draft for Me/app: Login**\n\nDo it' },
        { kind: 'text', text: '**Draft: Other**\n\nLater' },
        { kind: 'you', text: 'And?' },
        { kind: 'text', text: 'See Me/app#8' },
        { kind: 'note', failed: false, text: 'Stopped.' },
        { kind: 'note', failed: true, text: 'claude exited with 1' }
    ]);
    for (const none of ['', '../x', 'nope', null]) assert.equal(old.items(none), null);
    // Nothing was written, and one that goes on is read again
    assert.equal(readdirSync(folder).length, 6);
    const file = path.join(folder, `${ID}.json`);
    assert.equal(readFileSync(file, 'utf8'), JSON.stringify(CHAT));
    writeFileSync(file, JSON.stringify({ ...CHAT, title: 'Later' }));
    utimesSync(file, new Date(), new Date(Date.now() + 5000));
    assert.equal(old.list()[0].title, 'Later');
    assert.deepEqual(old_chats(path.join(folder, 'gone')).list(), []);
});

test('the runner lists them among its own by time, and shows one without starting Claude', async t => {
    const socket = path.join(mkdtempSync(path.join(tmpdir(), 'full-old-')), 's');
    const runner = {
        picked: () => null,
        places: () => ({ places: 4, most: 12 }),
        list: () => [{ id: 'new', at: Date.parse('2026-12-03') }, { id: 'older', at: Date.parse('2026-12-01') }],
        folders: () => new Map([['usual', '/dev/usual']]),
        watch: async () => assert.fail('not one of its own')
    };
    const server = runner_server(runner, null, old_chats(folder_with({ [`${ID}.json`]: CHAT })));
    await new Promise(done => server.listen(socket, done));
    t.after(() => (server.close(), server.closeAllConnections()));
    const get = where => new Promise((done, failed) => http.get({ socketPath: socket, path: where }, done).on('error', failed));
    let text = '';
    for await (const part of await get('/chats')) text += part;
    assert.deepEqual(JSON.parse(text).chats.map(c => c.id), ['new', ID, 'older']);
    const res = await get(`/watch?chat=${ID}`);
    let said = '';
    // It stays open, as a chat does; the last says that nothing is running
    for await (const part of res) if ((said += part).includes('"state"')) break;
    const items = said.trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(items[0], { kind: 'you', text: 'Look at Me/app#7' });
    assert.deepEqual(items.at(-1), { kind: 'state', working: false });
});
