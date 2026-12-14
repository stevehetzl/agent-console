import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cross_project, project_color, project_row } from '../lib/cross-project.mjs';
import { span_label } from '../lib/stats.mjs';

const NOW = Date.parse('2026-12-09T15:00:00Z');
const MIN = 60_000;
const DAY = 24 * 3600 * 1000;

const run = (started_at, outcome = 'success', cost_usd = 1) => ({
    started_at,
    agent: 'implement',
    outcome,
    cost_usd,
    num_turns: 10,
    duration_ms: 60000
});

/** A work item labelled at `start` that reached E2E `total` minutes later. */
function item(start, total = 60, extra = {}) {
    const t0 = Date.parse(start);
    const iso = ms => new Date(ms).toISOString();
    return {
        pr: 1,
        outcome: 'merged',
        labelled_at: iso(t0),
        pr_opened_at: iso(t0 + 10 * MIN),
        first_ci_at: iso(t0 + 20 * MIN),
        first_verdict_at: iso(t0 + 20 * MIN),
        merged_at: iso(t0 + 30 * MIN),
        deployed_at: iso(t0 + 40 * MIN),
        e2e_at: iso(t0 + total * MIN),
        ...extra
    };
}

const project = (slug, runs, items = [], label = 'agent-pr') => ({
    project: slug,
    name: slug.toUpperCase(),
    repo: `o/${slug}`,
    agent_pr_label: label,
    agent_workflows: ['implement'],
    runs,
    items
});

const busy = project(
    'busy',
    [
        run('2026-12-09T10:00:00Z'),
        run('2026-12-08T10:00:00Z', 'error', 2),
        run('2026-12-08T11:00:00Z', 'cancelled', 0.5)
    ],
    [
        item('2026-12-08T09:00:00Z', 60, { escaped: 0 }),
        item('2026-11-20T09:00:00Z', 120, { escaped: 1 })
    ]
);
const other = project('other', [run('2026-12-09T12:00:00Z', 'success', 3)], [item('2026-12-09T08:00:00Z', 90)]);
// Quiet: its last run was months ago
const quiet = project('quiet', [run('2026-06-01T10:00:00Z', 'success', 5)], [], null);
const empty = project('empty', [], [], null);
const replay = project('replay', [run('2026-12-09T09:00:00Z', 'success', 100)], [item('2026-12-09T08:00:00Z')]);

test('cross_project: several projects stack per day, and the replay project never counts', () => {
    const c = cross_project([busy, other, quiet, empty, replay], { days: 7, now: NOW });
    assert.equal(c.size, 'day');
    assert.equal(c.buckets.length, 7);
    assert.equal(c.buckets[0].start, '2026-12-03');
    const last = c.buckets[6];
    assert.deepEqual(last.runs, { busy: 1, other: 1, quiet: 0, empty: 0 });
    assert.deepEqual(last.cost, { busy: 1, other: 3, quiet: 0, empty: 0 });
    assert.equal(last.success_rate, 1);
    const prev = c.buckets[5];
    assert.equal(prev.success_rate, 0, 'the cancelled run is left out');
    assert.equal(prev.judged, 1);
    assert.equal(c.buckets[0].success_rate, null, 'a day with no runs has no rate');
    assert.deepEqual([last.succeeded, last.failed], [2, 0]);
    assert.deepEqual([prev.succeeded, prev.failed], [0, 1], 'the cancelled run counts in neither');
    assert.deepEqual([c.buckets[0].succeeded, c.buckets[0].failed], [0, 0]);
    assert.deepEqual(
        c.series.map(s => s.key),
        ['busy', 'other'],
        'only projects with runs in the range get a series'
    );
    assert.equal(c.totals.runs, 4);
    assert.equal(c.totals.cost, 6.5);
    assert.equal(c.totals.success_rate, 2 / 3);
    assert.equal(c.totals.merged, 2, 'the replay’s item and the old one are left out');
    assert.equal(c.signal.items, 2);
    assert.equal(c.totals.signal_median, 75 * MIN);
    assert.equal(c.totals.escape_rate, 0);
    assert.equal(c.totals.decided, 1);
    assert.ok(!c.rows.some(r => r.project === 'replay'));
});

