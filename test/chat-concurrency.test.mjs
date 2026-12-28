// Several chats answering at once (#400): the bridge's rules (bridge/lib.mjs), the real bridge
// (bridge/server.mjs) run with a stub `claude` and `git`, and the console's waiting message
// against it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { settings, turn_refusal } from '../bridge/lib.mjs';
import { place_free, refusal_wait } from '../lib/agent-chat.mjs';
import { chat_turns } from '../lib/chat-turns.mjs';
import { sse_parser } from '../lib/plan-stream.mjs';

const OWNER = 'owner@example.com';
const SERVER = fileURLToPath(new URL('../bridge/server.mjs', import.meta.url));

test('the bridge answers 3 chats at once, unless BRIDGE_MAX_TURNS says otherwise', () => {
    assert.equal(settings({}).max_turns, 3);
    assert.equal(settings({ BRIDGE_MAX_TURNS: '5' }).max_turns, 5);
    assert.equal(settings({ BRIDGE_MAX_TURNS: '1' }).max_turns, 1);
    assert.equal(settings({ BRIDGE_MAX_TURNS: 'many' }).max_turns, 3);
    assert.equal(settings({ BRIDGE_MAX_TURNS: '-2' }).max_turns, 1);
    assert.equal(settings({}).stale_ms, 600_000);
    assert.equal(settings({ BRIDGE_MAX_STALE_SECONDS: '30' }).stale_ms, 30_000);
});

test('turn_refusal: the same conversation, then the limit, then copies overdue', () => {
    const s = settings({ BRIDGE_MAX_TURNS: '2' });
    const one = new Set(['a']);
    const two = new Set(['a', 'b']);
    assert.equal(turn_refusal(null, one, false, s), null);
    assert.equal(turn_refusal('c', one, false, s), null);
    assert.deepEqual(
        [turn_refusal('a', one, false, s).status, turn_refusal('a', two, true, s).wait],
        [409, 'conversation']
    );
    const full = turn_refusal(null, two, false, s);
    assert.deepEqual([full.status, full.wait, full.max_turns], [429, 'full', 2]);
    assert.match(full.error, /2 chats, its limit \(BRIDGE_MAX_TURNS\)/);
    assert.deepEqual([turn_refusal(null, one, true, s).status, turn_refusal(null, one, true, s).wait], [429, 'updating']);
});

// A `claude` that does what the `STUB {json}` line in its input asks: a planning turn streams
// "Reply <name>", waits for the file `done-<name>`, then ends with a draft of its own; the title
// run answers `title`.
const CLAUDE = `#!/usr/bin/env node
const fs = require('node:fs');
const dir = process.env.STUB_DIR;
const title_run = process.argv.includes('--no-session-persistence');
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', c => (input += c));
process.stdin.on('end', () => {
    const line = input.match(/^STUB (.*)$/m);
    const want = line ? JSON.parse(line[1]) : {};
    const say = event => process.stdout.write(JSON.stringify(event) + '\\n');
    if (title_run) return say({ type: 'result', is_error: false, result: want.title || '' });
    fs.appendFileSync(dir + '/claude.log', want.name + '\\n');
    say({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Reply ' + want.name } } });
    const wait = () => {
        if (!fs.existsSync(dir + '/done-' + want.name)) return setTimeout(wait, 20);
        const draft = [{ repo: 'me/app', title: 'Draft ' + want.name, body: 'Body', labels: [] }];
        const fence = String.fromCharCode(96).repeat(3);
        say({ type: 'result', is_error: false, result: 'Reply ' + want.name + '\\n' + fence + 'issue-drafts\\n' + JSON.stringify(draft) + '\\n' + fence });
    };
    wait();
});
`;

// A `git` that logs each command and makes a clone's .git folder; a fetch waits while the file
// `hold-fetch` is there
const GIT = `#!/usr/bin/env node
const fs = require('node:fs');
const dir = process.env.STUB_DIR;
const args = process.argv.slice(2);
fs.appendFileSync(dir + '/git.log', args.join(' ') + '\\n');
if (args[0] === 'clone') fs.mkdirSync(args.at(-1) + '/.git', { recursive: true });
const wait = () => fs.existsSync(dir + '/hold-fetch') && setTimeout(wait, 20);
if (args.includes('fetch')) wait();
`;

