import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { edit_store, in_time, saved_words } from '../full/edits.mjs';
import { change_env, is_env, read_env } from '../full/env-file.mjs';
import { EDIT as PAGE_EDIT, step, summary } from '../full/page/steps.js';
import { EDIT, ask_for_edit, read_edit } from '../full/runner/edit.mjs';
import { read_message } from '../full/runner/messages.mjs';

const ENV_FILE = `# Keys
FOO=one # the first
export BAR="two words"
EMPTY=
NOTE= # later
KEY='-----BEGIN
abc=
-----END'

LAST=three`;

test('a .env file is known by its name', () => {
    for (const yes of ['.env', '.env.local', '.env.worker', 'stripe.env']) assert.ok(is_env(yes), yes);
    for (const no of ['env.md', 'notes.txt', '.environment', 'values.sh']) assert.ok(!is_env(no), no);
});

test('its names are read, and not what looks like one within a value', () => {
    assert.deepEqual([...read_env(ENV_FILE)], [['FOO', 'one'], ['BAR', 'two words'], ['EMPTY', ''], ['NOTE', ''], ['KEY', '-----BEGIN\nabc=\n-----END'], ['LAST', 'three']]);
    // The last one counts
    assert.equal(read_env('A=1\nA=2').get('A'), '2');
    assert.equal(read_env('A=b#c\r\nB=2 # x\r\n').get('A'), 'b#c');
    assert.equal(read_env('A=b#c\r\nB=2 # x\r\n').get('B'), '2');
    // A quote that never closes is a value of one line
    assert.deepEqual([...read_env('A="b\nC=d')], [['A', '"b'], ['C', 'd']]);
});

test('only what changes is written: comments, order, quotes and line ends stay', () => {
    const { text, changed, added } = change_env(ENV_FILE, { FOO: 'uno', BAR: 'dos', NOTE: 'x', LAST: 'three', NEW: 'four' });
    assert.equal(text, ENV_FILE.replace('one #', 'uno #').replace('two words', 'dos').replace('NOTE= #', 'NOTE=x #') + '\nNEW=four\n');
    assert.deepEqual([changed, added], [['FOO', 'BAR', 'NOTE'], ['NEW']]);
    assert.equal(change_env('A=1\r\nB=2\r\n', { A: '3', C: '4' }).text, 'A=3\r\nB=2\r\nC=4\r\n');
    assert.equal(change_env('A=1\nA=2\n', { A: '3' }).text, 'A=1\nA=3\n');
    assert.equal(change_env('', { A: '1' }).text, 'A=1\n');
});

test('a value is quoted where it has to be', () => {
    const made = (value, before = 'A=x') => change_env(before, { A: value }).text;
    assert.equal(made(' sk-ant_1/2+3==\n'), 'A=sk-ant_1/2+3==');
    assert.equal(made('postgres://u:p@h/d?a=1&b=2'), "A='postgres://u:p@h/d?a=1&b=2'");
    assert.equal(made('a $b #c'), "A='a $b #c'");
    assert.equal(made("it's here"), 'A="it\'s here"');
    assert.equal(made('a$b', 'A="x"'), "A='a$b'");
    assert.equal(made('c\\nd', 'A="a\\nb"'), 'A="c\\nd"');
    assert.equal(made('one\ntwo'), "A='one\ntwo'");
    assert.equal(made(''), 'A=');
});

test('what can’t be written is refused, without saying the value', () => {
    for (const [name, value] of [['A', `s3cret' "$x`], ['A', 's3cret\0'], ['A', 5], ['A B', 's3cret'], ['A\nB', 's3cret'], ['', 's3cret']]) {
        assert.throws(() => change_env('A=1', { [name]: value }), e => !e.message.includes('s3cret'));
    }
});

