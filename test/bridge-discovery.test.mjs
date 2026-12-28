// The bridge finds new pipeline repos by their topic (#329): the rules (bridge/lib.mjs), and the
// real bridge (bridge/server.mjs) run with a stub `gh`, `git` and `claude`.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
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
    is_gone,
    listed_repos,
    removable_repo,
    repo_args,
    repo_dates,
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
        '--limit', '100', '--json', 'nameWithOwner,createdAt'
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

test('repo_dates: when each repo was made, by its name in lower case', () => {
    const output = JSON.stringify([
        { nameWithOwner: 'SteveHetzl/Docket', createdAt: '2026-12-10T08:30:00Z' },
        { nameWithOwner: 'stevehetzl/undated' },
        { nameWithOwner: 'stevehetzl/odd', createdAt: 'soon' },
        null
    ]);
    assert.deepEqual([...repo_dates(output)], [[DOCKET, Date.UTC(2026, 11, 10, 8, 30)]]);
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

test('is_gone: only GitHub\'s 404 says a repo doesn\'t exist', () => {
    assert.deepEqual(repo_args(DOCKET), ['api', 'repos/stevehetzl/docket', '--silent']);
    assert.ok(is_gone('gh: Not Found (HTTP 404)'));
    assert.ok(is_gone('A new release of gh is available\ngh: Not Found (HTTP 404)\n'));
    for (const other of [
        'gh: Server Error (HTTP 500)',
        'gh: Bad credentials (HTTP 401)',
        'gh: API rate limit exceeded (HTTP 403)',
        'gh: Moved Permanently (HTTP 301)',
        'gh: HTTP 404',
        'Command failed: gh api repos/stevehetzl/docket --silent',
        'error connecting to api.github.com',
        ''
    ]) {
        assert.equal(is_gone(other), false, other);
    }
});

test('removable_repo: only a clone the bridge made, directly in the mirrors folder', () => {
    const origin = 'https://github.com/stevehetzl/docket.git';
    const none = new Map();
    assert.equal(removable_repo('/m/docket', origin, none, S), DOCKET);
    // Not a direct child of the mirrors folder
    for (const dir of ['/m', '/m/a/docket', '/other/docket', '/m/docket/..']) {
        assert.equal(removable_repo(dir, origin, none, S), null, dir);
    }
    // An origin that isn't that repo's clone URL, or another owner's
    for (const other of [
        null,
        '',
        'https://github.com/someone/docket.git',
        'https://github.com/stevehetzl/other.git',
        'https://github.com/stevehetzl/Docket.git',
        'https://github.com/stevehetzl/docket',
        'https://evil.example/stevehetzl/docket.git',
        'git@github.com:stevehetzl/docket.git',
        '/Users/me/dev/docket'
    ]) {
        assert.equal(removable_repo('/m/docket', other, none, S), null, String(other));
    }
    // Still found by the lookup, by name or folder, in any case
    assert.equal(removable_repo('/m/docket', origin, found_mirrors([DOCKET], S), S), null);
    assert.equal(removable_repo('/m/docket', origin, found_mirrors(['stevehetzl/Docket'], S), S), null);
});

test('removable_repo: never a default\'s clone, nor anything with BRIDGE_REPOS set', () => {
    for (const [repo, dir] of S.defaults) {
        assert.equal(removable_repo(dir, `https://github.com/${repo}.git`, new Map(), S), null, repo);
    }
    const set = settings({ BRIDGE_MIRRORS: '/m', BRIDGE_REPOS: 'me/app=/m/app' });
    assert.equal(removable_repo('/m/docket', 'https://github.com/stevehetzl/docket.git', new Map(), set), null);
});

// The server, with stubs first on PATH: `gh` lists the repos in the file `list.json` (else
// $STUB_GH, failing without either), answers about one repo by `answers.json` (`{ name: status }`,
// else it exists) and logs its arguments; `git` makes a clone's .git folder with its origin,
// failing for a repo named `broken` and waiting for the file `clone-docket` for docket, and reads
// the origin back; `claude` answers once the file `reply` is there.
const OWNER = 'owner@example.com';
const SERVER = fileURLToPath(new URL('../bridge/server.mjs', import.meta.url));

const WAIT = `const wait = (file, then) => (fs.existsSync(file) ? then() : setTimeout(() => wait(file, then), 20));`;
const STUBS = {
    gh: `const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.STUB_DIR + '/gh.log', JSON.stringify(args) + '\\n');
const read = file => {
    try { return fs.readFileSync(process.env.STUB_DIR + '/' + file, 'utf8'); } catch { return null; }
};
if (args[0] === 'api') {
    const status = JSON.parse(read('answers.json') || '{}')[args[1].split('/').pop()];
    if (status) {
        console.error('gh: ' + (status === 404 ? 'Not Found' : 'Server Error') + ' (HTTP ' + status + ')');
        process.exit(1);
    }
} else {
    const list = read('list.json') ?? process.env.STUB_GH;
    if (!list) { console.error('gh is signed out'); process.exit(1); }
    process.stdout.write(list);
}`,
    git: `const fs = require('node:fs');
${WAIT}
const args = process.argv.slice(2);
fs.appendFileSync(process.env.STUB_DIR + '/git.log', args.join(' ') + '\\n');
if (args[0] === 'clone') {
    const [url, dir] = args.slice(-2);
    if (url.endsWith('/broken.git')) process.exit(128);
    const clone = () => {
        fs.mkdirSync(dir + '/.git', { recursive: true });
        fs.writeFileSync(dir + '/.git/config', url);
    };
    if (url.endsWith('/docket.git')) wait(process.env.STUB_DIR + '/clone-docket', clone);
    else clone();
}
if (args[0] === 'config') process.stdout.write(fs.readFileSync(args[2], 'utf8') + '\\n');`,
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

// Preloaded into the bridge: its 5-minute lookup runs every 100 ms
const FAST_LOOKUPS = `const real = globalThis.setInterval;
globalThis.setInterval = (fn, ms, ...rest) => real(fn, ms === ${DISCOVER_MS} ? 100 : ms, ...rest);`;

async function start_bridge(t, env, prepare) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'bridge-repos-'));
    const bin = path.join(dir, 'bin');
    mkdirSync(bin);
    for (const [name, code] of Object.entries(STUBS)) {
        writeFileSync(path.join(bin, name), `#!/usr/bin/env node\n${code}\n`, { mode: 0o755 });
    }
    prepare?.(dir);
    writeFileSync(path.join(dir, 'fast-lookups.mjs'), FAST_LOOKUPS);
    const preload = pathToFileURL(path.join(dir, 'fast-lookups.mjs')).href;
    const port = await free_port();
    const server = spawn(process.execPath, ['--import', preload, SERVER], {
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
        stdio: ['ignore', 'pipe', 'pipe'],
        // Its own process group, so the teardown can stop the stubs it started too
        detached: true
    });
    const exited = new Promise(done => server.once('exit', done));
    let errors = '';
    server.stderr.on('data', c => (errors += c));
    t.after(async () => {
        // Kill the bridge and every stub it started, waiting or mid-write: one writing into dir
        // while it's removed fails with ENOTEMPTY (rmSync's retries don't cover that on Linux)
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
        get: async route => (await fetch(`${url}${route}`, { headers })).json(),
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

/** A clone as the bridge leaves one, with a file to tell it from a fresh one. */
function leave_clone(dir, repo) {
    mkdirSync(path.join(dir, '.git'), { recursive: true });
    writeFileSync(path.join(dir, '.git', 'config'), `https://github.com/${repo}.git`);
    writeFileSync(path.join(dir, 'old.txt'), '');
}

const write_json = (dir, file, value) => writeFileSync(path.join(dir, file), JSON.stringify(value));
const listing = (...names) => names.map(nameWithOwner => ({ nameWithOwner }));

/** Waits for `count` more lookups to have asked for the list. */
async function lookups(bridge, count = 3) {
    const asked = () => bridge.log('gh.log').split('\n').filter(l => l.startsWith('["repo"')).length;
    const before = asked();
    await until(() => asked() >= before + count, 'more lookups');
}

test('a repo deleted on GitHub loses its clone between turns, and is cloned afresh if made again', async t => {
    const bridge = await start_bridge(t, {}, dir => write_json(dir, 'list.json', listing(DOCKET)));
    const clone = path.join(bridge.dir, 'mirrors', 'docket');
    const old = path.join(clone, 'old.txt');
    const listed = async () => (await bridge.health()).repos.includes(DOCKET);
    bridge.release('clone-docket');
    await until(listed, 'docket in the list');
    writeFileSync(old, '');

    // Deleted while a turn runs: its clone stays until the turn ends
    const reply = await bridge.plan('Hello');
    await until(() => bridge.log('claude.args'), 'claude');
    write_json(bridge.dir, 'answers.json', { docket: 404 });
    write_json(bridge.dir, 'list.json', []);
    await until(() => bridge.log('gh.log').includes('repos/stevehetzl/docket'), 'GitHub to be asked');
    await lookups(bridge);
    assert.ok(existsSync(old));
    assert.ok(await listed());

    // Made again during the same turn: the old clone still goes, and a fresh one is made
    write_json(bridge.dir, 'list.json', listing(DOCKET));
    await lookups(bridge);
    assert.ok(existsSync(old));
    bridge.release('reply');
    await reply.text();
    await until(async () => !existsSync(old) && (await listed()), 'a fresh clone');
    assert.ok(existsSync(path.join(clone, '.git')));

    // Deleted while idle, then made again later
    write_json(bridge.dir, 'list.json', []);
    await until(() => !existsSync(clone), 'the clone to be deleted');
    assert.equal(await listed(), false);
    assert.equal((await bridge.health()).mirrors[DOCKET], undefined);
    write_json(bridge.dir, 'answers.json', {});
    write_json(bridge.dir, 'list.json', listing(DOCKET));
    await until(listed, 'docket back in the list');
    assert.ok(existsSync(path.join(clone, '.git')));
});

test('a lost topic, an unclear answer or a failed lookup keeps the clone', async t => {
    const bridge = await start_bridge(t, { STUB_GH: '' }, dir => {
        leave_clone(path.join(dir, 'mirrors', 'plain'), 'stevehetzl/plain');
        leave_clone(path.join(dir, 'mirrors', 'unclear'), 'stevehetzl/unclear');
        // Gone as far as `gh api` goes, but the lookup itself fails
        write_json(dir, 'answers.json', { plain: 404 });
    });
    const there = name => existsSync(path.join(bridge.dir, 'mirrors', name, 'old.txt'));
    await lookups(bridge);
    assert.ok(there('plain'));
    assert.ok(!bridge.log('gh.log').includes('repos/'));
    // The lookup works: `plain` only lost its topic (it exists), `unclear` gets a server error
    write_json(bridge.dir, 'answers.json', { unclear: 500 });
    write_json(bridge.dir, 'list.json', []);
    await until(() => bridge.log('gh.log').includes('repos/stevehetzl/unclear'), 'GitHub to be asked');
    await lookups(bridge);
    assert.ok(there('plain'));
    assert.ok(there('unclear'));
    assert.match(bridge.errors(), /clone kept: stevehetzl\/unclear: gh: Server Error \(HTTP 500\)/);
});

test('a clone left from before a restart goes; links, other folders and defaults stay', async t => {
    const bridge = await start_bridge(t, { STUB_GH: '[]' }, dir => {
        const mirrors = path.join(dir, 'mirrors');
        leave_clone(path.join(mirrors, 'old'), 'stevehetzl/old');
        // A link to a clone elsewhere, a folder cloned from another repo, one with no .git, a default
        leave_clone(path.join(dir, 'linked'), 'stevehetzl/linked');
        symlinkSync(path.join(dir, 'linked'), path.join(mirrors, 'linked'), 'dir');
        leave_clone(path.join(mirrors, 'other'), 'someone/other');
        mkdirSync(path.join(mirrors, 'nogit'));
        leave_clone(path.join(mirrors, 'dash'), 'stevehetzl/dash');
        write_json(dir, 'answers.json', { old: 404, linked: 404, other: 404, nogit: 404, dash: 404 });
    });
    const mirrors = path.join(bridge.dir, 'mirrors');
    await until(() => !existsSync(path.join(mirrors, 'old')), 'the old clone to be deleted');
    await lookups(bridge);
    for (const kept of ['linked/old.txt', '../linked/old.txt', 'other/old.txt', 'nogit', 'dash/old.txt']) {
        assert.ok(existsSync(path.join(mirrors, kept)), kept);
    }
    assert.match(bridge.log('gh.log'), /repos\/stevehetzl\/old/);
    assert.doesNotMatch(bridge.log('gh.log'), /repos\/(stevehetzl|someone)\/(linked|other|nogit|dash)/);
});

test('a repo made again lists no chat about the earlier one on its tickets, and keeps them all', async t => {
    const made = '2026-12-10T00:00:00Z';
    const chat = (id, at, text) => ({
        id,
        title: text,
        created_at: at,
        updated_at: at,
        session_id: null,
        turns: [{ role: 'you', text, at }]
    });
    const old = chat('3a54b24a-3677-47b2-a1a2-806436cd3643', '2026-12-01T00:00:00.000Z', `Fix ${DOCKET}#1`);
    old.created_tickets = [`${DOCKET}#2`];
    const fresh = chat('5c1f0d9e-8b7a-4f3c-9d2e-1a0b4c6d8e90', '2026-12-11T00:00:00.000Z', `Plan ${DOCKET}#1`);
    const bridge = await start_bridge(t, {}, dir => {
        write_json(dir, 'list.json', [{ nameWithOwner: DOCKET, createdAt: made }]);
        mkdirSync(path.join(dir, 'conversations'));
        for (const c of [old, fresh]) write_json(path.join(dir, 'conversations'), `${c.id}.json`, c);
    });
    bridge.release('clone-docket');
    await until(async () => (await bridge.health()).repos.includes(DOCKET), 'docket in the list');
    const { conversations } = await bridge.get('/conversations');
    assert.deepEqual(
        conversations.map(c => [c.id, c.tickets]),
        [
            [fresh.id, [`${DOCKET}#1`]],
            [old.id, []]
        ]
    );
    // The history keeps the old chat whole
    assert.deepEqual(await bridge.get(`/conversations/${old.id}`), old);
});

test('with BRIDGE_REPOS set, nothing is looked up or deleted', async t => {
    const bridge = await start_bridge(t, { BRIDGE_REPOS: 'me/app=/nowhere', STUB_GH: gh_output(DOCKET) }, dir => {
        leave_clone(path.join(dir, 'mirrors', 'old'), 'stevehetzl/old');
        write_json(dir, 'answers.json', { old: 404 });
    });
    await pause(300);
    assert.ok(existsSync(path.join(bridge.dir, 'mirrors', 'old', 'old.txt')));
    assert.deepEqual((await bridge.health()).repos, ['me/app']);
    assert.equal(bridge.log('gh.log'), '');
    assert.equal(bridge.log('git.log'), '');
});
