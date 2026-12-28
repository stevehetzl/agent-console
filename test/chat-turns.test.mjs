// The browser's record of which chats are answering and which wait to send (#400, lib/chat-turns.mjs),
// and the console's rules for a message the bridge didn't take (lib/agent-chat.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { place_free, refusal_wait, waiting_note } from '../lib/agent-chat.mjs';
import { PANEL_KEY, chat_turns, is_panel_key, panel_key } from '../lib/chat-turns.mjs';
import { add_tab, close_tab, fresh_tabs, open_tab } from '../lib/chat-tabs.mjs';

/** Turns with a clock the test ticks by hand; `tick` also lets the asked bridge answer. */
function setup() {
    let timers = [];
    const turns = chat_turns({
        later: fn => {
            const timer = { fn };
            timers.push(timer);
            return timer;
        },
        cancel: timer => {
            timers = timers.filter(t => t !== timer);
        }
    });
    const settle = () => new Promise(done => setImmediate(done));
    const tick = async () => {
        for (const t of timers.splice(0)) t.fn();
        await settle();
    };
    /** A waiting chat: whether there's a place is `chat.place`; it records what it did. */
    const sent = [];
    const chat = key => {
        const it = {
            place: false,
            asked: 0,
            wait: () =>
                turns.wait(
                    key,
                    async () => {
                        it.asked++;
                        return it.place;
                    },
                    () => {
                        sent.push(key);
                        turns.start(key);
                    }
                )
        };
        return it;
    };
    return { turns, tick, settle, chat, sent, timers: () => timers.length };
}

test('chat_turns: several chats answer at once, each ending alone', () => {
    const { turns } = setup();
    const heard = [];
    let ended = 0;
    turns.subscribe(answering => heard.push(answering));
    turns.on_end(() => ended++);
    turns.start('a');
    turns.start('b');
    turns.start('a');
    assert.deepEqual(turns.answering(), ['a', 'b']);
    turns.end('a');
    assert.deepEqual(turns.answering(), ['b']);
    turns.end('a');
    assert.equal(ended, 1);
    assert.deepEqual(heard, [['a'], ['a', 'b'], ['b']]);
});

test('chat_turns: a refused message ends no turn', () => {
    const { turns } = setup();
    let ended = 0;
    turns.on_end(() => ended++);
    turns.start('a');
    turns.refused('a');
    assert.deepEqual(turns.answering(), []);
    assert.equal(ended, 0);
});

test('chat_turns: a waiting message is sent once the bridge has a place, and not before', async () => {
    const { turns, tick, chat, sent, timers } = setup();
    const a = chat('a');
    a.wait();
    assert.deepEqual(turns.busy(), ['a']);
    assert.deepEqual(turns.answering(), []);
    await tick();
    await tick();
    assert.deepEqual(sent, []);
    assert.equal(a.asked, 2);
    a.place = true;
    await tick();
    assert.deepEqual(sent, ['a']);
    // Sent: nothing is asked for it again while the bridge takes it
    await tick();
    assert.equal(a.asked, 3);
    turns.drop('a');
    assert.equal(timers(), 0);
});

test('chat_turns: a turn ending here asks at once, the longest waiting first, one at a time', async () => {
    const { turns, tick, settle, chat, sent } = setup();
    const [a, b] = [chat('a'), chat('b')];
    turns.start('x');
    a.wait();
    b.wait();
    a.place = b.place = true;
    turns.end('x');
    await settle();
    assert.deepEqual(sent, ['a']);
    await tick();
    assert.deepEqual(sent, ['a', 'b']);
});

test('chat_turns: one that must still wait doesn’t hold up the next', async () => {
    const { tick, chat, sent } = setup();
    const [a, b] = [chat('a'), chat('b')];
    a.wait();
    b.wait();
    b.place = true;
    await tick();
    assert.deepEqual(sent, ['b']);
});

test('chat_turns: refused again, it keeps its place in the line', async () => {
    const { turns, tick, chat, sent } = setup();
    const [a, b] = [chat('a'), chat('b')];
    a.wait();
    b.wait();
    a.place = true;
    await tick();
    turns.refused('a');
    a.wait();
    b.place = true;
    await tick();
    assert.deepEqual(sent, ['a', 'a']);
});

