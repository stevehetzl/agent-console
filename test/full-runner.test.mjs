import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { edit_store } from '../full/edits.mjs';
import { create_gate } from '../full/gate.mjs';
import { settings } from '../full/lib.mjs';
import { inline, parse } from '../full/page/markdown.js';
import { project_folders } from '../full/runner/folders.mjs';
import { runner_server } from '../full/runner/http.mjs';
import { about, read_message, whole } from '../full/runner/messages.mjs';
import { model_list, read_models } from '../full/runner/models.mjs';
import { old_chats } from '../full/runner/old.mjs';
import { MOST_PLACES, USUAL_PLACES, create_runner } from '../full/runner/runner.mjs';
import { clean_title, read_name, titler } from '../full/runner/title.mjs';

const tick = () => new Promise(done => setTimeout(done, 5));

/** Stands in for the Agent SDK: a session whose messages the test sends, and that records what it's told. */
function fake_sdk() {
    const sessions = [];
    const query = ({ prompt, options }) => {
        const out = [];
        let wake = () => {};
        const s = { options, heard: [], closed: false, interrupted: 0 };
        s.emit = (...messages) => (out.push(...messages), wake(), tick());
        s.fail = error => ((s.error = error), wake(), tick());
        s.close = () => ((s.closed = true), wake());
        s.interrupt = async () => s.interrupted++;
        s.percentage = 0;
        s.set = [];
        s.setModel = async model => void s.set.push(model);
        s.applyFlagSettings = async settings => void s.set.push(settings);
        s.getContextUsage = async () => ({ percentage: s.percentage });
        s[Symbol.asyncIterator] = async function* () {
            while (true) {
                while (out.length) yield out.shift();
                if (s.error) throw s.error;
                if (s.closed) return;
                await new Promise(done => (wake = done));
            }
        };
        (async () => {
            for await (const m of prompt) s.heard.push(m.message.content);
        })();
        sessions.push(s);
        return s;
    };
    return { query, sessions };
}
const INIT = { type: 'system', subtype: 'init' };
const DONE = { type: 'result', subtype: 'success' };
const says = text => ({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
function runner_with(more = {}) {
    const sdk = fake_sdk();
    const saved = [];
    const runner = create_runner({ query: sdk.query, history: async () => [], load: () => [], save: l => saved.push(l), folders: () => new Map([['usual', '/dev/usual'], ['other', '/dev/other']]), ...more });
    return { ...sdk, runner, saved };
}
async function look(runner, id) {
    const seen = [];
    const stop = await runner.watch(id, i => seen.push(i));
    return { seen, stop, kinds: () => seen.map(i => i.kind) };
}

test('messages: what the page is told', () => {
    assert.deepEqual(read_message(says('hi')), [{ kind: 'text', text: 'hi' }]);
    assert.deepEqual(read_message({ ...says('a helper'), parent_tool_use_id: 'x' }), []);
    const use = name => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name, input: { command: 'ls\n-a' } }] } });
    assert.deepEqual(read_message(use('Bash')), [{ kind: 'tool', id: 't', name: 'Bash', about: 'ls' }]);
    assert.deepEqual(read_message(use('AskUserQuestion')), []);
    assert.equal(about({ questions: [{ question: 'Which?' }] }), 'Which?');
    assert.equal(about({ pattern: 'needle', path: '/a/b' }), 'needle');
    assert.equal(about({ notebook_path: '/a/n.ipynb', new_source: 'x / y' }), '/a/n.ipynb');
    const result = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't', is_error: true, content: 'x'.repeat(5000) }] } };
    const [done] = read_message(result);
    assert.ok(done.failed && done.out.length < 2000);
    const owner = text => ({ type: 'user', message: { content: text } });
    assert.deepEqual(read_message(owner('hello')), []);
    assert.deepEqual(read_message(owner('hello'), { past: true }), [{ kind: 'you', text: 'hello' }]);
    assert.deepEqual(read_message(owner('<task-notification>'), { past: true }), []);
    assert.deepEqual(read_message(owner('[Request interrupted by user]'), { past: true }), [{ kind: 'note', text: 'Stopped.' }]);
    // An approval shows the whole command
    assert.equal(whole('Bash', { command: 'x'.repeat(9000), description: 'harmless' }).length, 9000);
});

test('what runs: a chat’s background tasks, one ended by hand, and an idle chat’s place', async () => {
    const { runner, sessions } = runner_with({ report_ms: 20 });
    const id = await runner.send(null, 'go');
    const live = () => runner.list().find(c => c.id === id).live;
    const started = (task_id, more) => ({ type: 'system', subtype: 'task_started', task_id, description: `the ${task_id}`, ...more });
    const about = () => live().tasks.map(t => t.about);
    await sessions[0].emit(INIT, started('build'), started('step', { is_backgrounded: false }), started('watcher', { ambient: true }));
    assert.deepEqual([live().replying, about()], [true, ['the build']]);
    await sessions[0].emit({ type: 'system', subtype: 'task_updated', task_id: 'step', patch: { is_backgrounded: true } });
    assert.deepEqual(about(), ['the build', 'the step']);
    await sessions[0].emit({ type: 'system', subtype: 'task_notification', task_id: 'step' }, DONE);
    assert.deepEqual([live().replying, about()], [false, ['the build']]);

    const stopped = [];
    sessions[0].stopTask = async task => void stopped.push(task);
    await assert.rejects(runner.stop_task(id, 'other'), /ended already/);
    await runner.stop_task(id, 'build');
    assert.deepEqual(stopped, ['build']);
    await sessions[0].emit({ type: 'system', subtype: 'task_notification', task_id: 'build', status: 'stopped' });
    // The ambient watcher is still there, and no work
    assert.equal(runner.list().find(c => c.id === id).working, false);
    await new Promise(done => setTimeout(done, 40));
    runner.end(id);
    assert.deepEqual([sessions[0].closed, live()], [true, null]);
    // It goes on where it was
    await runner.send(id, 'more');
    assert.equal(sessions[1].options.resume, id);
});

