// #375: a torn-down project's rows don't stand for a new project of the same name.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collect } from '../lib/collect.mjs';
import { JUDGES, pending, result_id } from '../lib/judges.mjs';
import { project_settings, retired_slug, SLUG } from '../lib/projects.mjs';
import { project_replays, rows_of_repo } from '../lib/replay.mjs';
import { add_project, PROJECT_TABLES, retire_rows } from '../lib/retire.mjs';

const NOW = new Date('2026-12-28T10:20:30.456Z');
const GONE = 'my-app~20261228102030';
const ROW = {
    project: 'my-app',
    name: 'my-app',
    repo: 'stevehetzl/my-app',
    agent_workflows: 'implement, review',
    agent_pr_label: 'agent-pr',
    active: 1
};
const judge = JUDGES[0];

/** What a removed `my-app` left, beside another project's rows. */
const left_behind = () => ({
    projects: [{ _id: 'p1', project: 'other', repo: 'stevehetzl/other' }],
    runs: [
        { _id: 'r1', project: 'my-app', run_id: '900-1', started_at: '2026-12-01T10:00:00.000Z' },
        { _id: 'r2', project: 'other', run_id: '901-1' }
    ],
    spans: [{ _id: 's1', run_id: '900-1' }],
    work_items: [
        { _id: 'w1', project: 'my-app', pr: 1, outcome: 'merged', escaped: 0 },
        { _id: 'w2', project: 'other', pr: 1, outcome: 'merged' }
    ],
    eval_cases: [{ _id: 'c1', project: 'my-app', case_id: 'replay-v1:stevehetzl/my-app#3', dataset: 'replay-v1' }],
    eval_results: JUDGES.map((j, i) => ({
        _id: `e${i}`,
        project: 'my-app',
        pr: 1,
        result_id: result_id('my-app', 1, j)
    }))
});

/** A fake InvokeDB over `tables`: `eq` and `empty` filters and the writes; it can't delete. */
function fake_db(tables, { fail_update = null } = {}) {
    const rows = table => (tables[table] ??= []);
    const writes = [];
    let next = 0;
    return {
        writes,
        tables,
        query_all: async (table, { filters = [] } = {}) =>
            rows(table)
                .filter(r =>
                    filters.every(f => (f.op === 'empty' ? (r[f.column] ?? '') === '' : r[f.column] === f.value))
                )
                .map(r => ({ ...r })),
        insert: async (table, added) => {
            if (added.length) writes.push(`insert ${table}`);
            rows(table).push(...added.map(r => ({ _id: `new${++next}`, ...r })));
        },
        update: async (table, changed) => {
            if (table === fail_update) throw new Error('HTTP 503');
            if (changed.length) writes.push(`update ${table}`);
            for (const c of changed) Object.assign(rows(table).find(r => r._id === c._id), c);
        }
    };
}

const under = (db, table, project) =>
    db.query_all(table, { filters: [{ column: 'project', op: 'eq', value: project }] });

test('a retired slug can never be a project', () => {
    assert.equal(retired_slug('my-app', NOW), GONE);
    assert.equal(SLUG.test(GONE), false);
    assert.throws(() => project_settings({ ...ROW, project: GONE }));
});

test('add_project moves the removed project’s rows aside, then adds the row', async () => {
    const db = fake_db(left_behind());
    const added = await add_project({ db, row: ROW, now: NOW });

    assert.deepEqual(added.retired, {
        to: GONE,
        counts: { runs: 1, work_items: 1, eval_cases: 1, eval_results: JUDGES.length }
    });
    // The new project starts with nothing; the old rows are all still there
    for (const table of PROJECT_TABLES) assert.deepEqual(await under(db, table, 'my-app'), [], table);
    assert.equal((await under(db, 'work_items', GONE))[0].pr, 1);
    assert.equal((await under(db, 'runs', GONE))[0].run_id, '900-1');
    assert.deepEqual(
        (await under(db, 'eval_results', GONE)).map(r => r.result_id),
        JUDGES.map(j => `${GONE}:pr:1:${j.judge}:v${j.version}`)
    );
    assert.deepEqual(db.tables.spans, [{ _id: 's1', run_id: '900-1' }]);
    assert.equal((await under(db, 'runs', 'other')).length, 1);
    assert.equal((await under(db, 'work_items', 'other')).length, 1);
    // The row is added last
    assert.equal(db.writes.at(-1), 'insert projects');
    assert.equal((await under(db, 'projects', 'my-app'))[0].agent_workflows, 'implement,review');
});

