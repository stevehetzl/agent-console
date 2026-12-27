import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    agent_done,
    merged_pr_rows,
    merged_prs_query,
    notify_diff,
    notify_enabled,
    NOTIFY_GAP_MS,
    repo_owners
} from '../lib/notify.mjs';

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

test('a PR newly needing the owner is one message, not another for its issue (#315)', () => {
    const issue = item({ number: 290, labels: 'agent', pr: 312, pr_state: 'open' });
    const pr = item({ kind: 'pr', board: null, number: 312, title: 'The PR', labels: 'agent-pr' });
    const out = tick([issue, pr], [issue, { ...pr, labels: 'agent-pr, needs-owner' }]);
    assert.equal(out.messages.length, 1);
    assert.match(out.messages[0], /^⚠️ invoke-db#312 The PR: needs you: PR #312 needs-owner/);
    assert.doesNotMatch(out.messages[0], /#290/);
    assert.deepEqual(out.state.needs, ['stevehetzl/invoke-db#312']);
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

const merged_node = (o = {}) => ({
    number: 700,
    title: 'Bump deps',
    url: 'https://github.com/stevehetzl/invoke-db/pull/700',
    mergedAt: '2026-12-11T11:59:00Z',
    repository: { nameWithOwner: 'stevehetzl/invoke-db' },
    labels: { nodes: [{ name: 'agent-pr' }] },
    ...o
});

test('an agent PR merged off the boards, read from GitHub, is sent once', () => {
    const board = [item({ labels: 'agent' })];
    const first = notify_diff(null, board, { now: NOW - MIN, merged: [] });
    const merged = merged_pr_rows([merged_node()]);
    const out = notify_diff(first.state, board, { now: NOW, merged });
    assert.deepEqual(out.messages, [
        '✅ invoke-db#700 Bump deps: merged\nhttps://github.com/stevehetzl/invoke-db/pull/700'
    ]);
    assert.deepEqual(notify_diff(out.state, board, { now: NOW + MIN, merged }).messages, []);
});

test('a failed read of merged PRs keeps what was done, so nothing is sent twice', () => {
    const board = [item({ labels: 'agent' })];
    const merged = merged_pr_rows([merged_node()]);
    const first = notify_diff(null, board, { now: NOW - MIN, merged });
    const failed = notify_diff(first.state, board, { now: NOW, merged: null });
    assert.deepEqual(failed.messages, []);
    assert.ok(failed.state.done.includes('stevehetzl/invoke-db#700'));
    assert.deepEqual(notify_diff(failed.state, board, { now: NOW + MIN, merged }).messages, []);
});

test('merged PRs from the sandbox, or without agent-pr, are not sent', () => {
    const board = [item({ labels: 'agent' })];
    const first = notify_diff(null, board, { now: NOW - MIN });
    const merged = merged_pr_rows([
        merged_node({ repository: { nameWithOwner: 'stevehetzl/pipeline-sandbox' } }),
        merged_node({ number: 701, labels: { nodes: [{ name: 'bug' }] } })
    ]);
    assert.deepEqual(notify_diff(first.state, board, { now: NOW, merged }).messages, []);
});

test('the merged PRs search: each repo owner, agent-pr merged since the day', () => {
    assert.deepEqual(
        repo_owners([{ repo: 'b/x' }, { repo: 'a/y' }, { repo: 'b/z' }, { repo: null }]),
        ['a', 'b']
    );
    assert.equal(
        merged_prs_query('stevehetzl', NOW - 24 * 60 * MIN),
        'is:pr is:merged label:agent-pr user:stevehetzl merged:>=2026-12-10 archived:false'
    );
    const [row, ...rest] = merged_pr_rows([merged_node(), { number: null }]);
    assert.equal(rest.length, 0);
    assert.equal(row.state, 'merged');
    assert.equal(row.labels, 'agent-pr');
    assert.equal(agent_done(row), true);
});

test('a PR the agents gave up on is sent once, by its own label (#238)', () => {
    const waiting = item({ status: 'In Progress', labels: 'agent' });
    const pr = item({ item_id: 'pr:x', board: null, board_title: null, kind: 'pr', status: null, labels: 'agent-pr, agent-stuck, review-changes' });
    const out = tick([waiting], [waiting, pr]);
    assert.equal(out.messages.length, 1);
    assert.match(out.messages[0], new RegExp(`PR #${pr.number} agent-stuck`));
    assert.deepEqual(notify_diff(out.state, [waiting, pr], { now: NOW + MIN }).messages, []);
});
