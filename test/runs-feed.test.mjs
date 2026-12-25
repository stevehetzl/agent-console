import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    agents_of,
    drop_finished,
    filter_href,
    filters_text,
    find_chosen,
    job_of,
    live_entries,
    needs_you_keys,
    page_runs,
    parse_view,
    run_projects,
    run_ticket,
    runs_href,
    stored_entries,
    stored_query
} from '../lib/runs-feed.mjs';
import { fetch_live, live_from_rows, live_rows } from '../lib/live-copy.mjs';

const projects = [
    { project: 'alpha', name: 'Alpha', repo: 'me/Alpha', agent_workflows: ['implement', 'review'] },
    { project: 'beta', name: 'Beta', repo: 'me/beta', agent_workflows: ['review', 'repair'] }
];

const view = (o = {}) => ({ status: 'all', project: '', agent: '', run: '', cursor: '', ...o });

const live = (o = {}) => ({
    repo: 'me/alpha',
    id: 100,
    agent: 'implement',
    status: 'in_progress',
    started_at: '2026-12-25T10:00:00Z',
    url: 'https://github.com/me/alpha/actions/runs/100',
    pr: null,
    issue: 5,
    ...o
});

const stored = (o = {}) => ({
    run_id: '90-1',
    agent: 'review',
    issue: 5,
    pr: 6,
    model: 'claude',
    started_at: '2026-12-25T09:00:00.000Z',
    ended_at: '2026-12-25T09:05:00.000Z',
    duration_ms: 300000,
    num_turns: 4,
    cost_usd: 0.5,
    outcome: 'success',
    url: 'https://github.com/me/alpha/actions/runs/90/job/1',
    project: 'alpha',
    ...o
});

const row = (o = {}) => ({
    item_id: 'i',
    board: 1,
    board_title: 'Alpha',
    position: 0,
    kind: 'issue',
    repo: 'me/alpha',
    number: 5,
    title: 'Do the thing',
    state: 'open',
    status: 'Todo',
    labels: null,
    pr: null,
    updated_at: '2026-12-25T00:00:00.000Z',
    closed_at: null,
    ...o
});

test('run_projects leaves out the replay project and the sandbox', () => {
    const all = [
        ...projects,
        { project: 'replay', name: 'Replay', repo: 'me/x', agent_workflows: [] },
        { project: 'box', name: 'Box', repo: 'stevehetzl/pipeline-sandbox', agent_workflows: [] }
    ];
    assert.deepEqual(run_projects(all).map(p => p.project), ['alpha', 'beta']);
});

test('agents_of: every agent once, or one project’s', () => {
    assert.deepEqual(agents_of(projects), ['implement', 'review', 'repair']);
    assert.deepEqual(agents_of(projects, 'beta'), ['review', 'repair']);
});

test('parse_view keeps only known values', () => {
    assert.deepEqual(parse_view({}, projects), view());
    assert.deepEqual(
        parse_view(
            { status: 'failed', project: 'beta', agent: 'repair', run: '12-34', cursor: 'abc' },
            projects
        ),
        view({ status: 'failed', project: 'beta', agent: 'repair', run: '12-34', cursor: 'abc' })
    );
    assert.deepEqual(
        parse_view({ status: 'x', project: 'replay', agent: 'nope', run: '../1', cursor: 'a'.repeat(501) }, projects),
        view()
    );
    assert.equal(parse_view({ run: ['77', '88'] }, projects).run, '77');
    // Running is one page
    assert.equal(parse_view({ status: 'running', cursor: 'abc' }, projects).cursor, '');
});

test('runs_href round-trips through parse_view and leaves defaults out', () => {
    assert.equal(runs_href(view()), '/runs');
    const v = view({ status: 'needs-you', project: 'alpha', agent: 'review', cursor: '50', run: '12-34' });
    const q = Object.fromEntries(new URL(runs_href(v), 'https://x').searchParams);
    assert.deepEqual(parse_view(q, projects), v);
});

test('filter_href starts the list over and drops an agent the project lacks', () => {
    const v = view({ status: 'failed', agent: 'implement', cursor: 'abc', run: '1-2' });
    assert.equal(filter_href(v, { status: 'all' }, projects), '/runs?agent=implement');
    assert.equal(filter_href(v, { project: 'alpha' }, projects), '/runs?status=failed&project=alpha&agent=implement');
    assert.equal(filter_href(v, { project: 'beta' }, projects), '/runs?status=failed&project=beta');
    assert.equal(filter_href(v, { project: '' }, projects), '/runs?status=failed&agent=implement');
});

test('filters_text says what’s on', () => {
    assert.equal(filters_text(view({ run: '1-2', cursor: '50' }), projects), null);
    assert.equal(filters_text(view({ status: 'failed' }), projects), 'Showing only failed runs.');
    assert.equal(
        filters_text(view({ status: 'needs-you', project: 'beta', agent: 'review' }), projects),
        'Showing only runs of tickets that need you by the review agent in Beta.'
    );
});