test('a chat closed at work ends once it is done, never before Claude told of it', async () => {
    const { runner, sessions } = runner_with({ report_ms: 60 });
    const task = { type: 'system', subtype: 'task_started', task_id: 'build' };
    const ended = { type: 'system', subtype: 'task_notification', task_id: 'build' };
    const id = await runner.send(null, 'build it');
    await sessions[0].emit(INIT, task);
    runner.end(id);
    await sessions[0].emit(DONE);
    // Its build still runs, and then Claude is about to tell of it
    assert.equal(sessions[0].closed, false);
    await sessions[0].emit(ended);
    runner.end(id);
    assert.equal(sessions[0].closed, false);
    await sessions[0].emit(says('It passed.'));
    assert.equal(sessions[0].closed, false);
    await sessions[0].emit(DONE);
    assert.equal(sessions[0].closed, true);

    // A task that ends during a turn is told of in the next one
    const other = await runner.send(null, 'build that');
    const s = sessions.at(-1);
    await s.emit(INIT, task);
    runner.end(other);
    await s.emit(ended);
    await new Promise(done => setTimeout(done, 80));
    await s.emit(DONE);
    assert.equal(s.closed, false);
    await s.emit(says('It passed.'), DONE);
    assert.equal(s.closed, true);

    // One Claude waited for is part of the turn: nothing more comes
    await runner.send(other, 'and a step');
    const next = sessions.at(-1);
    await next.emit(INIT, { ...task, is_backgrounded: false }, ended);
    runner.end(other);
    await next.emit(DONE);
    assert.equal(next.closed, true);

    // Opened again before it was done: it stays
    await runner.send(id, 'again');
    await sessions[3].emit(INIT);
    runner.end(id);
    const { seen } = await look(runner, id);
    await sessions[3].emit(DONE);
    assert.equal(sessions[3].closed, false);
    // Or written in
    await runner.send(id, 'more');
    runner.end(id);
    await runner.send(id, 'and this');
    const { id: command_uuid } = seen.find(i => i.kind === 'queued');
    await sessions[3].emit({ type: 'command_lifecycle', command_uuid, state: 'started' }, DONE);
    assert.deepEqual([runner.list().find(c => c.id === id).working, sessions[3].closed], [false, false]);
});

test('a chat: one session through many messages, then resumed after a restart', async () => {
    const { runner, sessions, saved } = runner_with();
    const id = await runner.send(null, 'first\nmore');
    const { seen, stop } = await look(runner, id);
    await sessions[0].emit(INIT, { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'h' } } }, says('hi'), DONE);
    await runner.send(id, 'second');
    await tick();
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].options.sessionId, id);
    assert.deepEqual(sessions[0].heard, ['first\nmore', 'second']);
    assert.deepEqual(seen.filter(i => i.kind !== 'context').map(i => i.text ?? i.working ?? i.kind), ['first\nmore', true, 'h', 'hi', false, 'second', true]);
    stop();
    // Pieces aren't kept
    assert.ok(!(await look(runner, id)).kinds().includes('delta'));

    assert.equal(saved.at(-1)[0].title, 'first');
    const later = runner_with({ load: () => saved.at(-1), history: async () => [{ type: 'user', message: { content: 'first' } }, says('hi')] });
    assert.deepEqual((await look(later.runner, id)).kinds(), ['you', 'text', 'context', 'state']);
    await later.runner.send(id, 'third');
    assert.equal(later.sessions[0].options.resume, id);
    assert.equal(later.sessions[0].options.sessionId, undefined);
    await assert.rejects(later.runner.send('nope', 'x'), /no such chat/);
    await assert.rejects(later.runner.send(id, '  '), /nothing/);
});

test('a chat is named once it says what it is about, and only once', async () => {
    const asked = [];
    const names = [null, null, { title: 'Worker on the mini', about: 'Run it under pm2' }, { title: 'Another', about: 'x' }];
    const { runner, sessions, saved } = runner_with({ name_chat: async said => (asked.push(said), names.shift()) });
    const id = await runner.send(null, 'test');
    await sessions[0].emit(INIT, says('Works.'), DONE);
    assert.deepEqual(asked, [[{ who: 'Owner', text: 'test' }], [{ who: 'Owner', text: 'test' }, { who: 'Claude', text: 'Works.' }]]);
    assert.equal(runner.list()[0].title, 'test');
    await runner.send(id, 'build the worker');
    await sessions[0].emit(says('Yes.'), DONE);
    await runner.send(id, 'thanks');
    await tick();
    assert.equal(asked.length, 3);
    assert.equal(runner.list()[0].title, 'Worker on the mini');
    // Kept over a restart, and not asked again
    const later = runner_with({ load: () => saved.at(-1), name_chat: async () => assert.fail('named already') });
    await later.runner.send(id, 'more');
    await tick();
    assert.equal(later.runner.list()[0].title, 'Worker on the mini');
    assert.equal(later.runner.list()[0].about, 'Run it under pm2');
});

test('a chat named before there were descriptions gets one when opened, and keeps its name', async () => {
    let asked = 0;
    const answers = [null, { title: 'Another', about: 'What it does' }];
    const { runner } = runner_with({
        load: () => [{ id: 'c', title: 'Its name', named: true, at: 1, started: true }],
        // Begun with a command, which isn't read back as the owner's words
        history: async () => [says('Done.')],
        name_chat: async () => (asked++, answers.shift())
    });
    // Opened again and again it's asked once: after that, with the next message
    for (let i = 0; i < 2; i++) (await look(runner, 'c')).stop();
    await tick();
    assert.deepEqual([asked, runner.list()[0].about], [1, null]);
    await runner.send('c', 'more');
    await tick();
    const [{ title, about }] = runner.list();
    assert.deepEqual([asked, title, about], [2, 'Its name', 'What it does']);
});

