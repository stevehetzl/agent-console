import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { context_meter } from '../full/page/context.js';
import { tokens } from '../full/page/highlight.js';
import { parse } from '../full/page/markdown.js';
import { effort_choices, pick_words, with_model } from '../full/page/model-words.js';
import { counts, leaving, running_rows, still_running } from '../full/page/runs.js';
import { ago, step, summary } from '../full/page/steps.js';
import { chats_about, theirs_to_open, with_ticket } from '../full/page/words.js';

test('steps in few words', () => {
    assert.equal(summary(['Read', 'Bash', 'Read', 'Read']), 'Read 3 files, ran 1 command');
    assert.equal(summary(['mcp__claude-in-chrome__navigate', 'mcp__claude-in-chrome__find', 'Odd']), 'Used Chrome 2 times, used Odd');
    assert.equal(summary(['constructor']), 'Used constructor');
    assert.deepEqual(step('Read', '/a/b/c.txt'), { verb: 'Read', what: 'c.txt' });
    assert.deepEqual(step('Bash', 'ls a/b'), { verb: 'Ran', what: 'ls a/b' });
    assert.deepEqual(step('mcp__claude-in-chrome__tabs_context_mcp', '{}'), { verb: 'Chrome', what: 'tabs context mcp' });
});

test('colours for code never change the code', () => {
    const code = '// a "note"\nconst x = `a${1}`; let s = "un\nfinished /* open';
    for (const lang of ['js', 'sh', 'sql', 'diff', 'odd', undefined]) {
        assert.equal(tokens(code, lang).map(t => t.text ?? t).join(''), code, lang);
    }
    assert.deepEqual(tokens('const a = 1', 'js'), [{ kind: 'keyword', text: 'const' }, ' a = ', { kind: 'number', text: '1' }]);
    assert.deepEqual(tokens('echo $# # hi', 'sh').at(-1), { kind: 'comment', text: '# hi' });
    assert.ok(!tokens('curl http://x/#; rm -rf y', 'sh').some(t => t.kind === 'comment'));
    assert.deepEqual(tokens('+a\n b\n-c', 'diff').map(t => t.kind), ['added', undefined, 'removed']);
    assert.equal(tokens('select 1', 'sql')[0].kind, 'keyword');
    // It's drawn again with each piece of a reply: nothing may take long
    const start = performance.now();
    for (const odd of ['"', "'\\", '`', '/*', '/', '#', 'a', '1.']) for (const lang of ['js', 'sh', 'sql']) tokens(odd.repeat(15_000), lang);
    assert.ok(performance.now() - start < 2000);
    assert.equal(parse('```js\nx\n```')[0].lang, 'js');
});

test('what runs: who waits first, idle last, and what a closed tab leaves', () => {
    const chat = (id, live, more) => ({ id, title: id, projects: [], working: false, waiting: false, live: live && { replying: false, since: 1, tasks: [], ...live }, ...more });
    const task = { id: 't', about: 'x', at: 1 };
    const chats = [chat('idle', {}), chat('tasks', { tasks: [task] }), chat('gone', null), chat('replying', { replying: true, tasks: [task, task] }), chat('asks', { replying: true }, { waiting: true })];
    assert.deepEqual(running_rows(chats).map(r => [r.id, r.state]), [['asks', 'waiting'], ['replying', 'working'], ['tasks', 'tasks'], ['idle', 'idle']]);
    assert.deepEqual(counts(chats), { running: 3, waiting: 1 });
    assert.deepEqual(counts([{ id: 'old', old: true }]), { running: 0, waiting: 0 });
    assert.equal(still_running(chats[1]), 'Still running in “tasks”: 1 background task.');
    assert.equal(still_running(chats[3]), 'Still running in “replying”: Claude’s reply and 2 background tasks.');
    for (const c of [chats[0], chats[2], undefined]) assert.equal(still_running(c), null);
    // After /close: never one at work, one without a session, or one opened again
    const closed = new Set(['idle', 'tasks', 'gone', 'replying', 'asks', 'not-listed-yet']);
    assert.deepEqual(leaving(chats, closed, ['tasks']), { idle: ['idle'], wait: ['replying', 'asks', 'not-listed-yet'] });
    assert.deepEqual(leaving(chats, closed, ['idle', 'not-listed-yet']), { idle: [], wait: ['tasks', 'replying', 'asks'] });
    assert.deepEqual(leaving(chats, new Set(), []), { idle: [], wait: [] });
});

test('how full the context is: the fill stays in the track, the words keep the number', () => {
    const drawn = [0, 1, 49, 50, 79, 80, 100, 120].map(percent => {
        const { fill, level, words } = context_meter(percent);
        return [fill, level, words];
    });
    assert.deepEqual(drawn, [
        [0, 'low', '0% context'],
        [1, 'low', '1% context'],
        [49, 'low', '49% context'],
        [50, 'mid', '50% context'],
        [79, 'mid', '79% context'],
        [80, 'high', '80% context'],
        [100, 'high', '100% context'],
        [100, 'high', '120% context']
    ]);
    assert.equal(context_meter(null), null);
});