test('needs_you_keys follows Work’s Needs you, with an issue’s linked PR', () => {
    const keys = needs_you_keys([
        row({ labels: 'needs-owner', pr: 6 }),
        row({ item_id: 'j', number: 7, labels: 'bug' }),
        // `you` alone in Backlog isn't Needs you, as on Work
        row({ item_id: 'k', number: 8, labels: 'you', status: 'Backlog' }),
        row({ item_id: 'l', board: null, kind: 'pr', repo: 'me/beta', number: 9, labels: 'hold' })
    ]);
    assert.deepEqual([...keys].sort(), ['me/alpha#5', 'me/alpha#6', 'me/beta#9']);
});

test('live_entries: the shown projects’ runs, newest first, under the filters', () => {
    const runs = [
        live(),
        live({ repo: 'me/beta', id: 101, agent: 'review', status: 'queued', started_at: '2026-12-25T11:00:00Z', issue: null, pr: 9 }),
        live({ repo: 'me/other', id: 102 })
    ];
    const all = live_entries(runs, projects);
    assert.deepEqual(all.map(e => [e.id, e.project, e.state]), [['101', 'beta', 'queued'], ['100', 'alpha', 'in_progress']]);
    assert.deepEqual(live_entries(runs, projects, view({ project: 'alpha' })).map(e => e.id), ['100']);
    assert.deepEqual(live_entries(runs, projects, view({ agent: 'review' })).map(e => e.id), ['101']);
    assert.deepEqual(live_entries(runs, projects, view({ status: 'failed' })), []);
    assert.deepEqual(live_entries(runs, projects, view({ status: 'succeeded' })), []);
    assert.equal(live_entries(runs, projects, view({ status: 'running' })).length, 2);
    const needs = new Set(['me/beta#9']);
    assert.deepEqual(live_entries(runs, projects, view({ status: 'needs-you' }), needs).map(e => e.id), ['101']);
    assert.deepEqual(live_entries(runs, projects, view({ status: 'needs-you' }), null), []);
    // Filters work together
    assert.deepEqual(live_entries(runs, projects, view({ project: 'alpha', agent: 'review' })), []);
});

test('a security-fix or deps-update run in progress is listed as going (#252)', async () => {
    const run = (id, agent, started) => ({
        id,
        path: `.github/workflows/${agent}.yml`,
        status: 'in_progress',
        head_branch: 'main',
        run_started_at: started,
        html_url: `https://github.com/me/alpha/actions/runs/${id}`
    });
    const gh = {
        json: async path => {
            if (path.includes('status=in_progress')) {
                return {
                    workflow_runs: [
                        run(200, 'security-fix', '2026-12-25T10:00:30Z'),
                        run(201, 'deps-update', '2026-12-25T10:00:00Z')
                    ]
                };
            }
            if (path.includes('/actions/runs')) return { workflow_runs: [] };
            if (path.includes('/pulls')) return [];
            return { default_branch: 'main' };
        }
    };
    // As the refresh reads GitHub and stores the copy, and the page reads it back
    const now = Date.parse('2026-12-25T10:01:00Z');
    const copy = live_from_rows(live_rows(await fetch_live(gh, ['me/alpha']), now), now);
    const going = live_entries(copy.runs, projects, view({ status: 'running' }));
    assert.deepEqual(
        going.map(e => [e.agent, e.state, e.issue, e.pr]),
        [
            ['security-fix', 'in_progress', null, null],
            ['deps-update', 'in_progress', null, null]
        ]
    );
    assert.equal(run_ticket(going[0], []), null);
    // Not also among the default branch's CI and deploys
    assert.deepEqual(copy.branch_runs, []);
});

test('stored_entries: a shown project’s rows only', () => {
    const entries = stored_entries([stored(), stored({ project: 'replay', run_id: '1-1' })], projects);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].id, '90-1');
    assert.equal(entries[0].repo, 'me/Alpha');
    assert.equal(entries[0].state, 'success');
    assert.equal(entries[0].live, false);
});

test('drop_finished: a run already stored isn’t also running; a rerun is', () => {
    const going = live_entries([live()], projects);
    const done = stored_entries(
        [stored({ run_id: '100-1', started_at: '2026-12-25T10:00:05Z', ended_at: '2026-12-25T10:04:00Z' })],
        projects
    );
    assert.deepEqual(drop_finished(going, done), []);
    // The stored attempt ended before this one started
    const earlier = stored_entries(
        [stored({ run_id: '100-1', started_at: '2026-12-25T08:00:00Z', ended_at: '2026-12-25T08:05:00Z' })],
        projects
    );
    assert.equal(drop_finished(going, earlier).length, 1);
    // 1000 is another run, not a job of 100
    const other = stored_entries([stored({ run_id: '1000-1', ended_at: '2026-12-25T11:00:00Z' })], projects);
    assert.equal(drop_finished(going, other).length, 1);
});