test('chat_turns: a dropped message is never sent, also while the bridge is asked', async () => {
    const { turns, tick, sent } = setup();
    let answer;
    turns.wait('a', () => new Promise(done => (answer = done)), () => sent.push('a'));
    await tick();
    turns.drop('a');
    answer(true);
    await tick();
    assert.deepEqual(sent, []);
    assert.deepEqual(turns.busy(), []);
});

test('chat_turns: an unreachable bridge leaves the message waiting', async () => {
    const { turns, tick, sent } = setup();
    let reachable = false;
    turns.wait(
        'a',
        async () => {
            if (!reachable) throw new TypeError('offline');
            return true;
        },
        () => sent.push('a')
    );
    await tick();
    assert.deepEqual(turns.busy(), ['a']);
    reachable = true;
    await tick();
    assert.deepEqual(sent, ['a']);
});

test('refusal_wait: the bridge’s refusals wait, any other answer is an error', () => {
    assert.deepEqual(refusal_wait(429, { wait: 'full', max_turns: 3 }), { kind: 'full', max: 3 });
    assert.deepEqual(refusal_wait(409, { wait: 'conversation', max_turns: 3 }), { kind: 'conversation', max: 3 });
    assert.deepEqual(refusal_wait(429, { wait: 'updating', max_turns: 3 }), { kind: 'updating', max: 3 });
    // A bridge not restarted: busy, one at a time
    assert.deepEqual(refusal_wait(429, { error: 'busy with another plan' }), { kind: 'full', max: null });
    assert.deepEqual(refusal_wait(429, null), { kind: 'full', max: null });
    for (const status of [200, 400, 403, 404, 500]) assert.equal(refusal_wait(status, {}), null, String(status));
});

test('place_free: a place under the limit, and the conversation not answering', () => {
    const health = { ok: true, busy: true, turns: 2, max_turns: 3, answering: ['c1', 'c2'], updating: false };
    assert.equal(place_free(health, null), true);
    assert.equal(place_free(health, 'c3'), true);
    assert.equal(place_free(health, 'c1'), false);
    assert.equal(place_free({ ...health, turns: 3 }, null), false);
    assert.equal(place_free({ ...health, updating: true }, null), false);
    assert.equal(place_free({ ok: true, busy: true }, null), false);
    assert.equal(place_free({ ok: true, busy: false }, 'c1'), true);
    assert.equal(place_free(null, null), false);
});

test('waiting_note: says what the message waits for', () => {
    assert.match(waiting_note({ kind: 'full', max: 3 }), /full \(3 replies at once\)/);
    assert.match(waiting_note({ kind: 'full', max: 1 }), /\(1 reply at once\)/);
    assert.equal(waiting_note({ kind: 'full', max: null }), 'Sends when the other reply ends');
    assert.match(waiting_note({ kind: 'conversation', max: 3 }), /this conversation/);
    assert.match(waiting_note({ kind: 'updating', max: 3 }), /updated its repos/);
});

test('PANEL_KEY: never one of a chat tab’s keys (base 36)', () => {
    assert.doesNotMatch(PANEL_KEY, /^[0-9a-z]*$/);
});

test('is_panel_key: a panel tab’s key, never a page tab’s or nobody', () => {
    assert.equal(is_panel_key(panel_key('k3j9')), true);
    for (const key of ['k3j9', 'agentpanel', PANEL_KEY, '', null, undefined]) {
        assert.equal(is_panel_key(key), false, String(key));
    }
});

test('panel tabs: every key stays a panel key as they open and close', () => {
    let n = 0;
    const make = () => panel_key(String(++n));
    let state = fresh_tabs(make);
    state = open_tab(state, 'c1', make);
    state = open_tab(state, 'c2', make);
    state = add_tab(state, make);
    assert.ok(state.tabs.every(t => is_panel_key(t.key)));
    // Closing the last one leaves a new chat, still the panel's
    for (const t of state.tabs) state = close_tab(state, t.key, make);
    assert.equal(state.tabs.length, 1);
    assert.ok(is_panel_key(state.tabs[0].key));
});