test('cross_project: the table follows the range, with the quiet rule only for 7/30/90', () => {
    const c = cross_project([busy, quiet, empty], { days: 30, now: NOW });
    const q = c.rows.find(r => r.project === 'quiet');
    assert.equal(q.quiet, true);
    assert.equal(q.runs, 1, 'a quiet project shows the 30 days up to its last run');
    assert.equal(c.totals.runs, 3, 'but the charts and tiles stay on the real range');
    assert.deepEqual(c.series.map(s => s.key), ['busy']);
    const e = c.rows.find(r => r.project === 'empty');
    assert.deepEqual(
        [e.runs, e.cost, e.success_rate, e.last_ms, e.quiet],
        [0, 0, null, null, false],
        'a project with no runs'
    );
    const week = cross_project([busy], { days: 7, now: NOW }).rows[0];
    assert.equal(week.runs, 3);
});

test('cross_project: All counts every run, starts at the first one, in weeks, and nothing is quiet', () => {
    const c = cross_project([busy, other, quiet, empty], { days: 0, now: NOW });
    assert.equal(c.size, 'week');
    assert.equal(c.buckets[0].start, '2026-06-01', 'the Monday of the first run’s week');
    assert.equal(c.first, Date.parse('2026-06-01T10:00:00Z'));
    assert.equal(c.totals.runs, 5);
    assert.equal(c.totals.merged, 3);
    assert.equal(c.signal.size, 'day', 'time to signal buckets from its own first item');
    assert.equal(c.signal.buckets[0].start, '2026-11-20');
    assert.equal(c.signal.first, Date.parse('2026-11-20'));
    assert.equal(c.totals.escape_rate, 0.5);
    assert.ok(c.rows.every(r => !r.quiet));
    assert.equal(c.rows.find(r => r.project === 'quiet').runs, 1);
});

test('cross_project: a range with nothing in it', () => {
    const c = cross_project([quiet, empty], { days: 7, now: NOW });
    assert.equal(c.totals.runs, 0);
    assert.equal(c.totals.cost, 0);
    assert.equal(c.totals.success_rate, null);
    assert.equal(c.totals.merged, 0);
    assert.equal(c.totals.signal_median, null);
    assert.equal(c.totals.escape_rate, null);
    assert.deepEqual(c.series, []);
    assert.equal(c.signal.projects, 0);
    assert.equal(c.signal.items, 0);
    assert.ok(c.buckets.every(b => b.success_rate === null));

    const none = cross_project([], { days: 0, now: NOW });
    assert.equal(none.buckets.length, 1);
    assert.equal(none.first, NOW);
    assert.deepEqual(none.rows, []);
});

test('project_row and project_color', () => {
    assert.equal(project_row(busy, { days: 0, now: NOW }).runs, 3);
    assert.equal(project_color(0), 'var(--series-1)');
    assert.equal(project_color(8), 'var(--series-1)');
});

test('span_label names the dates a chart covers', () => {
    assert.equal(span_label(Date.parse('2026-03-02'), NOW), 'Mar 2026 – Dec 2026');
    assert.equal(span_label(NOW - 29 * DAY, NOW), 'Nov 10 – Dec 9, 2026');
    assert.equal(span_label(Date.parse('2025-12-28'), Date.parse('2026-01-03')), 'Dec 28, 2025 – Jan 3, 2026');
    assert.equal(span_label(NOW, NOW), 'Dec 9, 2026');
    assert.equal(span_label(NaN, NOW), '');
});

test('cross_project: a project on the sandbox repo never counts, whatever its slug (#209)', () => {
    const sandbox = {
        ...project('bench', [run('2026-12-09T09:00:00Z', 'success', 100)], [item('2026-12-09T08:00:00Z')]),
        repo: 'stevehetzl/pipeline-sandbox'
    };
    const c = cross_project([other, sandbox], { days: 7, now: NOW });
    assert.equal(c.totals.runs, 1);
    assert.equal(c.totals.cost, 3);
    assert.equal(c.totals.merged, 1);
    assert.deepEqual(c.buckets[6].runs, { other: 1 });
    assert.deepEqual(c.rows.map(r => r.project), ['other']);
});
