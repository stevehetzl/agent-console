import { test } from 'node:test';
import assert from 'node:assert/strict';
import { add_tab, close_tab, fresh_tabs, open_tab } from '../lib/chat-tabs.mjs';
import { PANEL_KEY, is_panel_key, panel_key, turn_lock } from '../lib/turn-lock.mjs';

test('turn_lock: the first claim takes the turn, a second waits until it is released', () => {
    const lock = turn_lock();
    const started = [];
    assert.equal(lock.claim(PANEL_KEY, () => started.push('panel')), true);
    assert.equal(lock.holder(), PANEL_KEY);
    assert.equal(lock.claim('k1', () => started.push('k1')), false);
    assert.deepEqual(started, []);
    lock.release(PANEL_KEY);
    assert.equal(lock.holder(), null);
    assert.deepEqual(started, ['k1']);
});

test('turn_lock: the holder claiming again keeps it; only the holder can release', () => {
    const lock = turn_lock();
    assert.equal(lock.claim('k1', () => {}), true);
    assert.equal(lock.claim('k1', () => {}), true);
    lock.release('k2');
    assert.equal(lock.holder(), 'k1');
    lock.release('k1');
    assert.equal(lock.holder(), null);
});

test('turn_lock: waiters go oldest first, one per release; a dropped one never starts', () => {
    const lock = turn_lock();
    const started = [];
    lock.claim('k1', () => {});
    lock.claim('k2', () => started.push('k2'));
    lock.claim(PANEL_KEY, () => started.push('panel'));
    lock.claim('k3', () => started.push('k3'));
    lock.drop('k3');
    lock.release('k1');
    assert.deepEqual(started, ['k2']);
    // The waiter started takes the turn itself, as AgentChat's resume does
    lock.claim('k2', () => {});
    lock.release('k2');
    assert.deepEqual(started, ['k2', 'panel']);
});

test('turn_lock: subscribers hear each change of holder until they unsubscribe', () => {
    const lock = turn_lock();
    const heard = [];
    const stop = lock.subscribe(h => heard.push(h));
    lock.claim(PANEL_KEY, () => {});
    lock.claim(PANEL_KEY, () => {});
    lock.release(PANEL_KEY);
    stop();
    lock.claim('k1', () => {});
    assert.deepEqual(heard, [PANEL_KEY, null]);
});

test('turn_lock: a waiting start is called through `later`', () => {
    const later = [];
    const lock = turn_lock(fn => later.push(fn));
    let started = false;
    lock.claim('k1', () => {});
    lock.claim('k2', () => (started = true));
    lock.release('k1');
    assert.equal(started, false);
    later[0]();
    assert.equal(started, true);
});

test('turn_lock: busy is the holder and every waiter, one being started included', () => {
    const later = [];
    const lock = turn_lock(fn => later.push(fn));
    assert.deepEqual(lock.busy(), []);
    lock.claim('k1', () => {});
    lock.claim('k2', () => {});
    lock.claim(PANEL_KEY, () => {});
    assert.deepEqual(lock.busy(), ['k1', 'k2', PANEL_KEY]);
    lock.release('k1');
    // k2's start is scheduled, not run yet: still busy
    assert.deepEqual(lock.busy().sort(), [PANEL_KEY, 'k2'].sort());
    later[0]();
    lock.claim('k2', () => {});
    assert.deepEqual(lock.busy().sort(), [PANEL_KEY, 'k2'].sort());
});

test('turn_lock: a waiter dropped after its start was scheduled never starts', () => {
    const later = [];
    const lock = turn_lock(fn => later.push(fn));
    let started = false;
    lock.claim('k1', () => {});
    lock.claim('k2', () => (started = true));
    lock.release('k1');
    lock.drop('k2');
    assert.deepEqual(lock.busy(), []);
    later[0]();
    assert.equal(started, false);
});

test('turn_lock: on_free calls each time a turn ends, not when one is taken', () => {
    const lock = turn_lock();
    let ended = 0;
    const stop = lock.on_free(() => ended++);
    lock.claim('k1', () => {});
    lock.release('k2');
    assert.equal(ended, 0);
    lock.release('k1');
    assert.equal(ended, 1);
    stop();
    lock.claim('k1', () => {});
    lock.release('k1');
    assert.equal(ended, 1);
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
