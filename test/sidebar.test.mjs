import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    HOME,
    SECTIONS,
    SIDEBAR_ATTR,
    SIDEBAR_KEY,
    parse_collapsed,
    save_collapsed,
    section_of,
    sidebar_script
} from '../lib/sidebar.mjs';

test('HOME is Chat, the first section', () => {
    assert.equal(HOME, '/chat');
    assert.equal(HOME, SECTIONS[0].href);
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

test('SECTIONS: every one in order, with a lock on Chat and Library, and Docs keeps /about', () => {
    assert.deepEqual(
        SECTIONS.map(s => [s.label, s.href]),
        [
            ['Chat', '/chat'],
            ['Evals', '/evals'],
            ['Work', '/boards'],
            ['Runs', '/runs'],
            ['Library', '/library'],
            ['Docs', '/about'],
            ['Settings', '/settings'],
            ['Admin', '/admin']
        ]
    );
    assert.deepEqual(
        SECTIONS.filter(s => s.locked).map(s => s.key),
        ['chat', 'library']
    );
});

test('section_of: /runs is Runs, a project’s own Runs tab stays Evals', () => {
    assert.equal(section_of('/runs'), 'runs');
    assert.equal(section_of('/runs?status=failed'), 'runs');
    assert.equal(section_of('/evals/invokedb/runs'), 'evals');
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