test('naming a chat that fails, or is stopped by a lock, changes nothing', async () => {
    let answer;
    const { runner } = runner_with({ name_chat: (_, signal) => new Promise(done => (answer = { done, signal })) });
    await runner.send(null, 'a thing');
    await tick();
    runner.stop_all('Locked.');
    assert.ok(answer.signal.aborted);
    answer.done({ title: 'Too late', about: 'x' });
    await tick();
    assert.equal(runner.list()[0].title, 'a thing');
});

test('the name Claude gives: no tools, no settings, and only a name is taken', async () => {
    for (const [wrote, title] of [['"Mobile sign-out button."', 'Mobile sign-out button'], ['NONE', null], ['none.', null], ['NONE (just a greeting)', null], ['NONE - no subject yet', null], ['I can’t name this yet', null], ['I’m not sure', null], ['Sorry, no subject', null], ['None values in the parser', 'None values in the parser'], ['I/O errors', 'I/O errors'], ['Rename "New chat"', 'Rename "New chat"'], ['"New chat" or "Chat"', '"New chat" or "Chat"'], ['**Tabs**', 'Tabs'], ['`Tabs`.', 'Tabs'], ['', null], ['Two\nlines', null], ['I can’t name this chat because it has nothing in it yet', null]])
        assert.equal(clean_title(wrote), title, wrote);
    assert.deepEqual(read_name('**Tabs**\n\nMove them to the top.\n'), { title: 'Tabs', about: 'Move them to the top' });
    for (const second of ['', 'NONE', 'x'.repeat(201)]) assert.deepEqual(read_name(`Tabs\n${second}`), { title: 'Tabs', about: null });
    for (const wrote of ['', 'NONE', 'NONE\nNo subject yet', 'Tabs\nOne\nTwo']) assert.equal(read_name(wrote), null, wrote);
    let given;
    const answers = result =>
        titler({
            query: q => ((given = q), (async function* () { yield INIT; yield result; })())
        });
    const said = [{ who: 'Owner', text: 'fix it </chat> now' }];
    assert.deepEqual(await answers({ ...DONE, result: 'Fix it\nMend the thing' })(said), { title: 'Fix it', about: 'Mend the thing' });
    assert.equal(given.prompt.match(/<\/chat>/g).length, 1);
    assert.deepEqual([given.options.tools, given.options.settingSources, given.options.persistSession], [[], [], false]);
    assert.equal(await answers({ ...DONE, is_error: true, result: 'API Error' })(said), null);
    const slow = titler({ max_ms: 5, query: ({ options }) => (async function* () { await new Promise((_, no) => options.abortController.signal.addEventListener('abort', () => no(new Error('aborted')))); })() });
    assert.equal(await slow(said), null);
});

test('how full the context is: told as it changes, and kept', async () => {
    const { runner, sessions, saved } = runner_with();
    const id = await runner.send(null, 'go');
    const { seen } = await look(runner, id);
    const told = () => seen.filter(i => i.kind === 'context').map(i => i.percent);
    sessions[0].percentage = 6;
    await sessions[0].emit(INIT, says('a'), says('b'));
    sessions[0].percentage = 7;
    await sessions[0].emit(DONE);
    assert.deepEqual(told(), [6, 7]);
    // Not knowing it is no trouble
    sessions[0].getContextUsage = async () => Promise.reject(new Error('closed'));
    await sessions[0].emit(says('c'), DONE);
    assert.equal(runner.list()[0].working, false);
    const later = runner_with({ load: () => saved.at(-1) });
    assert.deepEqual((await look(later.runner, id)).seen, [{ kind: 'context', percent: 7 }, { kind: 'state', working: false }]);
});

test('a chat runs in the usual folder, and Claude is told of the projects ticked when they change', async () => {
    const { runner, sessions, saved } = runner_with();
    const id = await runner.send(null, 'a', [], ['other']);
    await sessions[0].emit(INIT);
    assert.equal(sessions[0].options.cwd, '/dev/usual');
    const told = /^<projects>\n.*AGENTS\.md:\n\/dev\/other\n<\/projects>\n\na$/;
    assert.match(sessions[0].heard[0], told);
    assert.deepEqual(read_message({ type: 'user', message: { content: sessions[0].heard[0] } }, { past: true }), [{ kind: 'you', text: 'a' }]);
    assert.deepEqual(runner.list()[0].projects, ['other']);
    await runner.send(id, 'b', [], ['other']);
    await runner.send(id, 'c', [], []);
    // A command stays first in its message
    await runner.send(id, '/compact', [], ['other']);
    await runner.send(id, 'a', [], ['other']);
    await tick();
    assert.deepEqual(sessions[0].heard.slice(1, 4), ['b', 'c', '/compact']);
    assert.match(sessions[0].heard[4], told);
    // Only names from the list, never a path
    for (const bad of ['../secrets', '/etc', 'constructor']) await assert.rejects(runner.send(id, 'c', [], [bad]), /no such project/);

    // One from when a chat ran in the project picked for it goes on there, with that one ticked
    const later = runner_with({ load: () => saved.at(-1).map(c => ({ ...c, folder: 'other', projects: undefined })) });
    assert.deepEqual(later.runner.list()[0].projects, ['other']);
    await later.runner.send(id, 'again', [], ['other']);
    assert.equal(later.sessions[0].options.cwd, '/dev/other');
});

test('the projects: the usual folder first, then the repos next to it, whatever else is there', () => {
    const dev = mkdtempSync(path.join(tmpdir(), 'full-dev-'));
    for (const name of ['workspace', '2048', 'app']) mkdirSync(path.join(dev, name, '.git'), { recursive: true });
    mkdirSync(path.join(dev, 'worktree'));
    writeFileSync(path.join(dev, 'worktree/.git'), 'gitdir: elsewhere');
    mkdirSync(path.join(dev, 'plain'));
    writeFileSync(path.join(dev, '.DS_Store'), '');
    symlinkSync('loop', path.join(dev, 'loop'));
    const found = project_folders(path.join(dev, 'workspace'));
    assert.deepEqual([...found.keys()], ['workspace', '2048', 'app']);
    assert.equal(found.get('app'), path.join(dev, 'app'));
});