/** The projects `web`, `invoke-db` and the usual folder, a worktree of `web`, and the secrets folder. */
function place() {
    const at = realpathSync(mkdtempSync(path.join(tmpdir(), 'full-edit-')));
    const put = (name, text, mode = 0o600) => {
        const file = path.join(at, name);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, text);
        chmodSync(file, mode);
        return file;
    };
    for (const name of ['usual', 'web', 'invoke-db']) {
        mkdirSync(path.join(at, 'dev', name), { recursive: true });
        execFileSync('git', ['init', '-q', path.join(at, 'dev', name)]);
    }
    put('dev/web-12/.git', 'gitdir: x');
    for (const name of ['web', 'invoke-db']) put(`dev/${name}/.gitignore`, '.env*\n');
    const data = path.join(at, 'data');
    const store = edit_store(data, { cwd: path.join(at, 'dev/usual'), secrets: path.join(at, 'secret') });
    const read = name => readFileSync(path.join(at, name), 'utf8');
    return { at, put, read, store };
}

test('only a file in a project or its secrets folder, links followed', async () => {
    const { at, put, store } = place();
    const ok = put('dev/web/.env.local', 'A=1');
    assert.equal((await store.add(ok)).file, 'web/.env.local');
    symlinkSync(put('elsewhere/x', 'A=1'), path.join(at, 'dev/web/.env.link'));
    for (const bad of [
        'dev/web/.env.local',
        path.join(at, 'dev/web/none'),
        path.join(at, 'dev/web'),
        path.join(at, 'dev/web/.env.link'),
        put('dev/web-12/.env', 'A=1'),
        put('dev/web/.git/hooks/x', 'x'),
        (put('dev/web/.claude/worktrees/y/.git', 'gitdir: x'), put('dev/web/.claude/worktrees/y/.env', 'A=1')),
        put('dev/web/deploy/prod.env', 'A=1'),
        put('dev/web/.env.production', 'A=1'),
        put('secret/invokedb/deploy/prod-2026.11.26.env', 'A=1'),
        put('secret/invokedb/home/.ssh/key', 'x'),
        put('secret/README', 'x'),
        put('dev/web/a.bin', 'a\0b'),
        put('dev/web/big.txt', 'x'.repeat(300_000)),
        put('elsewhere/y', 'x'),
        undefined
    ]) {
        await assert.rejects(store.add(bad), Error, String(bad));
    }
    assert.equal((await store.add(put('dev/web/product.md', 'x'))).file, 'web/product.md');
});

test('the card’s file is looked at again each time', async () => {
    const { at, put, store } = place();
    const where = put('dev/web/.env.local', 'A=1');
    const { id } = await store.add(where);
    rmSync(where);
    symlinkSync(put('elsewhere/x', 'A=s3cret'), where);
    await assert.rejects(store.read(id), /Only a file/);
    for (const odd of ['', '../x', undefined, '00000000-0000-0000-0000-000000000000']) await assert.rejects(async () => store.read(odd), /too old/);
    store.sweep(Date.now() + 31 * 24 * 60 * 60_000);
    assert.deepEqual(readdirSync(path.join(at, 'data/edits')), []);
});

test('a refused file isn’t reached through a link from the other one', async () => {
    const { at, put, read, store } = place();
    const link = (from, to) => {
        rmSync(path.join(at, from), { force: true });
        symlinkSync(path.join(at, to), path.join(at, from));
    };
    const original = put('secret/web/.env', 'A=1');
    for (const target of ['dev/web/.env.production', 'dev/web/deploy/prod.env', 'dev/web/.git/x']) {
        put(target, 'A=old');
        link('dev/web/.env', target);
        await assert.rejects(store.add(original), /^Error: Not a/, target);
        assert.equal(read(target), 'A=old');
    }
    const local = put('dev/invoke-db/.env', 'A=1');
    for (const target of ['secret/invokedb/deploy/prod.env', 'secret/invokedb/home/.ssh/key', 'secret/web/.env']) {
        put(target, 'A=old');
        link('secret/invokedb/.env', target);
        await assert.rejects(store.add(local), Error, target);
    }
});