test('how long ago', () => {
    const m = 60_000;
    assert.deepEqual([0, 5 * m, 90 * m, 50 * 60 * m].map(t => ago(0, t)), ['now', '5m', '1h', '2d']);
});

test('the page: every script is served, and every icon and id it names is there', () => {
    const at = name => new URL(`../full/${name}`, import.meta.url);
    const gate = readFileSync(at('gate.mjs'), 'utf8');
    const html = readFileSync(at('page/index.html'), 'utf8');
    for (const name of readdirSync(at('page')).filter(n => n.endsWith('.js'))) {
        assert.match(gate, new RegExp(`['/]${name.slice(0, -3)}['.]`), name);
        const code = readFileSync(at(`page/${name}`), 'utf8');
        for (const [, i] of code.matchAll(/\bicon\('([\w-]+)'\)/g)) assert.ok(html.includes(`id="i-${i}"`), i);
        if (name === 'chat.js') for (const [, id] of code.matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(html.includes(`id="${id}"`), id);
    }
    const own = { running: 'running-page', settings: 'settings' };
    const pages = Object.entries(own).map(([page, script]) => {
        const e = readFileSync(at(`page/${page}.html`), 'utf8');
        for (const [, id] of readFileSync(at(`page/${script}.js`), 'utf8').matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(e.includes(`id="${id}"`), id);
        return e;
    });
    // The CSP refuses them
    for (const page of [html, ...pages]) assert.ok(!/ style="| on\w+="|<style/.test(page));
});

test('the model picker: its words, a model’s own efforts, and what another model keeps', () => {
    const list = { models: [{ id: 'big', name: 'Big 2', efforts: ['low', 'xhigh'] }, { id: 'small', name: 'Small 1', efforts: ['low'] }], usual: { id: 'big-2', name: 'Big 2', efforts: ['low', 'xhigh'], effort: 'xhigh' } };
    const none = { model: null, effort: null };
    assert.equal(pick_words(null, none), 'Default model');
    assert.equal(pick_words(list, none), 'Big 2');
    assert.equal(pick_words(list, { model: 'small', effort: 'low' }), 'Small 1 · Low');
    // One that is gone still says what it was
    assert.equal(pick_words(list, { model: 'gone', effort: null }), 'gone');
    assert.deepEqual(effort_choices(list, null).map(e => e.words), ['Default (extra high)', 'Low', 'Extra high']);
    assert.deepEqual(effort_choices(list, 'small').map(e => e.words), ['Default', 'Low']);
    assert.deepEqual(with_model(list, { model: 'big', effort: 'low' }, 'small'), { model: 'small', effort: 'low' });
    assert.deepEqual(with_model(list, { model: 'big', effort: 'xhigh' }, 'small'), { model: 'small', effort: null });
});

test('a ticket’s Chats: only the chats about it, and a new one always names it', () => {
    const chats = [{ id: 'a', tickets: ['me/app#12'] }, { id: 'b', tickets: [] }, { id: 'c', tickets: ['me/app#1', 'me/app#12'] }, { id: 'd', tickets: ['me/app#123'] }];
    assert.deepEqual(chats_about(chats, 'me/app#12').map(c => c.id), ['a', 'c']);
    assert.equal(chats_about(chats, null), chats);
    assert.equal(with_ticket('Me/app#12 why?', 'Me/app#12'), 'Me/app#12 why?');
    assert.equal(with_ticket('see https://github.com/me/app/issues/12', 'Me/app#12'), 'see https://github.com/me/app/issues/12');
    assert.equal(with_ticket('why?', 'Me/app#12'), 'Me/app#12 why?');
    assert.equal(with_ticket('not me/app#123', 'Me/app#12'), 'Me/app#12 not me/app#123');
    assert.equal(with_ticket('/review', 'Me/app#12'), '/review Me/app#12');
    assert.equal(with_ticket('', 'Me/app#12'), 'Me/app#12');
});

test('a ticket’s Chats: which open by themselves', () => {
    const chat = (id, more) => ({ id, tickets: ['me/app#12'], ...more });
    const chats = [chat('old', { old: true }), { id: 'other', tickets: [] }, ...['1', '2', '3', '4', '5', '6'].map(id => chat(id))];
    // The same few at each first look, open already or not
    assert.deepEqual(theirs_to_open(chats, 'me/app#12', null), ['1', '2', '3', '4']);
    assert.deepEqual(theirs_to_open(chats, 'me/app#12', chats), []);
    // New, or about the ticket only since
    const now = [chat('7'), ...chats.map(c => (c.id === 'other' ? chat('other') : c))];
    assert.deepEqual(theirs_to_open(now, 'me/app#12', chats), ['7', 'other']);
});
