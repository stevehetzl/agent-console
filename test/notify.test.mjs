import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agent_done, notify_diff, notify_enabled, NOTIFY_GAP_MS } from '../lib/notify.mjs';

const NOW = Date.parse('2026-12-11T12:00:00Z');
const MIN = 60_000;

let n = 500;
const item = (o = {}) => ({
    item_id: `I_${++n}`,
    board: 1,
    board_title: 'invoke-db',
    position: n,
    kind: 'issue',
    repo: 'stevehetzl/invoke-db',
    number: n,
    title: `Item ${n}`,
    url: `https://github.com/stevehetzl/invoke-db/issues/${n}`,
    state: 'open',
    status: 'Todo',
    labels: null,
    pr: null,
    pr_state: null,
    updated_at: '2026-12-11T10:00:00.000Z',
    closed_at: null,
    ...o
});

/** A tick after `prev` was recorded a minute ago. */
const tick = (rows_before, rows_after, o = {}) => {
    const first = notify_diff(null, rows_before, { now: NOW - MIN });
    return notify_diff(first.state, rows_after, { now: NOW, ...o });
};

test('the first run records the state and sends nothing', () => {
    const rows = [item({ labels: 'agent', state: 'closed', closed_at: '2026-12-11T11:00:00Z' })];
    const out = notify_diff(null, rows, { now: NOW });
    assert.deepEqual(out.messages, []);
    assert.equal(out.state.at, NOW);
    assert.equal(out.state.done.length, 1);
    // nothing changes on the next tick either
    assert.deepEqual(notify_diff(out.state, rows, { now: NOW + MIN }).messages, []);
});

test('after a gap over an hour it records again without sending', () => {
    const open = item({ labels: 'agent' });
    const prev = notify_diff(null, [open], { now: NOW - NOTIFY_GAP_MS - MIN }).state;
    const closed = { ...open, state: 'closed', closed_at: '2026-12-11T11:59:00Z' };
    const out = notify_diff(prev, [closed], { now: NOW });
    assert.deepEqual(out.messages, []);
    assert.equal(out.state.done.length, 1);
});

test('an agent issue moving to Done is sent once, with its merged PR', () => {
    const open = item({
        number: 512,
        title: 'Export rows as CSV',
        url: 'https://github.com/stevehetzl/invoke-db/issues/512',
        labels: 'agent',
        pr: 513,
        pr_state: 'open'
    });
    const done = { ...open, state: 'closed', closed_at: '2026-12-11T11:59:00Z', pr_state: 'merged' };
    // the PR is on the board too: said with the issue, not twice
    const pr_open = item({ kind: 'pr', number: 513, labels: 'agent-pr' });
    const pr_merged = { ...pr_open, state: 'merged', closed_at: '2026-12-11T11:59:00Z' };
    const out = tick([open, pr_open], [done, pr_merged]);
    assert.equal(out.messages.length, 1);
    assert.equal(
        out.messages[0],
        '✅ invoke-db#512 Export rows as CSV: done (PR #513 merged)\nhttps://github.com/stevehetzl/invoke-db/issues/512'
    );
    assert.deepEqual(notify_diff(out.state, [done, pr_merged], { now: NOW + MIN }).messages, []);
});