test('a .env file git no longer ignores isn’t opened or saved', async () => {
    const { put, read, store } = place();
    const { id } = await store.add(put('dev/web/.env', 'A=1\n'));
    const { version } = await store.read(id);
    put('dev/web/.gitignore', '');
    for (const step of [() => store.read(id), () => store.value(id, 'A', version), () => store.save(id, { version, changes: { A: 's3cret' } })]) await assert.rejects(step, /Git doesn’t ignore/);
    assert.equal(read('dev/web/.env'), 'A=1\n');
});

test('a .env file: names first, a value when asked, and a save in both places with their modes', async () => {
    const { at, put, read, store } = place();
    const local = put('dev/invoke-db/.env', 'A=1\nONLY=here\n', 0o644);
    put('secret/invokedb/.env', '# mine\nA=1\nB="2"\n');
    const { id } = await store.add(local);
    const opened = await store.read(id);
    assert.deepEqual(opened.names, [{ name: 'A', empty: false }, { name: 'B', empty: false }, { name: 'ONLY', empty: false }]);
    assert.deepEqual(await store.value(id, 'ONLY', opened.version), { value: 'here' });
    assert.deepEqual([opened.kind, opened.file, opened.original, opened.copies, opened.differ], ['env', 'invoke-db/.env', true, 2, ['B', 'ONLY']]);
    assert.deepEqual(await store.value(id, 'B', opened.version), { value: '2' });
    assert.deepEqual(await store.save(id, { version: opened.version, changes: { B: 's3cret', NEW: 'x' } }), { saved: true, file: 'invoke-db/.env', changed: ['B'], added: ['NEW'] });
    assert.equal(read('secret/invokedb/.env'), '# mine\nA=1\nB="s3cret"\nNEW=x\n');
    // What only the copy has is still there
    assert.equal(read('dev/invoke-db/.env'), 'A=1\nONLY=here\nB=s3cret\nNEW=x\n');
    assert.equal(statSync(local).mode & 0o777, 0o644);
    assert.equal(statSync(path.join(at, 'secret/invokedb/.env')).mode & 0o777, 0o600);
    // Nothing half written is left
    for (const folder of ['dev/invoke-db', 'secret/invokedb', 'data/edits']) assert.ok(!readdirSync(path.join(at, folder)).some(n => n.endsWith('.half')));
    // It changed since it was opened
    assert.deepEqual(await store.save(id, { version: opened.version, changes: { A: '9' } }), { stale: true });
    assert.deepEqual(await store.value(id, 'A', opened.version), { stale: true });
    assert.match(read('dev/invoke-db/.env'), /^A=1\n/);
});

test('from the secrets folder, or through an old link to it, it’s the same file', async () => {
    const { at, put, store } = place();
    const original = put('secret/web/.env', 'A=1\n');
    symlinkSync(original, path.join(at, 'dev/web/.env'));
    for (const where of [original, path.join(at, 'dev/web/.env')]) {
        const { id, file } = await store.add(where);
        assert.equal(file, 'web/.env');
        const { version, copies } = await store.read(id);
        assert.equal(copies, 1);
        assert.equal((await store.save(id, { version, changes: { A: String(where.length) } })).saved, true);
    }
    // No copy is made where the project has none
    const alone = put('secret/invokedb/stripe.env', 'A=1\n');
    const { id } = await store.add(alone);
    const { version } = await store.read(id);
    await store.save(id, { version, changes: { A: '2' } });
    assert.ok(!readdirSync(path.join(at, 'dev/invoke-db')).includes('stripe.env'));
});