// Preloaded into the bridge: its sync (15 s at the shortest) runs every 50 ms
const FAST_SYNC = `const real = globalThis.setInterval;
globalThis.setInterval = (fn, ms, ...rest) => real(fn, ms === 15000 ? 50 : ms, ...rest);`;

const pause = ms => new Promise(done => setTimeout(done, ms));

async function until(check, what) {
    for (let i = 0; i < 400; i++) {
        const value = await check();
        if (value) return value;
        await pause(25);
    }
    throw new Error(`timed out waiting for ${what}`);
}

const free_port = () =>
    new Promise(done => {
        const server = http.createServer().listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            server.close(() => done(port));
        });
    });

/** A bridge of its own for one test; with `mirrored`, its repos are clones it syncs. */
async function start_bridge(t, { env = {}, mirrored = false } = {}) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'bridge-turns-'));
    const bin = path.join(dir, 'bin');
    mkdirSync(bin);
    writeFileSync(path.join(bin, 'claude'), CLAUDE, { mode: 0o755 });
    writeFileSync(path.join(bin, 'git'), GIT, { mode: 0o755 });
    writeFileSync(path.join(dir, 'fast-sync.mjs'), FAST_SYNC);
    const port = await free_port();
    const mirrors = path.join(dir, 'mirrors');
    const app = mirrored ? path.join(mirrors, 'app') : path.join(dir, 'app');
    const two = mirrored ? `,me/two=${path.join(mirrors, 'two')}` : '';
    const preload = pathToFileURL(path.join(dir, 'fast-sync.mjs')).href;
    const server = spawn(process.execPath, ['--import', preload, SERVER], {
        env: {
            ...process.env,
            PATH: `${bin}${path.delimiter}${process.env.PATH}`,
            BRIDGE_OWNER: OWNER,
            BRIDGE_PORT: String(port),
            BRIDGE_CLAUDE: path.join(bin, 'claude'),
            BRIDGE_WORKDIR: path.join(dir, 'work'),
            BRIDGE_CONVERSATIONS: path.join(dir, 'conversations'),
            BRIDGE_MIRRORS: mirrors,
            BRIDGE_REPOS: `me/app=${app}${two}`,
            BRIDGE_SYNC_SECONDS: '15',
            STUB_DIR: dir,
            ...env
        },
        stdio: ['ignore', 'pipe', 'ignore'],
        // Its own process group, so the teardown can stop the stubs it started too
        detached: true
    });
    const exited = new Promise(done => server.once('exit', done));
    t.after(async () => {
        try {
            process.kill(-server.pid, 'SIGKILL');
        } catch (e) {
            if (e.code !== 'ESRCH') throw e;
        }
        await exited;
        rmSync(dir, { recursive: true, force: true });
    });
    await new Promise((done, fail) => {
        server.stdout.once('data', done);
        server.once('exit', code => fail(new Error(`the bridge exited with ${code}`)));
    });

    const url = `http://127.0.0.1:${port}`;
    const headers = { 'tailscale-user-login': OWNER };
    const get = async route => (await fetch(`${url}${route}`, { headers })).json();
    const post = (route, body, { signal, origin } = {}) =>
        fetch(`${url}${route}`, {
            method: 'POST',
            headers: { ...headers, 'content-type': 'application/json', ...(origin ? { origin } : {}) },
            body: JSON.stringify(body),
            signal
        });
    const log = name => {
        try {
            return readFileSync(path.join(dir, name), 'utf8')
                .split('\n')
                .filter(Boolean);
        } catch {
            return [];
        }
    };
    const file = name => path.join(dir, name);
    return {
        get,
        post,
        log,
        health: () => get('/health'),
        stored: id => get(`/conversations/${id}`),
        release: name => writeFileSync(file(`done-${name}`), ''),
        hold_fetch: () => writeFileSync(file('hold-fetch'), ''),
        let_fetch: () => rmSync(file('hold-fetch'), { force: true })
    };
}

const message = (name, title) => `Message ${name}\nSTUB ${JSON.stringify({ name, title })}`;