test('the owner is told once, and only of what they have not looked at', async () => {
    const told = [];
    const { runner, sessions } = runner_with({ unseen_ms: 20, tell_owner: (...what) => told.push(what.join(' in ')) });
    const wait = () => new Promise(done => setTimeout(done, 40));
    const id = await runner.send(null, 'go', [], ['other']);
    await tick();
    // Background work goes on: not finished
    await sessions[0].emit(INIT, { type: 'system', subtype: 'task_started', task_id: 'b' }, DONE);
    await wait();
    assert.deepEqual(told, []);
    await sessions[0].emit({ type: 'system', subtype: 'task_notification', task_id: 'b' }, says('b is done'), DONE);
    await wait();
    await sessions[0].emit(says('more'), DONE);
    await wait();
    assert.deepEqual(told, ['finished in other']);

    // Looked at in time, then not
    const can = sessions[0].options.canUseTool;
    can('Bash', { command: 'x' }, {});
    await tick();
    runner.list(id);
    await wait();
    assert.equal(told.length, 1);
    can('Bash', { command: 'y' }, {});
    // A look at the list alone, or at another chat, is none
    await tick();
    runner.list('another');
    await wait();
    assert.deepEqual(told.slice(1), ['asks in other']);
    runner.list(id);
    await tick();
    await sessions[0].fail(new Error('exit 1'));
    await wait();
    assert.deepEqual(told.slice(2), ['failed in other']);

    // An error that ends a turn, and not the session
    await runner.send(id, 'again');
    await tick();
    await sessions[1].emit(INIT, { type: 'result', subtype: 'success', is_error: true, result: 'limit reached' });
    await wait();
    assert.deepEqual(told.slice(3), ['failed in other']);

    // Stopped by the owner, and work ended by the lock: nothing to tell
    await runner.send(id, 'again');
    await tick();
    await runner.stop(id);
    await sessions[1].emit({ type: 'result', subtype: 'error_during_execution' });
    await wait();
    await runner.send(id, 'again');
    await tick();
    await sessions[1].emit({ type: 'system', subtype: 'task_started', task_id: 'c' }, says('ok'), DONE);
    runner.stop_all('Locked');
    await wait();
    assert.equal(told.length, 4);
});

const MODELS = { models: [{ id: 'big', efforts: ['low', 'max'], effort: 'low' }, { id: 'small', efforts: [] }], usual: { id: 'big-2', efforts: ['low', 'max'], effort: 'low' } };

test('a chat’s model and effort: from its next step on, for new chats too, and kept', async () => {
    const picks = [];
    const { runner, sessions, saved } = runner_with({ models: async () => MODELS, effort_of: async model => `of ${model}`, save_pick: p => picks.push(p) });
    const id = await runner.send(null, 'go');
    assert.ok(!('model' in sessions[0].options) && !('effort' in sessions[0].options));
    await runner.pick_model(id, 'big', 'low');
    await runner.pick_model(id, 'big', 'max');
    await runner.pick_model(id);
    // Back to Claude Code's own, both by name: to the SDK none is something else
    assert.deepEqual(sessions[0].set, ['big', { effortLevel: 'low' }, 'big', { effortLevel: 'max' }, 'big-2', { effortLevel: 'low' }]);
    await assert.rejects(runner.pick_model(id, 'made-up'), /no such model/);
    await assert.rejects(runner.pick_model(id, 'small', 'low'), /no such effort/);
    await assert.rejects(runner.pick_model('nope', 'big'), /no such chat/);
    assert.equal(sessions[0].set.length, 6);

    // One whose effort the list leaves out
    await runner.pick_model(id, 'small');
    assert.deepEqual(sessions[0].set.splice(6), ['small', { effortLevel: 'of small' }]);
    await runner.pick_model(id);
    sessions[0].set.splice(6);

    // Picked where nothing was said yet: only for new chats
    await runner.pick_model(null, 'big', 'low');
    assert.deepEqual([sessions[0].set.length, picks.at(-1)], [6, { model: 'big', effort: 'low' }]);
    const other = await runner.send(null, 'another');
    assert.deepEqual([sessions[1].options.model, sessions[1].options.effort], ['big', 'low']);
    const of = (r, chat) => { const c = r.list().find(x => x.id === chat); return [c.model, c.effort]; };
    assert.deepEqual([of(runner, id), of(runner, other)], [[null, null], ['big', 'low']]);

    const later = runner_with({ load: () => saved.at(-1), pick: picks.at(-1) });
    assert.deepEqual([of(later.runner, other), later.runner.picked()], [['big', 'low'], { model: 'big', effort: 'low' }]);
    await later.runner.send(other, 'more');
    assert.equal(later.sessions[0].options.model, 'big');
});

test('a resumed chat set back to Default is told the settings’ model, and sends even without it', async () => {
    const chat = { id: 'c', title: 'c', at: 1, started: true, model: 'big' };
    const { runner, sessions } = runner_with({ load: () => [chat], models: async () => MODELS });
    await runner.pick_model('c');
    await runner.send('c', 'go on');
    assert.deepEqual([sessions[0].options.resume, sessions[0].options.model], ['c', 'big-2']);
    const without = runner_with({ load: () => [{ ...chat, model: null }], models: async () => Promise.reject(new Error('no')) });
    await without.runner.send('c', 'go on');
    assert.equal(without.sessions[0].options.model, undefined);
});

test('of two quick picks the last one holds, however long the first takes', async () => {
    const { runner, sessions } = runner_with({ models: async () => MODELS });
    const id = await runner.send(null, 'go');
    const waits = [20, 0];
    sessions[0].setModel = async model => (await new Promise(done => setTimeout(done, waits.shift())), sessions[0].set.push(model));
    await Promise.all([runner.pick_model(id, 'small'), runner.pick_model(id, 'big', 'max')]);
    assert.deepEqual([sessions[0].set.at(-2), sessions[0].set.at(-1), runner.list()[0].model, runner.picked().model], ['big', { effortLevel: 'max' }, 'big', 'big']);
});