test('another text file: whole, with its line ends', async () => {
    const { put, read, store } = place();
    const { id } = await store.add(put('dev/web/a.txt', 'one\r\ntwo\r\n'));
    const { kind, version } = await store.read(id);
    assert.equal(kind, 'text');
    assert.deepEqual(await store.save(id, { version, text: 'one\ntwo\n' }), { saved: false });
    assert.deepEqual(await store.save(id, { version, text: 'one\n2\n' }), { saved: true, file: 'web/a.txt', changed: [], added: [] });
    assert.equal(read('dev/web/a.txt'), 'one\r\n2\r\n');
    await assert.rejects(store.save(id, { version: (await store.read(id)).version }), /Nothing/);
    const mixed = await store.add(put('dev/web/b.txt', 'one\r\ntwo\nthree'));
    await assert.rejects(store.read(mixed.id), /different ways/);
    put('secret/web/c.txt', 'x');
    const differs = await store.add(put('dev/web/c.txt', 'y'));
    await assert.rejects(store.read(differs.id), /differ/);
});

test('the original is saved and the copy isn’t: it says so', async t => {
    const { at, put, read, store } = place();
    put('secret/web/.env', 'A=1\n');
    const local = put('dev/web/.env', 'A=1\n');
    const { id } = await store.add(local);
    const { version } = await store.read(id);
    chmodSync(path.join(at, 'dev/web'), 0o500);
    t.after(() => chmodSync(path.join(at, 'dev/web'), 0o700));
    const done = await store.save(id, { version, changes: { A: '2' } });
    assert.match(done.problem, /original is saved/);
    assert.deepEqual([read('secret/web/.env'), read('dev/web/.env')], ['A=2\n', 'A=1\n']);
});

test('Claude’s tool makes a card, and is told nothing of the file', async () => {
    const { put, store } = place();
    const where = put('dev/web/.env.local', 'A=s3cret');
    const said = await ask_for_edit({ path: where, names: ['A', 'NEW', 'A'], note: ' From the dashboard ' }, store);
    assert.ok(!said.includes('s3cret'));
    const { id, ...card } = read_edit(said);
    assert.deepEqual(card, { file: 'web/.env.local', names: ['A', 'NEW'], line: null, note: 'From the dashboard' });
    assert.equal((await store.read(id)).file, 'web/.env.local');
    await assert.rejects(ask_for_edit({ path: where, names: ['not a name'] }, store), /NAME=value/);
    await assert.rejects(ask_for_edit({ path: put('dev/web/a.txt', 'x'), names: ['A'] }, store), /give a line/);
    await assert.rejects(ask_for_edit({ path: put('dev/usual/.env', 'A=1') }, store), /Git doesn’t ignore/);

    const call = { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name: EDIT, input: { path: where, note: 'x' } }] } };
    assert.deepEqual(read_message(call), [{ kind: 'tool', id: 't', name: EDIT, about: where }]);
    const result = (content, more) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't', content, ...more }] } });
    assert.deepEqual(read_message(result(said))[1], { kind: 'edit', tool: 't', id, ...card });
    for (const odd of [result(said, { is_error: true }), result(said.slice(0, -1)), result('ls')]) assert.deepEqual(read_message(odd).map(i => i.kind), ['tool_done']);
    assert.equal(PAGE_EDIT, EDIT);
    assert.deepEqual(step(EDIT, where), { verb: 'Asked you to edit', what: '.env.local' });
    assert.equal(summary(['Read', EDIT]), 'Read 1 file, asked for 1 edit');
});

test('what Claude is told of a save: names, never a value', () => {
    assert.equal(saved_words({ file: 'web/.env', changed: ['A', 'B'], added: ['C'] }), 'I saved web/.env. Changed: A, B. Added: C.');
    assert.equal(saved_words({ file: 'web/a.txt', changed: [], added: [] }), 'I saved web/a.txt.');
    assert.equal(saved_words({ file: 'web/.env', changed: ['A'], added: [], problem: 'The copy isn’t.' }), 'I saved web/.env. Changed: A. The copy isn’t.');
});

test('a folder that doesn’t answer isn’t waited for', async () => {
    await assert.rejects(in_time(new Promise(() => {}), 5), /in time/);
    assert.equal(await in_time(Promise.resolve(1), 1000), 1);
});
