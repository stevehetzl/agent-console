// The bridge finds new pipeline repos by their topic (#329): the rules (bridge/lib.mjs), and the
// real bridge (bridge/server.mjs) run with a stub `gh`, `git` and `claude`.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
    DENIED,
    DISCOVER_MS,
    allowed_tools,
    discover_args,
    draft_repos,
    file_query,
    found_mirrors,
    found_repos,
    held_repos,
    listed_repos,
    repo_list,
    settings,
    sync_commands
} from '../bridge/lib.mjs';

const S = settings({ BRIDGE_MIRRORS: '/m' });
const DOCKET = 'stevehetzl/docket';
const gh_output = (...names) => JSON.stringify(names.map(nameWithOwner => ({ nameWithOwner })));

test('the lookup asks for the owner\'s own, unarchived repos with the topic, every 5 minutes', () => {
    assert.deepEqual(discover_args(), [
        'repo', 'list', 'stevehetzl', '--topic', 'agent-pipeline', '--no-archived', '--source',
        '--limit', '100', '--json', 'nameWithOwner'
    ]);
    assert.equal(DISCOVER_MS, 300_000);
});

test('BRIDGE_REPOS turns the lookup off; without it the defaults are the start of the list', () => {
    assert.equal(S.discover, true);
    assert.deepEqual(S.repos, S.defaults);
    assert.notEqual(S.repos, S.defaults);
    const set = settings({ BRIDGE_REPOS: 'me/app=/tmp/app' });
    assert.equal(set.discover, false);
    assert.deepEqual([...set.repos], [['me/app', '/tmp/app']]);
});

test('found_repos: only the owner\'s repos with a plain name', () => {
    const output = gh_output(
        DOCKET,
        'stevehetzl-evil/docket',
        'someone/docket',
        'stevehetzl/..',
        'stevehetzl/.github',
        'stevehetzl/a/b',
        'stevehetzl/a b',
        'stevehetzl/x\n',
        'stevehetzl/$(touch x)',
        '../stevehetzl',
        'docket'
    );
    assert.deepEqual(found_repos(output), [DOCKET]);
    assert.deepEqual(found_repos(JSON.stringify([null, {}, { nameWithOwner: 3 }])), []);
    assert.deepEqual(found_repos('[]'), []);
    // Anything else is a failed lookup, not an empty one
    for (const bad of ['', 'not json', '{}', 'null']) assert.throws(() => found_repos(bad), undefined, bad);
});

test('found_mirrors: each in the mirrors folder under its name, never a folder in use', () => {
    const found = found_mirrors(['stevehetzl/zed', DOCKET, 'stevehetzl/dash', 'stevehetzl/Workspace'], S);
    assert.deepEqual([...found], [[DOCKET, '/m/docket'], ['stevehetzl/zed', '/m/zed']]);
    // Another repo of the list, or an earlier found one, has the folder (in any case)
    const other = { ...S, defaults: new Map([['me/docket', '/m/Docket']]) };
    assert.equal(found_mirrors([DOCKET], other).size, 0);
    assert.deepEqual([...found_mirrors([DOCKET, 'stevehetzl/Docket'], S).keys()], ['stevehetzl/Docket']);
    // Its clone is one the bridge syncs
    assert.equal(sync_commands(DOCKET, '/m/docket', S, false)[0][0], 'clone');
});

test('listed_repos: joins once cloned, leaves without the topic, and a default never leaves', () => {
    const found = found_mirrors([DOCKET], S);
    const names = repos => [...repos.keys()];
    const defaults = names(S.defaults);
    // Not cloned yet (or the clone failed)
    assert.deepEqual(names(listed_repos(S, found, new Set())), defaults);
    const joined = { ...S, repos: listed_repos(S, found, new Set([DOCKET])) };
    assert.deepEqual(names(joined.repos), [...defaults, DOCKET]);
    // Listed already: it stays, whatever its latest sync did
    assert.deepEqual(names(listed_repos(joined, found, new Set())), [...defaults, DOCKET]);
    // The topic is gone, or nothing has it
    assert.deepEqual(names(listed_repos(joined, new Map(), new Set([DOCKET]))), defaults);
});

test('a found repo is read, drafted for and searched like a default, secrets still denied', () => {
    const s = { ...S, repos: listed_repos(S, found_mirrors([DOCKET], S), new Set([DOCKET])) };
    for (const tool of ['Read', 'Grep', 'Glob']) assert.ok(allowed_tools(s).includes(`${tool}(//m/docket/**)`));
    assert.equal(allowed_tools(s).length, allowed_tools(S).length + 3);
    assert.ok(DENIED.includes('Read(//**/.env*)'));
    assert.match(repo_list(s), /^- stevehetzl\/docket: \/m\/docket$/m);
    assert.ok(draft_repos(s).includes(DOCKET));
    assert.deepEqual(held_repos(['SteveHetzl/Docket'], s), [DOCKET]);
    assert.ok(file_query(new URLSearchParams([['repo', DOCKET]]), s).repos.includes(DOCKET));
});