test('a merged agent PR alone is sent; a Done issue without agent, or a closed PR, is not', () => {
    const pr = item({ kind: 'pr', number: 600, labels: 'agent-pr', title: 'Fix it' });
    const plain = item({ labels: 'bug' });
    const other = item({ kind: 'pr', labels: 'agent-pr' });
    const out = tick(
        [pr, plain, other],
        [
            { ...pr, state: 'merged' },
            { ...plain, state: 'closed' },
            { ...other, state: 'closed' }
        ]
    );
    assert.equal(out.messages.length, 1);
    assert.match(out.messages[0], /^✅ invoke-db#600 Fix it: merged\n/);
    assert.equal(agent_done({ ...other, state: 'closed' }), false);
});

test('an item newly in Needs you is sent with why and its link; again after it leaves and comes back', () => {
    const pr = item({
        kind: 'pr',
        board: null,
        repo: 'stevehetzl/agent-console',
        number: 215,
        title: 'Notify',
        url: 'https://github.com/stevehetzl/agent-console/pull/215',
        labels: 'agent-pr, review-ok'
    });
    const held = { ...pr, labels: 'agent-pr, review-ok, needs-owner' };
    const out = tick([pr], [held]);
    assert.deepEqual(out.messages, [
        '⚠️ agent-console#215 Notify: needs you: PR #215 needs-owner (Ready to merge)\nhttps://github.com/stevehetzl/agent-console/pull/215'
    ]);
    // the live copy's state wins: conflicts
    const live = {
        enabled: true,
        runs: [],
        failed: [],
        prs: { 'stevehetzl/agent-console': { 215: { labels: ['needs-owner'], ci: 'success', mergeable: 'conflicting' } } }
    };
    assert.match(tick([pr], [held], { live }).messages[0], /needs-owner \(Conflicts\)/);
    // still there: nothing; gone, then back: sent again
    const still = notify_diff(out.state, [held], { now: NOW + MIN });
    assert.deepEqual(still.messages, []);
    const gone = notify_diff(still.state, [pr], { now: NOW + 2 * MIN });
    assert.deepEqual(gone.messages, []);
    const back = notify_diff(gone.state, [held], { now: NOW + 3 * MIN });
    assert.equal(back.messages.length, 1);
});

test('stuck agent work and an issue labelled you are sent', () => {
    const a = item({ labels: 'agent' });
    const b = item({ title: 'Decide' });
    const out = tick([a, b], [{ ...a, labels: 'agent, agent-stuck' }, { ...b, labels: 'you' }]);
    assert.equal(out.messages.length, 1);
    assert.match(out.messages[0], new RegExp(`invoke-db#${a.number} .*: needs you: agent-stuck`));
    assert.match(out.messages[0], /: needs you: you\n/);
});

test('many changes in one tick make one message: 5 items, then "and N more"', () => {
    const before = Array.from({ length: 8 }, () => item({ labels: 'agent' }));
    const after = before.map(r => ({ ...r, state: 'closed', closed_at: '2026-12-11T11:59:00Z' }));
    const out = tick(before, after);
    assert.equal(out.messages.length, 1);
    assert.equal(out.messages[0].match(/✅/g).length, 5);
    assert.match(out.messages[0], /\n\nand 3 more$/);
});

test('the replay sandbox never notifies', () => {
    const r = item({ repo: 'stevehetzl/pipeline-sandbox', labels: 'agent' });
    const pr = item({ kind: 'pr', board: null, repo: 'stevehetzl/pipeline-sandbox', labels: 'agent-pr' });
    const out = tick(
        [r, pr],
        [
            { ...r, state: 'closed', closed_at: '2026-12-11T11:59:00Z' },
            { ...pr, labels: 'agent-pr, needs-owner' }
        ]
    );
    assert.deepEqual(out.messages, []);
    assert.deepEqual(out.state.done, []);
    assert.deepEqual(out.state.needs, []);
});

test('an empty read keeps the state and sends nothing', () => {
    const a = item({ labels: 'agent' });
    const first = notify_diff(null, [a], { now: NOW - MIN });
    const empty = notify_diff(first.state, [], { now: NOW });
    assert.deepEqual(empty.messages, []);
    assert.deepEqual(empty.state.done, first.state.done);
    assert.deepEqual(empty.state.needs, first.state.needs);
});

test('notify_enabled: on unless set to 0, false, no or off', () => {
    assert.equal(notify_enabled(undefined), true);
    assert.equal(notify_enabled('1'), true);
    for (const v of ['0', 'false', 'NO', ' off ']) assert.equal(notify_enabled(v), false);
});
