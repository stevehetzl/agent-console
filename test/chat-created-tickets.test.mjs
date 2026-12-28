// The tickets filed from a chat (#317): the bridge's rules (bridge/lib.mjs) and its endpoint, on
// the real bridge (bridge/server.mjs) run with a stub `claude`.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
    MAX_CREATED_TICKETS,
    add_created_ticket,
    begin_turn,
    conversation_list,
    conversation_tickets,
    new_conversation,
    record_event,
    ticket_request
} from '../bridge/lib.mjs';
import { ticket_chats } from '../lib/chat-tabs.mjs';
import { sse_parser } from '../lib/plan-stream.mjs';

const ID = '3a54b24a-3677-47b2-a1a2-806436cd3643';
const KNOWN = ['me/app', 'me/Other'];

test('ticket_request: one whole reference to a held repo, spelled the bridge’s way', () => {
    assert.equal(ticket_request({ ticket: 'me/app#12' }, KNOWN), 'me/app#12');
    assert.equal(ticket_request({ ticket: 'ME/other#3' }, KNOWN), 'me/Other#3');
    for (const ticket of [
        undefined,
        12,
        ['me/app#1'],
        '',
        'app#1',
        'me/app',
        'me/app#0',
        'me/app#01',
        'me/app#1a',
        ' me/app#1',
        'me/app#1\n',
        'see me/app#1',
        'me/app#1 me/app#2',
        'https://github.com/me/app#1'
    ]) {
        assert.throws(() => ticket_request({ ticket }, KNOWN), /one reference/, JSON.stringify(ticket));
    }
    assert.throws(() => ticket_request(null, KNOWN), /one reference/);
    assert.throws(() => ticket_request({ ticket: 'me/unknown#1' }, KNOWN), /doesn't hold me\/unknown/);
});

test('add_created_ticket: once each, up to the limit, and nothing else changes', () => {
    const conv = begin_turn(new_conversation(ID, 0), 'Hello', 0, 0, KNOWN);
    const one = add_created_ticket(conv, 'me/app#1');
    assert.deepEqual(one, { ...conv, created_tickets: ['me/app#1'] });
    assert.equal(add_created_ticket(one, 'me/app#1'), one);
    let full = one;
    for (let n = 2; n <= MAX_CREATED_TICKETS; n++) full = add_created_ticket(full, `me/app#${n}`);
    assert.equal(full.created_tickets.length, MAX_CREATED_TICKETS);
    assert.equal(add_created_ticket(full, 'me/app#999'), null);
    assert.equal(add_created_ticket(full, 'me/app#1'), full);
});

test('a conversation lists what it mentions and what it filed, each once, through later turns', () => {
    let conv = begin_turn(new_conversation(ID, 0), 'About me/app#1', 0, 0, KNOWN);
    conv = add_created_ticket(add_created_ticket(conv, 'me/app#1'), 'me/app#2');
    // A later turn works `tickets` out from the messages again
    conv = begin_turn(conv, 'And me/Other#3', 1000, 0, KNOWN);
    assert.deepEqual(conv.created_tickets, ['me/app#1', 'me/app#2']);
    assert.deepEqual(conversation_tickets(conv, KNOWN), ['me/app#1', 'me/Other#3', 'me/app#2']);
    assert.deepEqual(conversation_list([conv], 200, KNOWN)[0].tickets, ['me/app#1', 'me/Other#3', 'me/app#2']);
    // A repo the bridge no longer holds, and anything odd in a file edited by hand, isn't listed
    const edited = { ...conv, turns: [], created_tickets: ['me/gone#1', 7, 'me/app#2'] };
    assert.deepEqual(conversation_tickets(edited, KNOWN), ['me/app#2']);
});

// #382: `me/app` was deleted and made again at MADE, so its tickets count from #1 again
const MADE = Date.UTC(2026, 11, 10);
const BEFORE = Date.UTC(2026, 11, 1);
const AFTER = Date.UTC(2026, 11, 11);
const made = new Map([['me/app', MADE]]);
const drafted = (conv, repo) => record_event(conv, { type: 'drafts', drafts: [{ repo, title: 'T', body: '' }] });

test('a mention from before the ticket’s repo was made isn’t listed; a later one is', () => {
    let conv = begin_turn(new_conversation(ID, BEFORE), 'About me/app#1 and me/Other#3', BEFORE, 0, KNOWN);
    assert.deepEqual(conversation_tickets(conv, KNOWN, made), ['me/Other#3']);
    // The same chat, naming the new repo's ticket
    conv = begin_turn(conv, 'Now ME/App#2', AFTER, 0, KNOWN);
    assert.deepEqual(conversation_tickets(conv, KNOWN, made), ['me/Other#3', 'me/app#2']);
    assert.deepEqual(conversation_list([conv], 200, KNOWN, made)[0].tickets, ['me/Other#3', 'me/app#2']);
    // Without the date nothing is left out
    assert.deepEqual(conversation_tickets(conv, KNOWN), ['me/app#1', 'me/Other#3', 'me/app#2']);
    // A turn without a date counts from the chat's start
    const undated = { ...conv, turns: [{ role: 'you', text: 'me/app#4' }] };
    assert.deepEqual(conversation_tickets(undated, KNOWN, made), []);
});

test('a filed ticket of a chat that drafted for the earlier repo isn’t listed, however late it’s sent', () => {
    let old = drafted(begin_turn(new_conversation(ID, BEFORE), 'Draft it', BEFORE, 0, KNOWN), 'me/app');
    old = add_created_ticket(old, 'me/app#1');
    assert.deepEqual(conversation_tickets(old, KNOWN, made), []);
    // Gone on with since, and drafting again: the console sends the old ones on each open
    old = drafted(begin_turn(old, 'And more', AFTER, 0, KNOWN), 'me/app');
    assert.deepEqual(conversation_tickets(old, KNOWN, made), []);
});

test('a filed ticket of a chat begun before the repo, which first drafted for it after, is listed', () => {
    let conv = begin_turn(new_conversation(ID, BEFORE), 'Plan a new app', BEFORE, 0, KNOWN);
    conv = drafted(begin_turn(conv, 'Now draft it', AFTER, 0, KNOWN), 'me/app');
    conv = add_created_ticket(conv, 'me/app#1');
    assert.deepEqual(conversation_tickets(conv, KNOWN, made), ['me/app#1']);
    // With no draft to date it by, the chat's start does
    assert.deepEqual(conversation_tickets({ ...conv, turns: [] }, KNOWN, made), []);
});

const OWNER = 'owner@example.com';
const ORIGIN = 'https://console.stevehetzel.com';
const SERVER = fileURLToPath(new URL('../bridge/server.mjs', import.meta.url));

// A `claude` that answers a planning turn after the `STUB <ms>` in its input; the title run
// gets no title
const STUB = `#!/usr/bin/env node
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', c => (input += c));
process.stdin.on('end', () => {
    if (process.argv.includes('--no-session-persistence')) return;
    const wait = Number(input.match(/STUB (\\d+)/)?.[1] || 0);
    setTimeout(() => console.log(JSON.stringify({ type: 'result', is_error: false, result: 'Done.' })), wait);
});
`;

const pause = ms => new Promise(done => setTimeout(done, ms));

const free_port = () =>
    new Promise(done => {
        const server = http.createServer().listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            server.close(() => done(port));
        });
    });