/** A turn under way: its events so far, its conversation's id, and `end()` for all of them. */
async function begin(bridge, name, { title, conversation_id, signal } = {}) {
    const res = await bridge.post('/plan', { prompt: message(name, title), conversation_id }, { signal });
    assert.equal(res.status, 200, `turn ${name}`);
    const parser = sse_parser();
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    const events = [];
    const read = async () => {
        const { value, done } = await reader.read();
        if (!done) events.push(...parser.feed(value));
        return !done;
    };
    while (!events.some(e => e.type === 'text')) assert.ok(await read(), `turn ${name} ended early`);
    return {
        events,
        id: events.find(e => e.type === 'conversation').id,
        async end() {
            while (await read());
            return events;
        }
    };
}

const reply = conv => conv.turns.at(-1);

test('two chats stream at once, each saved with its own title, drafts and tickets', async t => {
    const bridge = await start_bridge(t);
    const a = await begin(bridge, 'a', { title: 'First chat' });
    const b = await begin(bridge, 'b', { title: 'Second chat' });
    assert.notEqual(a.id, b.id);
    const during = await bridge.health();
    assert.deepEqual([during.busy, during.turns, during.max_turns], [true, 2, 3]);
    assert.deepEqual(during.answering, [a.id, b.id]);
    // Both titles land and a ticket is filed from each while both reply
    await until(async () => (await bridge.stored(a.id)).title === 'First chat', 'a’s title');
    await until(async () => (await bridge.stored(b.id)).title === 'Second chat', 'b’s title');
    for (const [chat, ticket] of [[a, 'me/app#1'], [b, 'me/app#2']]) {
        assert.equal((await bridge.post(`/conversations/${chat.id}/tickets`, { ticket })).status, 200);
    }
    // The second ends first: its save touches nothing of the first's
    bridge.release('b');
    await b.end();
    bridge.release('a');
    await a.end();
    for (const [chat, name, title, ticket] of [
        [a, 'a', 'First chat', 'me/app#1'],
        [b, 'b', 'Second chat', 'me/app#2']
    ]) {
        const conv = await bridge.stored(chat.id);
        assert.equal(conv.title, title);
        assert.deepEqual(conv.created_tickets, [ticket]);
        assert.equal(conv.turns.length, 2);
        assert.match(conv.turns[0].text, new RegExp(`^Message ${name}\n`));
        assert.match(reply(conv).text, new RegExp(`^Reply ${name}\n`));
        assert.deepEqual(reply(conv).drafts.map(d => d.title), [`Draft ${name}`]);
        assert.equal(reply(conv).error, null);
    }
    await until(async () => (await bridge.health()).turns === 0, 'both turns to be over');
});

test('stopping one chat leaves the other going', async t => {
    const bridge = await start_bridge(t);
    const stop = new AbortController();
    const a = await begin(bridge, 'a', { signal: stop.signal });
    const b = await begin(bridge, 'b');
    stop.abort();
    await until(async () => (await bridge.health()).turns === 1, 'the stopped turn to end');
    assert.deepEqual((await bridge.health()).answering, [b.id]);
    assert.equal(reply(await bridge.stored(a.id)).error, 'Stopped.');
    bridge.release('b');
    const events = await b.end();
    assert.ok(events.some(e => e.type === 'result'));
    assert.ok(!events.some(e => e.type === 'error'));
    assert.equal(reply(await bridge.stored(b.id)).error, null);
});

test('a conversation that is answering refuses a second turn, from any browser', async t => {
    const bridge = await start_bridge(t);
    const a = await begin(bridge, 'a');
    const res = await bridge.post(
        '/plan',
        { prompt: message('again'), conversation_id: a.id },
        { origin: 'http://localhost:3000' }
    );
    assert.equal(res.status, 409);
    const body = await res.json();
    assert.equal(body.wait, 'conversation');
    assert.match(body.error, /still answering/);
    // Nothing of it was kept or run
    assert.equal((await bridge.stored(a.id)).turns.length, 2);
    assert.deepEqual(bridge.log('claude.log'), ['a']);
    bridge.release('a');
    await a.end();
    await until(async () => (await bridge.health()).turns === 0, 'the turn to be over');
    const next = await begin(bridge, 'again', { conversation_id: a.id });
    bridge.release('again');
    await next.end();
    assert.equal((await bridge.stored(a.id)).turns.length, 4);
});