test('the new project’s PR of an old number gets its own work item and judgments', async () => {
    const db = fake_db(left_behind());
    await add_project({ db, row: ROW, now: NOW });

    const pr = {
        number: 1,
        title: 'First change',
        body: '',
        state: 'MERGED',
        createdAt: '2026-12-28T11:00:00Z',
        mergedAt: '2026-12-28T12:00:00Z',
        additions: 3,
        deletions: 1,
        headRefName: '1-first',
        repository: { nameWithOwner: ROW.repo },
        author: { login: 'claude' },
        labels: { nodes: [{ name: 'agent-pr' }] },
        timelineItems: { nodes: [] },
        closingIssuesReferences: { nodes: [] }
    };
    const gh = {
        graphql: async () => ({
            repository: { pullRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [pr] } }
        }),
        list: async () => [],
        json: async () => ({ jobs: [] }),
        job_log: async () => null
    };
    const out = await collect({ gh, db, project: project_settings(ROW), log: () => {} });
    assert.equal(out.work_items_added, 1);

    const items = await under(db, 'work_items', 'my-app');
    const done = (await under(db, 'eval_results', 'my-app')).map(r => r.result_id);
    const todo = pending(items, done, 'my-app');
    assert.deepEqual(
        todo.map(t => [t.item.pr, t.judges.length]),
        [[1, JUDGES.length]]
    );
    // and its result ids are free: no old row has them
    const taken = db.tables.eval_results.map(r => r.result_id);
    assert.equal(taken.includes(result_id('my-app', 1, judge)), false);
});

test('add_project: a slug that has a row moves nothing', async () => {
    const tables = left_behind();
    tables.projects.push({ _id: 'p2', project: 'my-app', repo: ROW.repo });
    const db = fake_db(tables);
    await assert.rejects(add_project({ db, row: ROW, now: NOW }), /exists already/);
    assert.deepEqual(db.writes, []);
});

test('add_project: a protected repo keeps the rows under its slug', async () => {
    const db = fake_db(left_behind());
    const added = await add_project({ db, row: { ...ROW, repo: 'stevehetzl/agent-console' }, now: NOW });
    assert.equal(added.retired, null);
    assert.deepEqual(db.writes, ['insert projects']);
});

test('add_project: a new name moves nothing', async () => {
    const db = fake_db(left_behind());
    const added = await add_project({ db, row: { ...ROW, project: 'fresh' }, now: NOW });
    assert.equal(added.retired, null);
    assert.deepEqual(db.writes, ['insert projects']);
});

test('add_project: a dry run says what would move and writes nothing', async () => {
    const db = fake_db(left_behind());
    const added = await add_project({ db, row: ROW, now: NOW, dry_run: true });
    assert.equal(added.retired?.counts.work_items, 1);
    assert.deepEqual(db.writes, []);
});

test('add_project: a failed move adds no row, and a second go finishes it', async () => {
    const db = fake_db(left_behind(), { fail_update: 'eval_results' });
    await assert.rejects(add_project({ db, row: ROW, now: NOW }), /503/);
    assert.deepEqual(await under(db, 'projects', 'my-app'), []);

    const again = fake_db(db.tables);
    const added = await add_project({ db: again, row: ROW, now: new Date('2026-12-28T11:00:00Z') });
    assert.deepEqual(added.retired?.counts, { eval_results: JUDGES.length });
    assert.deepEqual(await under(again, 'eval_results', 'my-app'), []);
});

test('retire_rows refuses an empty or already retired slug', async () => {
    const db = fake_db(left_behind());
    await assert.rejects(retire_rows({ db, slug: '' }));
    await assert.rejects(retire_rows({ db, slug: GONE }));
    assert.deepEqual(db.writes, []);
});

test('the Replays tab and its comparison leave a removed project’s cases out', () => {
    const cases = [
        { case_id: 'replay-v1:stevehetzl/my-app#3', dataset: 'replay-v1', project: GONE },
        { case_id: 'replay-v2:stevehetzl/my-app#1', dataset: 'replay-v2', project: 'my-app' }
    ];
    const items = [
        { case_id: cases[0].case_id, replay_label: 'old', pr: 10 },
        { case_id: cases[1].case_id, replay_label: 'new', pr: 11 }
    ];
    assert.deepEqual(rows_of_repo(items, cases, ROW.repo), [items[1]]);
    const tab = project_replays(items, cases, ROW.repo);
    assert.deepEqual(tab.datasets, [{ dataset: 'replay-v2', cases: 1 }]);
    assert.deepEqual(
        tab.labels.map(l => l.label),
        ['new']
    );
});