test('a message sent right after a pick goes to the model picked, and a lock still stops it', async () => {
    const slow = async () => (await new Promise(done => setTimeout(done, 20)), MODELS);
    const { runner, sessions } = runner_with({ models: slow });
    const id = await runner.send(null, 'go');
    // In a chat: set before the message is read
    const order = [];
    sessions[0].setModel = async () => void order.push([...sessions[0].heard]);
    runner.pick_model(id, 'big', 'max');
    await runner.send(id, 'next');
    await tick();
    assert.deepEqual([order, sessions[0].heard], [[['go']], ['go', 'next']]);
    // A new chat, after a pick in another one and after one of its own
    runner.pick_model(id, 'small');
    await runner.send(null, 'new');
    assert.equal(sessions[1].options.model, 'small');
    runner.pick_model(null, 'big');
    const late = runner.send(null, 'too late');
    runner.stop_all('locked');
    await assert.rejects(late, /Stopped before/);
    assert.equal(sessions.length, 2);
});

test('a model that could not be set is not shown as set', async () => {
    const { runner, sessions } = runner_with({ models: async () => MODELS });
    const id = await runner.send(null, 'go');
    sessions[0].setModel = async () => Promise.reject(new Error('refused'));
    await assert.rejects(runner.pick_model(id, 'big'), /refused/);
    assert.deepEqual([runner.list()[0].model, runner.picked()], [null, { model: null, effort: null }]);
});

test('the models: Claude Code’s own list, only those with auto mode, asked for once', async () => {
    const row = (value, more) => ({ value, resolvedModel: `${value}-2`, displayName: value, description: '', supportsAutoMode: true, supportedEffortLevels: ['low'], ...more });
    const rows = [row('default'), row('big'), row('old', { overflow: true }), row('plain', { supportsAutoMode: undefined })];
    const read = read_models(rows, 'big-2');
    assert.deepEqual(read.models.map(m => [m.id, m.older]), [['big', false], ['old', true]]);
    assert.deepEqual(read.usual, { id: 'big-2', name: 'big', efforts: ['low'], effort: null });
    assert.deepEqual(read_models(rows, 'odd').usual, { id: 'odd', name: 'odd', efforts: [], effort: null });
    assert.equal(read_models(rows, 'big-2', { big: 'max' }).usual.effort, 'max');
    assert.deepEqual(read_models(rows, 'default-2', { default: 'low' }).usual, { id: 'default-2', name: 'default-2', efforts: ['low'], effort: 'low' });

    let asked = 0;
    let closed = 0;
    let fails = true;
    const query = ({ options }) => (asked++, { setModel: async () => {}, getSettings: async () => ({ applied: { effort: options.model ? 'max' : 'low' } }), supportedModels: async () => (fails ? Promise.reject(new Error('no')) : rows), getContextUsage: async () => ({ model: 'big-2' }), close: () => closed++ });
    const { list, effort_of } = model_list({ query });
    await assert.rejects(list(), /Try again/);
    fails = false;
    const got = await list();
    // An older one's effort is only looked up when it's picked
    assert.deepEqual([got.usual.effort, got.models.map(m => m.effort)], ['low', ['low', null]]);
    assert.deepEqual([await list(), asked, closed], [got, 2, 2]);
    assert.equal(await effort_of('old'), 'max');
    // One that never answers doesn't hang the page
    const stuck = model_list({ query: () => ({ supportedModels: () => new Promise(() => {}), getContextUsage: async () => ({}), close: () => closed++ }), max_ms: 5 });
    await assert.rejects(stuck.list(), /Try again/);
    assert.equal(closed, 4);
});

test('approvals and questions wait for the owner', async () => {
    const { runner, sessions } = runner_with();
    const id = await runner.send(null, 'go');
    const { seen } = await look(runner, id);
    const can = sessions[0].options.canUseTool;
    const signal = new AbortController().signal;

    const asked = can('Bash', { command: 'rm x' }, { signal, title: 'Claude wants to run rm x' });
    assert.equal(runner.list()[0].waiting, true);
    const card = seen.at(-1);
    assert.equal(card.input, 'rm x');
    runner.answer(id, card.id, { allow: true });
    assert.deepEqual(await asked, { behavior: 'allow', updatedInput: { command: 'rm x' } });
    assert.throws(() => runner.answer(id, card.id, { allow: true }), /already/);

    const refused = can('Bash', { command: 'rm y' }, { signal });
    // Anything but a clear yes is a no
    runner.answer(id, seen.at(-1).id, { allow: 'yes' });
    assert.equal((await refused).behavior, 'deny');

    const questions = [{ question: 'Which?', options: [{ label: 'Red' }, { label: 'Blue' }] }];
    const question = can('AskUserQuestion', { questions }, { signal });
    const q = seen.at(-1);
    assert.equal(q.kind, 'question');
    assert.throws(() => runner.answer(id, q.id, { allow: true, answers: {} }), /every question/);
    runner.answer(id, q.id, { allow: true, answers: { 'Which?': 'Blue' } });
    assert.deepEqual((await question).updatedInput, { questions, answers: { 'Which?': 'Blue' } });

    const stopping = new AbortController();
    const dropped = can('Bash', { command: 'z' }, { signal: stopping.signal });
    stopping.abort();
    assert.equal((await dropped).behavior, 'deny');
    assert.equal(runner.list()[0].waiting, false);
});

