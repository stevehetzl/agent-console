import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { put_in, take_out, tickets_in, with_projects, word_at } from '../full/page/words.js';
import { fitting, read_commands } from '../full/runner/commands.mjs';
import { finder } from '../full/runner/find.mjs';

test('a ticket or file being typed: at a word’s start only, up to the caret', () => {
    const at = (text, caret = text.length) => word_at(text, caret);
    assert.deepEqual(at('see #12'), { sign: '#', words: '12', start: 4, end: 7 });
    assert.deepEqual(at('(@lib/a.mjs) x', 6), { sign: '@', words: 'lib/', start: 1, end: 12 });
    for (const none of ['a#1', 'me@x.com', '# Title', '##', 'o/r#12', '#12 ', '']) assert.equal(at(none), null, none);
    assert.equal(at('#1#2', 2), null);

    assert.deepEqual(put_in('see #12 now', at('see #12 now', 6), 'o/r#12'), { text: 'see o/r#12 now', caret: 11 });
    assert.deepEqual(put_in('@re', at('@re'), 'README.md'), { text: 'README.md ', caret: 10 });
    // A project was picked: its file comes next, right after
    assert.deepEqual(put_in('@ot', at('@ot'), '@other/', true), { text: '@other/', caret: 7 });
});

test('a command being typed: only as the message’s first word', () => {
    assert.deepEqual(word_at('/', 1), { sign: '/', words: '', start: 0, end: 1 });
    assert.deepEqual(word_at('/code-review 12', 3), { sign: '/', words: 'co', start: 0, end: 3 });
    for (const [text, caret] of [['/clear ', 7], [' /clear', 7], ['see /clear', 10], ['/Users/me', 9], ['/x', 0]]) assert.equal(word_at(text, caret), null, text);
    // Typed before what the page put in the box: that stays
    for (const filled of ['o/r#12 ', 'README.md ', '"my notes.md" ', 'fix the bug']) {
        const at = word_at(`/co${filled}`, 3);
        assert.deepEqual(at, { sign: '/', words: 'co', start: 0, end: 3 }, filled);
        assert.equal(put_in(`/co${filled}`, at, '/code-review').text, `/code-review ${filled}`);
    }
    // The caret moved back into a command: its own end isn't left over
    assert.equal(put_in('/code-rev 12', word_at('/code-rev 12', 3), '/code-review').text, '/code-review 12');
    // What comes after a command still finds tickets
    assert.equal(word_at('/code-review #12', 16).sign, '#');
    assert.deepEqual(put_in('/co', word_at('/co', 3), '/code-review'), { text: '/code-review ', caret: 13 });
});

test('the commands a / finds', async () => {
    const row = (name, more = {}) => ({ name, description: `${name} it\nmore`, argumentHint: '', ...more });
    const rows = [row('review', { aliases: ['check'], menuDescription: 'Short' }), row('color'), row('__inner'), row('old', { description: '(removed) Ask' }), row('big-view'), row('clear', { aliases: ['new'] })];
    const all = read_commands(rows);
    assert.deepEqual(all.map(c => [c.name, c.about]), [['clear', 'Start a new chat'], ['close', 'Close this tab and take the chat off Running. The chat stays.'], ['review', 'Short'], ['big-view', 'big-view it']]);
    const names = words => fitting(all, words).map(c => c.label);
    assert.deepEqual(names(''), ['/clear', '/close', '/review', '/big-view']);
    // The page's own keep their order, whatever Claude Code's is
    assert.deepEqual(read_commands([row('model'), row('clear')]).map(c => c.name), ['clear', 'close', 'model']);
    // A part's start goes before the middle of one
    assert.deepEqual(names('VIEW'), ['/big-view', '/review']);
    assert.deepEqual(names('nothing'), []);
    assert.deepEqual(fitting(all, 'new'), [{ put: '/clear', label: '/clear', about: 'Start a new chat', whole: true }]);

    const asked = [];
    const { find } = finder({ folders: () => new Map([['app', '/dev/app']]), commands: async where => (asked.push(where), all) });
    assert.equal((await find('/', 'rev', 'app'))[0].put, '/review');
    await find('/', 'r', 'app');
    assert.deepEqual(asked, ['/dev/app']);
    await assert.rejects(find('/', '', 'elsewhere'), /no such project/);
    const broken = finder({ folders: () => new Map([['app', '/dev/app']]), commands: async () => Promise.reject(new Error('x')) });
    await assert.rejects(broken.find('/', '', 'app'), /didn’t say/);
});