/** A bridge of its own for one test, on a free port, with the stub as its `claude`. */
async function start_bridge(t) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'bridge-tickets-'));
    const claude = path.join(dir, 'claude');
    writeFileSync(claude, STUB, { mode: 0o755 });
    let server = null;
    t.after(() => {
        server.kill();
        rmSync(dir, { recursive: true, force: true });
    });
    const port = await free_port();
    const start = async () => {
        server = spawn(process.execPath, [SERVER], {
            env: {
                ...process.env,
                BRIDGE_OWNER: OWNER,
                BRIDGE_PORT: String(port),
                BRIDGE_CLAUDE: claude,
                BRIDGE_WORKDIR: path.join(dir, 'work'),
                BRIDGE_CONVERSATIONS: path.join(dir, 'conversations'),
                BRIDGE_MIRRORS: path.join(dir, 'mirrors'),
                // Outside the mirrors folder, so nothing is cloned
                BRIDGE_REPOS: `me/app=${path.join(dir, 'app')}`
            },
            stdio: ['ignore', 'pipe', 'ignore']
        });
        await new Promise((done, fail) => {
            server.stdout.once('data', done);
            server.once('exit', code => fail(new Error(`the bridge exited with ${code}`)));
        });
    };
    const restart = async () => {
        const gone = new Promise(done => server.once('exit', done));
        server.kill();
        await gone;
        await start();
    };
    await start();

    const url = `http://127.0.0.1:${port}`;
    const headers = { 'tailscale-user-login': OWNER, origin: ORIGIN, 'content-type': 'application/json' };
    const get = async route => (await fetch(`${url}${route}`, { headers })).json();
    const post = (route, body, extra = {}) =>
        fetch(`${url}${route}`, {
            method: 'POST',
            headers: { ...headers, ...extra },
            body: typeof body === 'string' ? body : JSON.stringify(body)
        });
    const link = async (id, ticket, extra) => (await post(`/conversations/${id}/tickets`, { ticket }, extra)).status;
    /** A turn started: its conversation's id, and `done` to wait for its end. */
    const turn = async body => {
        let res;
        // A bridge still ending the last turn says busy for a moment
        for (let i = 0; i < 200; i++) {
            res = await post('/plan', body);
            if (res.status !== 429) break;
            await pause(25);
        }
        assert.equal(res.status, 200);
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let text = (await reader.read()).value;
        const id = sse_parser()
            .feed(text)
            .find(e => e.type === 'conversation').id;
        const done = async () => {
            for (;;) {
                const next = await reader.read();
                if (next.done) return sse_parser().feed(text);
                text += next.value;
            }
        };
        return { id, done };
    };
    const tickets = async () => (await get('/conversations')).conversations[0].tickets;
    return { get, post, link, turn, tickets, restart };
}