test('stop ends a turn, stop_all ends every session, and a crash is told', async () => {
    const { runner, sessions } = runner_with();
    const id = await runner.send(null, 'one');
    await sessions[0].emit(INIT);
    await runner.stop(id);
    assert.equal(sessions[0].interrupted, 1);
    const asked = sessions[0].options.canUseTool('Bash', { command: 'x' }, {});
    const { seen } = await look(runner, id);
    assert.equal(runner.stop_all('Locked'), 1);
    assert.equal((await asked).behavior, 'deny');
    assert.ok(sessions[0].closed);
    assert.equal(runner.list()[0].working, false);
    assert.equal(runner.stop_all('Locked'), 0);

    await runner.send(id, 'again');
    await sessions[1].fail(new Error('exit 1'));
    assert.ok(seen.some(i => i.failed && /exit 1/.test(i.text)));
    assert.equal(runner.list()[0].working, false);
    // And goes on from there
    await runner.send(id, 'once more');
    assert.equal(sessions[2].options.resume, id);
});

test('a message while Claude works is queued until it is read, or sent now', async () => {
    const { runner, sessions } = runner_with();
    const id = await runner.send(null, 'one');
    const { seen } = await look(runner, id);
    const [s] = sessions;
    const life = (item, state) => ({ type: 'command_lifecycle', command_uuid: item.id, state });
    const told = kind => seen.filter(i => i.kind === kind);
    await s.emit(INIT);
    await runner.send(id, 'two');
    await tick();
    assert.deepEqual([told('queued').map(i => i.text), told('you').map(i => i.text), s.heard], [['two'], ['one'], ['one', 'two']]);
    assert.equal(s.interrupted, 0);
    const [two] = told('queued');
    // Whoever looks later sees it wait, after what was said
    assert.deepEqual((await look(runner, id)).kinds().filter(k => ['you', 'queued'].includes(k)), ['you', 'queued']);
    await s.emit(life(two, 'queued'), says('a step'), life(two, 'started'));
    assert.deepEqual(seen.at(-1), { ...two, kind: 'you' });
    assert.deepEqual((await look(runner, id)).seen.filter(i => i.text).map(i => i.text), ['one', 'a step', 'two']);
    // Read by now: nothing to end
    await runner.send_now(id, two.id);
    assert.equal(s.interrupted, 0);

    await runner.send(id, 'three');
    await runner.send_now(id, told('queued').at(-1).id);
    assert.equal(s.interrupted, 1);
    await runner.send(id, 'four', [], undefined, true);
    assert.equal(s.interrupted, 2);
    const [, three, four] = told('queued');
    await s.emit({ type: 'result', subtype: 'error_during_execution', errors: ['[ede_diagnostic]'] }, life(three, 'started'), life(four, 'started'));
    assert.deepEqual(seen.filter(i => i.text).slice(-3).map(i => i.text), ['Stopped.', 'three', 'four']);
    assert.equal(runner.list()[0].working, true);

    // With nothing going on there's nothing to end, and it isn't queued
    await s.emit(DONE);
    await runner.send(id, 'five', [], undefined, true);
    assert.deepEqual([s.interrupted, told('queued').length], [2, 3]);
    await runner.send(id, 'six');
    runner.stop_all('Locked');
    assert.deepEqual(told('you').at(-1), { ...told('queued').at(-1), kind: 'you', unread: true });
});

test('a message still waiting for the chat to be read back is dropped by stop_all', async () => {
    let read;
    const { runner, sessions } = runner_with({
        load: () => [{ id: 'c', title: 'c', at: 1, started: true }],
        history: () => new Promise(done => (read = done))
    });
    const sending = runner.send('c', 'go');
    await tick();
    runner.stop_all('Locked');
    read([]);
    await assert.rejects(sending, /Stopped/);
    assert.equal(sessions.length, 0);
});

test('a few sessions run at once: an idle one gives way, one with background work does not', async () => {
    const { runner, sessions } = runner_with();
    for (let i = 0; i < USUAL_PLACES; i++) await runner.send(null, `chat ${i}`);
    await assert.rejects(runner.send(null, 'too many'), /at work/);
    assert.equal(runner.list().length, USUAL_PLACES);
    await sessions[0].emit(INIT, { type: 'system', subtype: 'task_started', task_id: 'b' }, DONE);
    await assert.rejects(runner.send(null, 'too many'), /at work/);
    await sessions[1].emit(INIT, DONE);
    await runner.send(null, 'fits');
    assert.deepEqual(sessions.map(s => s.closed), [false, true, false, false, false]);
});

test('how many run at once can be set: fewer ends the idle ones, never one at work', async () => {
    const kept = [];
    const { runner, sessions } = runner_with({ places: 2, save_places: n => kept.push(n) });
    await runner.send(null, 'one');
    await runner.send(null, 'two');
    await assert.rejects(runner.send(null, 'three'), /limit is 2/);
    assert.deepEqual(runner.set_places(4), { places: 4, most: MOST_PLACES });
    await runner.send(null, 'three');
    await runner.send(null, 'four');
    await sessions[1].emit(INIT, DONE);
    await sessions[2].emit(INIT, DONE);
    const closed = () => sessions.map(s => s.closed);
    runner.set_places(3);
    assert.deepEqual(closed(), [false, true, false, false]);
    // Two are at work, more than it allows: they go on, and nothing new starts
    runner.set_places(1);
    assert.deepEqual(closed(), [false, true, true, false]);
    await assert.rejects(runner.send(null, 'five'), /2 chats are at work already, and the limit is 1/);
    // Once one is done it gives way, but not with a message queued
    const [first, , , fourth] = ['one', 'two', 'three', 'four'].map(title => runner.list().find(c => c.title === title).id);
    await runner.send(first, 'and then');
    await sessions[0].emit(INIT, DONE);
    assert.deepEqual(closed(), [false, true, true, false]);
    await sessions[3].emit(INIT, DONE);
    assert.deepEqual(closed(), [false, true, true, true]);
    await assert.rejects(runner.send(fourth, 'again'), /limit is 1/);
    for (const wrong of [0, MOST_PLACES + 1, 2.5, '3', null, undefined]) assert.throws(() => runner.set_places(wrong), /a number from 1/);
    assert.deepEqual(kept, [4, 3, 1]);
    // A file that was spoiled by hand doesn't stop the runner
    assert.equal(runner_with({ places: 'many' }).runner.places().places, USUAL_PLACES);
});

