// A chat turn left before Claude starts (#404): the real bridge (bridge/server.mjs), waiting for a
// repo sync under way, with a slow stub `git` and a stub `claude`.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { conversation_turns } from '../lib/agent-chat.mjs';

const OWNER = 'owner@example.com';
const SERVER = fileURLToPath(new URL('../bridge/server.mjs', import.meta.url));

// `git` finishes only once the file `release` is there; `claude` logs its planning runs (not the
// title run) and answers at once
const STUBS = {
    git: `const fs = require('node:fs');
const wait = () => fs.existsSync(process.env.STUB_DIR + '/release') || setTimeout(wait, 20);
wait();`,
    claude: `const fs = require('node:fs');
if (!process.argv.includes('--no-session-persistence')) {
    fs.appendFileSync(process.env.STUB_DIR + '/claude.log', 'planning\\n');
}
process.stdin.resume();
process.stdin.on('end', () =>
    process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: 'Done.' }) + '\\n'));`
};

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

test('a turn left while the bridge is syncing is stored with the error "Stopped."', async t => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'bridge-stopped-'));
    const bin = path.join(dir, 'bin');
    mkdirSync(bin);
    for (const [name, code] of Object.entries(STUBS)) {
        writeFileSync(path.join(bin, name), `#!/usr/bin/env node\n${code}\n`, { mode: 0o755 });
    }
    const port = await free_port();
    const server = spawn(process.execPath, [SERVER], {
        env: {
            ...process.env,
            PATH: `${bin}${path.delimiter}${process.env.PATH}`,
            BRIDGE_OWNER: OWNER,
            BRIDGE_PORT: String(port),
            BRIDGE_CLAUDE: path.join(bin, 'claude'),
            BRIDGE_WORKDIR: path.join(dir, 'work'),
            BRIDGE_CONVERSATIONS: path.join(dir, 'conversations'),
            BRIDGE_MIRRORS: path.join(dir, 'mirrors'),
            // Inside the mirrors folder, so the bridge clones it as it starts
            BRIDGE_REPOS: `me/app=${path.join(dir, 'mirrors', 'app')}`,
            STUB_DIR: dir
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

    const stop = new AbortController();
    const turn = fetch(`${url}/plan`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'Hello' }),
        signal: stop.signal
    });
    const left = assert.rejects(turn, { name: 'AbortError' });
    // Saved, its reply still empty, while the bridge waits for the sync
    const { id } = await until(async () => (await get('/conversations')).conversations[0], 'the conversation');
    stop.abort();
    await left;
    // Time for the bridge to see the connection close, before the sync ends
    await pause(200);
    writeFileSync(path.join(dir, 'release'), '');
    await until(async () => !(await get('/health')).busy, 'the bridge to be free');

    const conv = await get(`/conversations/${id}`);
    assert.equal(conv.turns.at(-1).error, 'Stopped.');
    // So the console doesn't take the reply as still being written
    assert.ok(!conversation_turns(conv).at(-1).unfinished);
    assert.ok(!existsSync(path.join(dir, 'claude.log')), 'claude never started');
});