test('a fourth message waits and sends by itself when a reply ends', async t => {
    const bridge = await start_bridge(t);
    const three = [await begin(bridge, 'a'), await begin(bridge, 'b'), await begin(bridge, 'c')];
    // As the chat does: send, and wait on a refusal
    const turns = chat_turns({ every: 50 });
    let done;
    const sent = new Promise(ok => (done = ok));
    const res = await bridge.post('/plan', { prompt: message('d') });
    assert.equal(res.status, 429);
    const wait = refusal_wait(res.status, await res.json());
    assert.deepEqual(wait, { kind: 'full', max: 3 });
    turns.wait('d', async () => place_free(await bridge.health(), null), () => done(begin(bridge, 'd')));
    await pause(200);
    assert.ok(!bridge.log('claude.log').includes('d'));
    // A reply ends that this browser tab knows nothing of
    bridge.release('a');
    await three[0].end();
    const fourth = await sent;
    turns.drop('d');
    for (const name of ['b', 'c', 'd']) bridge.release(name);
    await Promise.all([three[1].end(), three[2].end(), fourth.end()]);
    assert.match(reply(await bridge.stored(fourth.id)).text, /^Reply d/);
});

test('BRIDGE_MAX_TURNS sets the limit', async t => {
    const bridge = await start_bridge(t, { env: { BRIDGE_MAX_TURNS: '1' } });
    const a = await begin(bridge, 'a');
    const res = await bridge.post('/plan', { prompt: message('b') });
    assert.equal(res.status, 429);
    assert.match((await res.json()).error, /answering 1 chat, its limit/);
    assert.equal((await bridge.health()).max_turns, 1);
    bridge.release('a');
    await a.end();
});

const fetches = bridge => bridge.log('git.log').filter(l => l.includes('fetch'));

test('the copies are never changed during a turn, and overlapping chats can’t keep them old', async t => {
    const bridge = await start_bridge(t, { mirrored: true, env: { BRIDGE_MAX_STALE_SECONDS: '2' } });
    await until(() => fetches(bridge).length >= 2, 'the clones to be synced');
    const a = await begin(bridge, 'a');
    const b = await begin(bridge, 'b');
    const before = bridge.log('git.log').length;
    await until(async () => (await bridge.health()).updating, 'the copies to be overdue');
    const res = await bridge.post('/plan', { prompt: message('c') });
    assert.equal(res.status, 429);
    assert.equal((await res.json()).wait, 'updating');
    // One ends, the other still runs: still no new turn, and nothing changed
    bridge.release('a');
    await a.end();
    await pause(200);
    assert.equal((await bridge.post('/plan', { prompt: message('c') })).status, 429);
    assert.equal(bridge.log('git.log').length, before);
    // The last one ends: every copy is synced, then turns start again
    bridge.release('b');
    await b.end();
    await until(async () => !(await bridge.health()).updating, 'the sync');
    const after = bridge.log('git.log').slice(before).join('\n');
    assert.match(after, /mirrors\/app.* fetch/);
    assert.match(after, /mirrors\/two.* fetch/);
    const c = await begin(bridge, 'c');
    bridge.release('c');
    await c.end();
});

test('a turn never starts in the middle of a sync', async t => {
    const bridge = await start_bridge(t, { mirrored: true });
    await until(() => fetches(bridge).length >= 2, 'the clones to be synced');
    bridge.hold_fetch();
    const before = fetches(bridge).length;
    await until(() => fetches(bridge).length > before, 'a sync to be under way');
    const turns = Promise.all([begin(bridge, 'a'), begin(bridge, 'b')]);
    await until(async () => (await bridge.health()).turns === 2, 'both turns to be taken');
    await pause(200);
    assert.deepEqual(bridge.log('claude.log'), []);
    bridge.let_fetch();
    const [a, b] = await turns;
    for (const name of ['a', 'b']) bridge.release(name);
    await Promise.all([a.end(), b.end()]);
});