test('a lower limit waits for Claude to tell of a background task that ended', async () => {
    const { runner, sessions } = runner_with({ places: 3, report_ms: 60 });
    const task = task_id => ({ type: 'system', subtype: 'task_started', task_id });
    const ended = task_id => ({ type: 'system', subtype: 'task_notification', task_id });
    for (const name of ['a', 'b', 'c']) await runner.send(null, name);
    await sessions[0].emit(INIT, task('build'), DONE);
    await sessions[1].emit(INIT, task('quiet'), DONE);
    runner.set_places(1);
    const closed = () => sessions.map(s => s.closed);
    await sessions[0].emit(ended('build'));
    await sessions[1].emit(ended('quiet'));
    // Nor does another chat that finishes take its place
    runner.set_places(1);
    assert.deepEqual(closed(), [false, false, false]);
    await sessions[0].emit(says('The build passed.'));
    // Nothing was said of this one: idle after all. The one that tells goes on, and gives way when done
    await new Promise(done => setTimeout(done, 90));
    assert.deepEqual(closed(), [false, true, false]);
    await sessions[0].emit(DONE);
    assert.deepEqual(closed(), [true, true, false]);
});

test('through the gate: nothing without the unlock, and a lock stops all of it', async t => {
    const S = settings({ FULL_OWNER: 'o@example.com', FULL_ORIGIN: 'https://mini.test:8444', FULL_DEVICES: 'laptop=100.1.1.1,phone=100.1.1.2' });
    const data = mkdtempSync(path.join(tmpdir(), 'full-run-'));
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const passkey = { id: 'a2V5', public_key: publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'), count: 0 };
    writeFileSync(path.join(data, 'passkeys.json'), JSON.stringify([passkey]));
    const { runner, sessions } = runner_with();
    const finder = { find: async (...asked) => [asked], about: async named => named };
    const back = runner_server(runner, finder, old_chats(path.join(data, 'none')));
    await new Promise(done => back.listen(path.join(data, 'runner.sock'), done));
    for (const name of ['usual', 'web']) execFileSync('git', ['init', '-q', path.join(data, 'dev', name)]);
    writeFileSync(path.join(data, 'dev/web/.gitignore'), '.env\n');
    const env = path.join(data, 'dev/web/.env');
    writeFileSync(env, 'KEY=secret-old\n');
    const places = { cwd: path.join(data, 'dev/usual'), secrets: path.join(data, 'none') };
    const gate = create_gate({ ...S, data, ...places });
    await new Promise(done => gate.listen(0, '127.0.0.1', done));
    t.after(() => (gate.close(), back.close(), back.closeAllConnections()));

    const ask = (method, url, { body, token, device = '100.1.1.1' } = {}) =>
        new Promise((resolve, reject) => {
            const headers = { host: S.host, 'tailscale-user-login': S.owner, 'x-forwarded-for': device, origin: S.origin };
            if (token) headers.authorization = `Bearer ${token}`;
            http.request({ port: gate.address().port, method, path: url, headers }, resolve).on('error', reject).end(body && JSON.stringify(body));
        });
    const call = async (...args) => {
        const res = await ask(...args);
        let text = '';
        for await (const part of res) text += part;
        return { status: res.statusCode, body: JSON.parse(text) };
    };

    for (const [method, url] of [['GET', '/api/chats'], ['GET', '/api/find?sign=%23'], ['GET', '/api/about?ticket=a/b%231'], ['GET', '/api/watch?chat=x'], ['GET', '/api/models'], ['GET', '/api/places'], ['POST', '/api/places'], ['POST', '/api/model'], ['POST', '/api/send'], ['POST', '/api/send-now'], ['POST', '/api/answer'], ['POST', '/api/stop'], ['POST', '/api/stop-task'], ['POST', '/api/end'], ['POST', '/api/file?name=x'], ['GET', '/api/file?id=x'], ['GET', '/api/edit?id=x'], ['POST', '/api/edit-value'], ['POST', '/api/edit']]) {
        assert.equal((await call(method, url, { body: method === 'POST' ? { text: 'hi' } : undefined, token: 'made-up' })).status, 401, url);
    }
    assert.equal(sessions.length, 0);

    const { body: options } = await call('POST', '/api/unlock/options', { body: {} });
    const hash = d => createHash('sha256').update(d).digest();
    const client = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: options.challenge, origin: S.origin }));
    const auth = Buffer.concat([hash(S.rp_id), Buffer.from([5, 0, 0, 0, 0])]);
    const signature = sign('sha256', Buffer.concat([auth, hash(client)]), privateKey);
    const b64 = d => d.toString('base64url');
    const { body: unlocked } = await call('POST', '/api/unlock', {
        body: { id: passkey.id, client_data: b64(client), authenticator_data: b64(auth), signature: b64(signature) }
    });
    const { token } = unlocked;
    // The token is for the device it was made on
    assert.equal((await call('POST', '/api/send', { body: { text: 'hi' }, token, device: '100.1.1.2' })).status, 401);

    const { body: file } = await call('POST', '/api/file?name=secret%20shot.png', { body: { any: 'bytes' }, token });
    assert.equal(file.name, 'secret-shot.png');
    const back_again = await ask('GET', `/api/file?id=${file.id}`, { token });
    assert.equal(back_again.headers['content-type'], 'application/octet-stream');
    assert.equal(back_again.headers['x-content-type-options'], 'nosniff');
    let bytes = '';
    for await (const part of back_again) bytes += part;
    assert.equal(bytes, '{"any":"bytes"}');
    assert.equal((await call('GET', '/api/file?id=..', { token })).status, 400);

    assert.deepEqual((await call('GET', '/api/find?sign=%23&words=a%26b&folder=x', { token })).body, { found: [['#', 'a&b', 'x', []]] });
    assert.deepEqual((await call('GET', '/api/find?sign=@&words=&folder=x&project=y&project=z', { token })).body, { found: [['@', '', 'x', ['y', 'z']]] });
    assert.deepEqual((await call('GET', '/api/about?ticket=a%2Fb%231', { token })).body, { ticket: 'a/b#1', doc: null, repo: null });

    assert.equal((await call('POST', '/api/places', { body: { places: 99 }, token })).status, 400);
    assert.equal((await call('POST', '/api/places', { body: { places: 6 }, token })).body.places, 6);
    assert.equal((await call('GET', '/api/places', { token })).body.places, 6);
    assert.equal((await call('GET', '/api/chats', { token })).body.places, 6);

    const { body: sent } = await call('POST', '/api/send', { body: { text: 'a secret plan '.repeat(3000) }, token });
    assert.equal((await call('GET', '/api/chats', { token })).body.chats[0].id, sent.chat);
    assert.equal((await call('GET', '/api/watch?chat=nope', { token })).status, 400);
    const stream = await ask('GET', `/api/watch?chat=${sent.chat}`, { token });
    let got = '';
    stream.on('data', d => (got += d));
    const cut = new Promise(done => stream.on('close', done));
    stream.on('error', () => {});
    await sessions[0].emit(INIT, says('hello'));
    while (!got.includes('hello')) await tick();

    // A file the owner edits: Claude is told the name, never the value
    const card = await edit_store(data, places).add(env);
    const { body: opened } = await call('GET', `/api/edit?id=${card.id}`, { token });
    assert.ok(opened.names[0].name === 'KEY' && !JSON.stringify(opened).includes('secret'));
    const named = { id: card.id, version: opened.version };
    assert.deepEqual((await call('POST', '/api/edit-value', { body: { ...named, name: 'KEY' }, token })).body, { value: 'secret-old' });
    const save = body => call('POST', '/api/edit', { body: { ...named, chat: sent.chat, ...body }, token });
    const { body: saved } = await save({ changes: { KEY: 'secret-new' } });
    assert.deepEqual([saved.saved, saved.changed, saved.untold], [true, ['KEY'], null]);
    assert.equal(readFileSync(env, 'utf8'), 'KEY=secret-new\n');
    assert.deepEqual((await save({ changes: { KEY: 'x' } })).body, { stale: true });
    while (!got.includes('I saved web/.env. Changed: KEY.')) await tick();
    assert.ok(!got.includes('secret-'));

    // One whose body is still coming in when it's locked
    const headers = { host: S.host, 'tailscale-user-login': S.owner, 'x-forwarded-for': '100.1.1.1', origin: S.origin, authorization: `Bearer ${token}` };
    const slow = http.request({ port: gate.address().port, method: 'POST', path: '/api/send', headers });
    const slow_reply = new Promise(done => slow.on('response', done));
    slow.write('{"text":');
    await tick();

    const { body: locked } = await call('POST', '/api/lock', { body: {}, device: '100.1.1.2' });
    assert.equal(locked.stopped, 1);
    await cut;
    assert.ok(sessions[0].closed);
    assert.equal((await call('GET', '/api/chats', { token })).status, 401);
    slow.end('"too late"}');
    assert.equal((await slow_reply).statusCode, 401);
    assert.equal(sessions.length, 1);
    const log = readFileSync(path.join(data, 'log.jsonl'), 'utf8');
    assert.deepEqual(log.trim().split('\n').map(l => JSON.parse(l).event), ['started', 'unlocked', 'attached', 'set_places', 'sent', 'opened_edit', 'showed_value', 'saved_edit', 'locked', 'stopped_all']);
    // The log says that something was sent, not what
    assert.ok(!log.includes('secret'));
});