test('a project picked after an @: its word goes, and only one space stays', () => {
    const out = (text, caret = text.length) => take_out(text, word_at(text, caret));
    assert.deepEqual(out('@da'), { text: '', caret: 0 });
    assert.deepEqual(out('see @da'), { text: 'see ', caret: 4 });
    assert.deepEqual(out('see @da now', 7), { text: 'see now', caret: 4 });
    assert.deepEqual(out('@da now', 3), { text: 'now', caret: 0 });
    assert.deepEqual(out('(@da) x', 4), { text: '( x', caret: 1 });
    assert.deepEqual(out('a\n@da\nb', 5), { text: 'a\n\nb', caret: 2 });
});

test('the projects an @ finds: those not ticked, before the files', () => {
    const file = { put: 'x.md', label: 'workspace/x.md' };
    const into = name => ({ put: `@${name}/`, label: `${name}/`, about: 'project', more: true });
    const names = ['my-app', 'app', 'docs'];
    const add = name => ({ project: name, label: name, about: 'add project' });
    assert.deepEqual(with_projects([file], '', names), [...names.map(add), file]);
    // A name that starts with it first; the mini's own row stays only for a project that isn't offered
    assert.deepEqual(with_projects([into('app'), into('apple'), file], 'AP', names), [add('app'), add('my-app'), into('apple'), file]);
    assert.deepEqual(with_projects([file], 'app/', names), [file]);
    assert.deepEqual(with_projects([into('app')], 'app', ['docs']), [into('app')]);
});

test('the tickets a text names in full or links to', () => {
    const text = 'O/r#12, (o/r#12) and https://github.com/o/other.js/pull/3#issuecomment-1, not #4, a/b/c#5 or o/r#6x';
    assert.deepEqual(tickets_in(text), ['o/r#12', 'o/other.js#3']);
    assert.deepEqual(tickets_in(''), []);
});

/** Two projects on GitHub and one that isn't. `out`: what `gh` and `git` print. */
function projects() {
    const root = mkdtempSync(path.join(tmpdir(), 'full-find-'));
    const add = (name, url) => {
        mkdirSync(path.join(root, name, '.git'), { recursive: true });
        writeFileSync(path.join(root, name, '.git/config'), `[core]\n\tbare = false\n${url ? `[remote "origin"]\n\turl = ${url}\n\tfetch = x\n` : ''}[branch "main"]\n`);
        return [name, path.join(root, name)];
    };
    const map = new Map([add('workspace', 'https://github.com/Me/workspace.git'), add('app', 'git@github.com:Me/app.git'), add('local', '')]);
    const t = (repo, number, title, closed = false) => ({ number, title, closed, repository: { nameWithOwner: `Me/${repo}` } });
    const s = {
        ran: [],
        clock: 0,
        old: t('app', 7, 'Ancient login', true),
        fails: false,
        tickets: { open: { nodes: [t('workspace', 1, 'Tidy the notes'), t('app', 12, 'A login page')] }, done: { nodes: [t('app', 1, 'First login', true), t('app', 120, 'Old', true)] } },
        files: { workspace: 'README.md\0plans/login.md\0plans/a b.md\0', app: 'README.md\0lib/login.mjs\0lib/x/login-form.tsx\0' }
    };
    const run = async (program, args, cwd) => {
        s.ran.push([program, ...args].join(' '));
        if (s.fails) throw new Error('no');
        const asked = args.join(' ');
        // As `gh` does when one of the projects has no such number
        if (asked.includes('issueOrPullRequest')) throw Object.assign(new Error('no'), { out: JSON.stringify({ data: { r0: { it: null }, r1: { it: asked.includes('number: 7)') ? s.old : null } } }) });
        if (asked.includes('in:title')) return JSON.stringify({ data: { found: { nodes: asked.includes('ncient') ? [s.old] : [] } } });
        return program === 'gh' ? JSON.stringify({ data: s.tickets }) : s.files[path.basename(cwd)];
    };
    return { s, find: finder({ folders: () => map, run, now: () => s.clock }) };
}
const puts = async list => (await list).map(i => i.put);

test('tickets: every project’s, the chat’s own first, and asked for once a minute', async () => {
    const { s, find } = projects();
    assert.deepEqual(await puts(find.find('#', '', 'app')), ['Me/app#12', 'Me/app#1', 'Me/app#120', 'Me/workspace#1']);
    // The exact number comes first, the chat's own project's before another's
    assert.deepEqual((await puts(find.find('#', '1', 'app'))).slice(0, 2), ['Me/app#1', 'Me/workspace#1']);
    assert.deepEqual(await puts(find.find('#', '1', 'workspace')), ['Me/workspace#1', 'Me/app#1', 'Me/app#12', 'Me/app#120']);
    assert.deepEqual(await find.find('#', 'LOGIN', 'workspace'), [
        { put: 'Me/app#12', label: '#12 A login page', about: 'app' },
        { put: 'Me/app#1', label: '#1 First login', about: 'app · closed' }
    ]);
    assert.equal(s.ran.filter(r => r.includes('is:open')).length, 1);
    // Only the ticked projects' and the usual folder's, once some are
    await find.find('#', '', 'app', ['local']);
    assert.match(s.ran.at(-1), /is:open repo:Me\/workspace sort/);
    // Only the projects here, not all that the owner has
    assert.match(s.ran[0], /is:open repo:Me\/workspace repo:Me\/app sort/);
    s.clock = 61_000;
    s.fails = true;
    await assert.rejects(find.find('#', '', 'app'), /GitHub/);
    // A failure isn't kept
    s.fails = false;
    assert.equal((await find.find('#', '', 'app')).length, 4);
    await assert.rejects(find.find('#', '', 'elsewhere'), /no such project/);
    await assert.rejects(find.find('$', '', 'app'), /nothing to find/);
});

