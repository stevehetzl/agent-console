import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    OWNER_ATTR,
    OWNER_COOKIE,
    SECTIONS,
    SIDEBAR_ATTR,
    SIDEBAR_KEY,
    home_path,
    owner_cookie,
    parse_collapsed,
    save_collapsed,
    section_of,
    sidebar_script
} from '../lib/sidebar.mjs';
import {
    MIN_SECRET_LENGTH,
    SESSION_SECONDS,
    auth_config,
    open_session,
    seal_session
} from '../lib/auth.mjs';

// What `session()` reads: the session cookie, opened with the sign-in settings
const config = auth_config({
    GITHUB_CLIENT_ID: 'id',
    GITHUB_CLIENT_SECRET: 'made-up',
    AUTH_SECRET: 'x'.repeat(MIN_SECRET_LENGTH)
});
const NOW = Date.UTC(2026, 11, 26);
const sealed = () => seal_session({ login: config.owner, token: 'made-up' }, config.secret, NOW);

test('home_path: the signed-in owner gets Chat', async () => {
    assert.equal(home_path(await open_session(await sealed(), config, NOW)), '/chat');
});

test('home_path: a visitor gets Evals, as does everyone without sign-in set up', async () => {
    assert.equal(home_path(await open_session(undefined, config, NOW)), '/evals');
    assert.equal(home_path(await open_session('v1.made.up', config, NOW)), '/evals');
    assert.equal(home_path(await open_session(await sealed(), null, NOW)), '/evals');
});

test('home_path: an expired session gets Evals', async () => {
    const later = NOW + SESSION_SECONDS * 1000;
    assert.equal(home_path(await open_session(await sealed(), config, later)), '/evals');
});

test('section_of: each section and the pages under it', () => {
    assert.equal(section_of('/evals'), 'evals');
    assert.equal(section_of('/evals/invokedb'), 'evals');
    assert.equal(section_of('/evals/invokedb/runs/123'), 'evals');
    assert.equal(section_of('/'), null); // only redirects (#267)
    assert.equal(section_of('/boards'), 'work');
    assert.equal(section_of('/boards/agent-console/222'), 'work');
    assert.equal(section_of('/about'), 'about');
    assert.equal(section_of('/settings'), 'settings');
    assert.equal(section_of('/admin'), 'admin');
    assert.equal(section_of('/chat'), 'chat');
    assert.equal(section_of('/chat?c=abc'), 'chat');
    assert.equal(section_of('/library?doc=a.md'), 'library');
    assert.equal(section_of('/chatx'), null);
});

test('section_of: a query or hash is ignored; a lookalike or unknown path is none', () => {
    assert.equal(section_of('/boards?done=2'), 'work');
    assert.equal(section_of('/evals#x'), 'evals');
    assert.equal(section_of('/boardsx'), null);
    assert.equal(section_of('/evalsfoo/bar'), null);
    assert.equal(section_of('/auth/login'), null);
    assert.equal(section_of(''), null);
    assert.equal(section_of(null), null);
    assert.equal(section_of(undefined), null);
});

test('SECTIONS for the owner: Chat, Evals, Work, Runs, Library, Settings, Docs, Admin', () => {
    assert.deepEqual(
        SECTIONS.map(s => s.label),
        ['Chat', 'Evals', 'Work', 'Runs', 'Library', 'Settings', 'Docs', 'Admin']
    );
    assert.deepEqual(
        SECTIONS.filter(s => s.owner).map(s => s.key),
        ['chat', 'library', 'admin']
    );
});

test('section_of: /runs is Runs, a project’s own Runs tab stays Evals', () => {
    assert.equal(section_of('/runs'), 'runs');
    assert.equal(section_of('/runs?status=failed'), 'runs');
    assert.equal(section_of('/evals/invokedb/runs'), 'evals');
});

test('SECTIONS for everyone else: Evals, Work, Runs, Settings, Docs, and Docs keeps /about', () => {
    assert.deepEqual(
        SECTIONS.filter(s => !s.owner).map(s => [s.label, s.href]),
        [
            ['Evals', '/evals'],
            ['Work', '/boards'],
            ['Runs', '/runs'],
            ['Settings', '/settings'],
            ['Docs', '/about']
        ]
    );
});

test('owner_cookie: sets the hint for a while, or clears it', () => {
    assert.equal(owner_cookie(true, 60), `${OWNER_COOKIE}=1; Path=/; Max-Age=60; SameSite=Lax; Secure`);
    assert.equal(owner_cookie(false), `${OWNER_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax; Secure`);
    assert.match(owner_cookie(false, 60), /Max-Age=0/);
});

test('sidebar_script marks the owner’s hint, and only that exact cookie', () => {
    const run = cookie => {
        const attrs = {};
        const fn = new Function('localStorage', 'document', sidebar_script());
        fn(
            // Storage that refuses doesn't stop the hint
            {
                getItem: () => {
                    throw new Error('no');
                }
            },
            { cookie, documentElement: { setAttribute: (k, v) => (attrs[k] = v) } }
        );
        return OWNER_ATTR in attrs;
    };
    assert.equal(run(`${OWNER_COOKIE}=1`), true);
    assert.equal(run(`a=b; ${OWNER_COOKIE}=1; c=d`), true);
    assert.equal(run(''), false);
    assert.equal(run(`${OWNER_COOKIE}=`), false);
    assert.equal(run(`${OWNER_COOKIE}=10`), false);
    assert.equal(run(`x-${OWNER_COOKIE}=1`), false);
    assert.equal(run(undefined), false);
});

test('parse_collapsed: only "1" is collapsed', () => {
    assert.equal(parse_collapsed('1'), true);
    assert.equal(parse_collapsed('0'), false);
    assert.equal(parse_collapsed(null), false);
    assert.equal(parse_collapsed(undefined), false);
    assert.equal(parse_collapsed(''), false);
    assert.equal(parse_collapsed('true'), false);
});

test('save_collapsed round-trips through parse_collapsed', () => {
    assert.equal(parse_collapsed(save_collapsed(true)), true);
    assert.equal(parse_collapsed(save_collapsed(false)), false);
});

test('sidebar_script reads the key and sets the attribute, guarded', () => {
    const s = sidebar_script();
    assert.ok(s.includes(JSON.stringify(SIDEBAR_KEY)));
    assert.ok(s.includes(JSON.stringify(SIDEBAR_ATTR)));
    assert.ok(s.startsWith('try{'));
    // It runs: with storage saying collapsed, it marks the root
    const attrs = {};
    const fn = new Function('localStorage', 'document', s);
    fn({ getItem: () => '1' }, { documentElement: { setAttribute: (k, v) => (attrs[k] = v) } });
    assert.equal(attrs[SIDEBAR_ATTR], 'collapsed');
    // Storage that throws leaves it alone
    const none = {};
    fn(
        {
            getItem: () => {
                throw new Error('no');
            }
        },
        { documentElement: { setAttribute: (k, v) => (none[k] = v) } }
    );
    assert.deepEqual(none, {});
});