test('the endpoint links a ticket to a conversation, and it stays', async t => {
    const bridge = await start_bridge(t);
    const first = await bridge.turn({ prompt: 'Draft it' });
    await first.done();
    const before = await bridge.get(`/conversations/${first.id}`);
    await pause(20);

    assert.equal(await bridge.link(first.id, 'ME/App#5'), 200);
    assert.equal(await bridge.link(first.id, 'me/app#5'), 200);
    const after = await bridge.get(`/conversations/${first.id}`);
    // Only the new field: not the last active time, nor the messages
    assert.deepEqual(after, { ...before, created_tickets: ['me/app#5'] });
    assert.deepEqual(await bridge.tickets(), ['me/app#5']);
    assert.equal(ticket_chats(await bridge.get('/conversations'), 'me/app#5').length, 1);

    // After more messages, and a restart
    const second = await bridge.turn({ prompt: 'More on me/app#5 and me/app#6', conversation_id: first.id });
    await second.done();
    assert.deepEqual(await bridge.tickets(), ['me/app#5', 'me/app#6']);
    await bridge.restart();
    assert.deepEqual(await bridge.tickets(), ['me/app#5', 'me/app#6']);
    assert.deepEqual((await bridge.get(`/conversations/${first.id}`)).created_tickets, ['me/app#5']);
});

test('the endpoint refuses a bad reference, an unknown conversation and anyone else', async t => {
    const bridge = await start_bridge(t);
    const first = await bridge.turn({ prompt: 'Draft it' });
    await first.done();

    assert.equal(await bridge.link(first.id, 'me/unknown#1'), 400);
    assert.equal(await bridge.link(first.id, 'me/app#1 and more'), 400);
    assert.equal((await bridge.post(`/conversations/${first.id}/tickets`, 'not json')).status, 400);
    assert.equal(await bridge.link(ID, 'me/app#1'), 404);
    assert.equal(await bridge.link('..', 'me/app#1'), 404);
    assert.equal(await bridge.link(first.id, 'me/app#1', { 'tailscale-user-login': 'x@example.com' }), 403);
    assert.equal(await bridge.link(first.id, 'me/app#1', { origin: 'https://evil.example' }), 403);
    assert.deepEqual(await bridge.tickets(), []);
});

test('a ticket linked while Claude answers in the same chat, or another, is kept', async t => {
    const bridge = await start_bridge(t);
    const other = await bridge.turn({ prompt: 'Another chat' });
    await other.done();
    const running = await bridge.turn({ prompt: 'STUB 1500' });
    assert.equal(await bridge.link(running.id, 'me/app#8'), 200);
    assert.equal(await bridge.link(other.id, 'me/app#9'), 200);
    assert.ok((await running.done()).some(e => e.type === 'result'));

    const conv = await bridge.get(`/conversations/${running.id}`);
    assert.deepEqual(conv.created_tickets, ['me/app#8']);
    assert.equal(conv.turns.at(-1).text, 'Done.');
    assert.deepEqual((await bridge.get(`/conversations/${other.id}`)).created_tickets, ['me/app#9']);
});