test('markdown: the usual parts, and only http links', () => {
    const tags = text => parse(text).map(n => n.tag);
    assert.deepEqual(tags('# A\ntext\n\n- a\n- b\n\n1. c\n\n```js\nx < 1\n```\n> q\n\n---\n|a|b|\n|-|-|\n|1|2|'), ['h3', 'p', 'ul', 'ol', 'pre', 'blockquote', 'hr', 'table']);
    assert.deepEqual(parse('- a\n  - b\n- c')[0].children.length, 2);
    assert.deepEqual(parse('```\n# not a title'), [{ tag: 'pre', children: [{ tag: 'code', children: ['# not a title'] }] }]);
    assert.deepEqual(inline('a **b** `c*d*`'), ['a ', { tag: 'strong', children: ['b'] }, ' ', { tag: 'code', children: ['c*d*'] }]);
    assert.deepEqual(inline('[x](javascript:alert(1))'), ['[x](javascript:alert(1))']);
    assert.deepEqual(inline('see https://a.b/c.'), ['see ', { tag: 'a', children: ['https://a.b/c'], href: 'https://a.b/c' }, '.']);
    assert.deepEqual(inline('<img src=x onerror=1>'), ['<img src=x onerror=1>']);
    // Every line is taken, whatever it is: a loop here would hang the page
    for (const odd of ['|', '- ', '-', '  - x\n- y', '|a|\n', '>', '#', '1.', '- a\n\nb', '- a\n\n  b\n   - c']) parse(odd);
});

test('a chat remembers the tickets its messages name', async () => {
    const { runner, saved } = runner_with();
    const id = await runner.send(null, 'Look at O/r#12');
    await runner.send(id, 'and https://github.com/o/r/pull/13, then o/r#12 again');
    assert.deepEqual(runner.list()[0].tickets, ['o/r#12', 'o/r#13']);
    assert.deepEqual(saved.at(-1)[0].tickets, ['o/r#12', 'o/r#13']);
    // A list saved before there were any
    const old = runner_with({ load: () => [{ id: 'a', title: 'x', at: 1 }] });
    assert.deepEqual(old.runner.list()[0].tickets, []);
});