test('stored_query: a page, the Needs you tickets, or nothing', () => {
    assert.deepEqual(stored_query(view({ status: 'running' }), projects, null), { kind: 'none' });
    assert.deepEqual(stored_query(view(), projects, null), {
        kind: 'page',
        projects: ['alpha', 'beta'],
        agent: '',
        outcome: ''
    });
    assert.deepEqual(stored_query(view({ status: 'failed', project: 'beta', agent: 'repair' }), projects, null), {
        kind: 'page',
        projects: ['beta'],
        agent: 'repair',
        outcome: 'error'
    });
    assert.equal(stored_query(view({ status: 'succeeded' }), projects, null).outcome, 'success');
    assert.deepEqual(stored_query(view({ status: 'needs-you' }), projects, null), { kind: 'unknown' });
    const needs = new Set(['me/alpha#6', 'me/alpha#5', 'me/gone#1']);
    assert.deepEqual(stored_query(view({ status: 'needs-you', agent: 'review' }), projects, needs), {
        kind: 'tickets',
        tickets: [{ project: 'alpha', numbers: [5, 6] }],
        agent: 'review'
    });
    assert.deepEqual(stored_query(view({ status: 'needs-you', project: 'beta' }), projects, needs).tickets, []);
});

test('page_runs: each run once, newest first, a page at a time', () => {
    const runs = [
        stored({ run_id: '1-1', started_at: '2026-12-01T00:00:00Z' }),
        stored({ run_id: '3-1', started_at: '2026-12-03T00:00:00Z' }),
        stored({ run_id: '1-1', started_at: '2026-12-01T00:00:00Z' }),
        stored({ run_id: '2-1', started_at: '2026-12-02T00:00:00Z' })
    ];
    const first = page_runs(runs, '', 2);
    assert.deepEqual(first.data.map(r => r.run_id), ['3-1', '2-1']);
    assert.equal(first.next_cursor, '2');
    const second = page_runs(runs, first.next_cursor, 2);
    assert.deepEqual(second.data.map(r => r.run_id), ['1-1']);
    assert.equal(second.next_cursor, null);
    assert.equal(page_runs(runs, 'junk', 2).data[0].run_id, '3-1');
});

test('find_chosen: live, stored, finished since, or to look up', () => {
    const going = live_entries([live()], projects);
    const done = stored_entries([stored()], projects);
    assert.equal(find_chosen('100', going, done).entry, going[0]);
    assert.equal(find_chosen('90-1', going, done).entry, done[0]);
    // The live link of a run that has finished
    assert.equal(find_chosen('90', going, done).entry, done[0]);
    assert.deepEqual(find_chosen('7-7', going, done), { entry: null, lookup: '7-7' });
    // A live link to a run that finished and isn't among those at hand is read too
    assert.deepEqual(find_chosen('9', going, done), { entry: null, lookup: '9' });
    assert.deepEqual(find_chosen('90', [], []), { entry: null, lookup: '90' });
    assert.deepEqual(find_chosen('', going, done), { entry: null, lookup: null });
});

test('job_of: a workflow run’s newest stored job', () => {
    const runs = [
        stored({ run_id: '90-1', started_at: '2026-12-25T09:00:00Z' }),
        stored({ run_id: '90-2', started_at: '2026-12-25T10:00:00Z' }),
        stored({ run_id: '900-3', started_at: '2026-12-25T11:00:00Z' })
    ];
    assert.equal(job_of(runs, '90'), '90-2');
    assert.equal(job_of(runs, '9'), null);
});

test('run_ticket: the issue else the PR, its title and its page on Work', () => {
    const rows = [row({ pr: 6 }), row({ item_id: 'p', kind: 'pr', number: 12, title: 'A dependency update' })];
    const entry = o => ({ repo: 'me/Alpha', issue: null, pr: null, ...o });
    assert.deepEqual(run_ticket(entry({ issue: 5, pr: 6 }), rows), {
        kind: 'issue',
        number: 5,
        title: 'Do the thing',
        page: '/boards/alpha/5'
    });
    assert.deepEqual(run_ticket(entry({ pr: 12 }), rows), {
        kind: 'pr',
        number: 12,
        title: 'A dependency update',
        page: '/boards/alpha/12'
    });
    // A PR off the boards takes its issue's title and page
    assert.deepEqual(run_ticket(entry({ pr: 6 }), rows), {
        kind: 'pr',
        number: 6,
        title: 'Do the thing',
        page: '/boards/alpha/5'
    });
    assert.deepEqual(run_ticket(entry({ issue: 99 }), rows), { kind: 'issue', number: 99, title: null, page: null });
    // Another owner's repo of the same name isn't this ticket
    assert.equal(run_ticket(entry({ repo: 'you/alpha', issue: 5 }), rows).page, null);
    assert.equal(run_ticket(entry({}), rows), null);
});