// The server, with stubs first on PATH: `gh` prints $STUB_GH (or fails without it) and logs its
// arguments; `git` makes a clone's .git folder, failing for a repo named `broken` and waiting for
// the file `clone-docket` for docket; `claude` answers once the file `reply` is there.
const OWNER = 'owner@example.com';
const SERVER = fileURLToPath(new URL('../bridge/server.mjs', import.meta.url));

const WAIT = `const wait = (file, then) => (fs.existsSync(file) ? then() : setTimeout(() => wait(file, then), 20));`;
const STUBS = {
    gh: `const fs = require('node:fs');
fs.appendFileSync(process.env.STUB_DIR + '/gh.log', JSON.stringify(process.argv.slice(2)) + '\\n');
if (!process.env.STUB_GH) { console.error('gh is signed out'); process.exit(1); }
process.stdout.write(process.env.STUB_GH);`,
    git: `const fs = require('node:fs');
${WAIT}
const args = process.argv.slice(2);
fs.appendFileSync(process.env.STUB_DIR + '/git.log', args.join(' ') + '\\n');
if (args[0] === 'clone') {
    const [url, dir] = args.slice(-2);
    if (url.endsWith('/broken.git')) process.exit(128);
    const clone = () => fs.mkdirSync(dir + '/.git', { recursive: true });
    if (url.endsWith('/docket.git')) wait(process.env.STUB_DIR + '/clone-docket', clone);
    else clone();
}`,
    claude: `const fs = require('node:fs');
${WAIT}
fs.writeFileSync(process.env.STUB_DIR + '/claude.args', JSON.stringify(process.argv.slice(2)));
process.stdin.resume();
process.stdin.on('end', () => wait(process.env.STUB_DIR + '/reply', () =>
    process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: 'Done.' }) + '\\n')));`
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

async function start_bridge(t, env) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'bridge-repos-'));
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
            BRIDGE_REPOS: '',
            STUB_DIR: dir,
            ...env
        },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    let errors = '';
    server.stderr.on('data', c => (errors += c));
    t.after(async () => {
        // Let a stub still waiting finish, so it doesn't outlive the test
        for (const file of ['clone-docket', 'reply']) writeFileSync(path.join(dir, file), '');
        await pause(200);
        server.kill();
        rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    });
    await new Promise((done, fail) => {
        server.stdout.once('data', done);
        server.once('exit', code => fail(new Error(`the bridge exited with ${code}`)));
    });
    const url = `http://127.0.0.1:${port}`;
    const headers = { 'tailscale-user-login': OWNER };
    const log = name => {
        try {
            return readFileSync(path.join(dir, name), 'utf8');
        } catch {
            return '';
        }
    };
    return {
        dir,
        log,
        errors: () => errors,
        health: async () => (await fetch(`${url}/health`, { headers })).json(),
        plan: prompt =>
            fetch(`${url}/plan`, {
                method: 'POST',
                headers: { ...headers, 'content-type': 'application/json' },
                body: JSON.stringify({ prompt })
            }),
        release: file => writeFileSync(path.join(dir, file), '')
    };
}

test('a found repo joins after its clone and between turns; a failed or unwanted one never does', async t => {
    const bridge = await start_bridge(t, {
        STUB_GH: gh_output(DOCKET, 'stevehetzl/broken', 'someone/else', 'stevehetzl/..')
    });
    // Cloning docket (after broken's failure): neither is listed
    await until(() => bridge.log('git.log').includes('docket.git'), 'the clone');
    assert.deepEqual((await bridge.health()).repos, [...S.defaults.keys()]);
    // A turn starts, and the clone finishes while it runs
    const reply = await bridge.plan('Hello');
    assert.equal(reply.status, 200);
    await until(() => bridge.log('claude.args'), 'claude');
    bridge.release('clone-docket');
    await until(() => existsSync(path.join(bridge.dir, 'mirrors', 'docket', '.git')), 'the clone to finish');
    await pause(200);
    const during = await bridge.health();
    assert.equal(during.busy, true);
    assert.ok(!during.repos.includes(DOCKET));
    assert.ok(!bridge.log('claude.args').includes('docket'));
    bridge.release('reply');
    await reply.text();
    const after = await until(async () => {
        const h = await bridge.health();
        return h.repos.includes(DOCKET) && h;
    }, 'docket in the list');
    assert.deepEqual(after.repos, [...S.defaults.keys(), DOCKET]);
    assert.ok(after.mirrors['stevehetzl/broken'].error);
    assert.ok(!bridge.log('git.log').includes('someone/else'));
});

test('a failed lookup leaves the defaults working', async t => {
    const bridge = await start_bridge(t, { STUB_GH: '' });
    await until(() => bridge.errors().includes('repo lookup: gh is signed out'), 'the lookup to fail');
    assert.deepEqual((await bridge.health()).repos, [...S.defaults.keys()]);
});

test('with BRIDGE_REPOS set, nothing is looked up', async t => {
    const bridge = await start_bridge(t, { BRIDGE_REPOS: 'me/app=/nowhere', STUB_GH: gh_output(DOCKET) });
    await pause(300);
    assert.deepEqual((await bridge.health()).repos, ['me/app']);
    assert.equal(bridge.log('gh.log'), '');
    assert.equal(bridge.log('git.log'), '');
});