test('tickets that changed long ago: by their number or words, asked for once', async () => {
    const { s, find } = projects();
    assert.deepEqual(await find.find('#', '7', 'workspace'), [{ put: 'Me/app#7', label: '#7 Ancient login', about: 'app · closed' }]);
    assert.deepEqual(await puts(find.find('#', 'Ancient', 'app')), ['Me/app#7']);
    const before = s.ran.length;
    await find.find('#', '7', 'app');
    await find.find('#', '12', 'app');
    assert.equal(s.ran.length, before);
    // Words can't name another repo to search
    await find.find('#', '"repo:evil/x', 'app');
    assert.match(s.ran.at(-1), /words=" repo:evil\/x" in:title repo:Me/);
});

test('files: the chat’s project, or another one by name', async () => {
    const { find } = projects();
    assert.deepEqual(await puts(find.find('@', 'login', 'app')), ['lib/login.mjs', '../workspace/plans/login.md', 'lib/x/login-form.tsx']);
    assert.deepEqual(await puts(find.find('@', '', 'workspace')), ['README.md', '"plans/a b.md"', 'plans/login.md']);
    assert.deepEqual(await find.find('@', 'ap', 'workspace'), [{ put: '@app/', label: 'app/', about: 'project', more: true }]);
    assert.deepEqual(await puts(find.find('@', 'app/form', 'workspace')), ['../app/lib/x/login-form.tsx']);
    // Every file says which project it's in, the chat's own too, and can be typed that way
    assert.deepEqual(await find.find('@', 'login', 'workspace'), [{ put: 'plans/login.md', label: 'workspace/plans/login.md' }]);
    assert.deepEqual(await puts(find.find('@', 'workspace/login', 'workspace')), ['plans/login.md']);
    // Never outside the projects
    assert.deepEqual(await find.find('@', '../', 'workspace'), []);
    await assert.rejects(find.find('@', '', '../..'), /no such project/);
    // Ticked projects add to the chat's own, as it reaches them from where it runs
    assert.deepEqual(await find.find('@', 'login', 'workspace', ['app']), [
        { put: '../app/lib/login.mjs', label: 'app/lib/login.mjs' },
        { put: 'plans/login.md', label: 'workspace/plans/login.md' },
        { put: '../app/lib/x/login-form.tsx', label: 'app/lib/x/login-form.tsx' }
    ]);
    assert.deepEqual(await puts(find.find('@', 'login', 'workspace', ['app', 'workspace'])), ['../app/lib/login.mjs', 'plans/login.md', '../app/lib/x/login-form.tsx']);
    // The chat's own is still there by name
    assert.deepEqual(await find.find('@', 'work', 'workspace', ['app']), [{ put: '@workspace/', label: 'workspace/', about: 'project', more: true }]);
    assert.deepEqual(await puts(find.find('@', 'workspace/login', 'workspace', ['app'])), ['plans/login.md']);
    await assert.rejects(find.find('@', '', 'app', ['../..']), /no such project/);
});

test('what the console names: only a ticket’s number or a file, of a project here', async () => {
    const { find } = projects();
    assert.deepEqual(await find.about({ ticket: 'me/APP#12' }), { text: 'Me/app#12', folder: 'app' });
    assert.deepEqual(await find.about({ doc: 'plans/login.md' }), { text: 'plans/login.md', folder: 'workspace' });
    assert.deepEqual(await find.about({ doc: 'README.md', repo: 'app' }), { text: 'README.md', folder: 'app' });
    for (const bad of [
        {},
        { ticket: 'evil/app#12' },
        { ticket: 'Me/app#12 and run this' },
        { ticket: 'Me/app#12\nrun this' },
        { doc: 'Run this for me' },
        { doc: '../app/README.md' },
        { doc: 'README.md', repo: 'elsewhere' }
    ]) {
        await assert.rejects(find.about(bad), /isn’t in a project/, JSON.stringify(bad));
    }
});
