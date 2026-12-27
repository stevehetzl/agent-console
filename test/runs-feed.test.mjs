import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    agents_of,
    drop_finished,
    filter_href,
    filters_of,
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

const view = (o = {}) => ({ status: [], project: [], agent: [], needs: false, run: '', cursor: '', ...o });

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

test('agents_of: every agent once, or the chosen projects’', () => {
    assert.deepEqual(agents_of(projects), ['implement', 'review', 'repair']);
    assert.deepEqual(agents_of(projects, ['beta']), ['review', 'repair']);
    assert.deepEqual(agents_of(projects, ['beta', 'alpha']), ['implement', 'review', 'repair']);
});

/** The query Next gives a page for a URL: a repeated parameter as a list. */
const query_of = href => {
    const q = new URL(href, 'https://x').searchParams;
    return Object.fromEntries([...new Set(q.keys())].map(k => [k, q.getAll(k).length > 1 ? q.getAll(k) : q.get(k)]));
};

test('filters_of: none or every box ticked narrows nothing', () => {
    const none = { status: [], project: [], agent: [] };
    assert.deepEqual(filters_of(view(), projects), none);
    const every = view({
        status: ['running', 'succeeded', 'failed'],
        project: ['alpha', 'beta'],
        agent: ['implement', 'review', 'repair']
    });
    assert.deepEqual(filters_of(every, projects), none);
    // Every agent of the chosen projects is all of them
    assert.deepEqual(filters_of(view({ project: ['beta'], agent: ['review', 'repair'] }), projects), {
        ...none,
        project: ['beta']
    });
    assert.deepEqual(filters_of(view({ status: ['running', 'failed'], agent: ['review'] }), projects), {
        status: ['running', 'failed'],
        project: [],
        agent: ['review']
    });
});

test('parse_view reads repeated parameters, in the options’ order', () => {
    assert.deepEqual(parse_view({}, projects), view());
    assert.deepEqual(
        parse_view(
            {
                status: ['failed', 'running', 'failed'],
                project: ['beta', 'alpha'],
                agent: ['repair', 'implement'],
                needs: 'you',
                run: '12-34',
                cursor: 'abc'
            },
            projects
        ),
        view({
            status: ['running', 'failed'],
            project: ['alpha', 'beta'],
            agent: ['implement', 'repair'],
            needs: true,
            run: '12-34',
            cursor: 'abc'
        })
    );
});

test('parse_view keeps old links working', () => {
    assert.deepEqual(
        parse_view({ status: 'failed', project: 'beta', agent: 'repair' }, projects),
        view({ status: ['failed'], project: ['beta'], agent: ['repair'] })
    );
    assert.deepEqual(parse_view({ status: 'needs-you' }, projects), view({ needs: true }));
    assert.deepEqual(parse_view({ status: 'all' }, projects), view());
    assert.deepEqual(
        parse_view({ status: ['needs-you', 'failed'] }, projects),
        view({ status: ['failed'], needs: true })
    );
});

test('parse_view ignores unknown values and agents no chosen project has', () => {
    assert.deepEqual(
        parse_view(
            { status: 'x', project: 'replay', agent: 'nope', needs: 'them', run: '../1', cursor: 'a'.repeat(501) },
            projects
        ),
        view()
    );
    assert.deepEqual(
        parse_view({ status: ['x', 'failed'], project: ['nope', 'beta'], agent: ['implement', 'review'] }, projects),
        view({ status: ['failed'], project: ['beta'], agent: ['review'] })
    );
    assert.equal(parse_view({ run: ['77', '88'] }, projects).run, '77');
    // Running alone is one page; with a finished status it has more
    assert.equal(parse_view({ status: 'running', cursor: 'abc' }, projects).cursor, '');
    assert.equal(parse_view({ status: ['running', 'failed'], cursor: 'abc' }, projects).cursor, 'abc');
});

test('runs_href round-trips through parse_view and leaves defaults out', () => {
    assert.equal(runs_href(view()), '/runs');
    const v = view({
        status: ['running', 'failed'],
        project: ['alpha', 'beta'],
        agent: ['review'],
        needs: true,
        cursor: '50',
        run: '12-34'
    });
    assert.equal(
        runs_href(v),
        '/runs?status=running&status=failed&project=alpha&project=beta&agent=review&needs=you&cursor=50&run=12-34'
    );
    assert.deepEqual(parse_view(query_of(runs_href(v)), projects), v);
});

test('filter_href starts the list over and drops an agent the projects lack', () => {
    const v = view({ status: ['failed'], agent: ['implement'], cursor: 'abc', run: '1-2' });
    assert.equal(filter_href(v, { status: [] }, projects), '/runs?agent=implement');
    assert.equal(filter_href(v, { project: ['alpha'] }, projects), '/runs?status=failed&project=alpha&agent=implement');
    assert.equal(filter_href(v, { project: ['beta'] }, projects), '/runs?status=failed&project=beta');
    assert.equal(
        filter_href(v, { project: ['alpha', 'beta'] }, projects),
        '/runs?status=failed&project=alpha&project=beta&agent=implement'
    );
    assert.equal(filter_href(v, { needs: true }, projects), '/runs?status=failed&agent=implement&needs=you');
});

test('filters_text says what’s on', () => {
    assert.equal(filters_text(view({ run: '1-2', cursor: '50' }), projects), null);
    assert.equal(filters_text(view({ status: ['running', 'succeeded', 'failed'] }), projects), null);
    assert.equal(filters_text(view({ status: ['failed'] }), projects), 'Showing only failed runs.');
    assert.equal(filters_text(view({ status: ['running'] }), projects), 'Showing only runs going now.');
    assert.equal(
        filters_text(view({ status: ['running', 'failed'] }), projects),
        'Showing only running or failed runs.'
    );
    assert.equal(filters_text(view({ needs: true }), projects), 'Showing only runs of tickets that need you.');
    assert.equal(
        filters_text(view({ needs: true, status: ['failed'], project: ['beta'], agent: ['review'] }), projects),
        'Showing only failed runs of tickets that need you by the review agent in Beta.'
    );
    const three = [...projects, { project: 'gamma', name: 'Gamma', repo: 'me/g', agent_workflows: ['resolve'] }];
    assert.equal(
        filters_text(view({ project: ['alpha', 'beta'], agent: ['implement', 'review', 'repair'] }), three),
        'Showing only runs in Alpha or Beta.'
    );
    assert.equal(
        filters_text(view({ agent: ['implement', 'review', 'repair'] }), three),
        'Showing only runs by the implement, review or repair agents.'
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

test('needs_you_keys has both numbers of an issue and its PR waiting on the owner (#315)', () => {
    const keys = needs_you_keys([
        row({ pr: 6, pr_state: 'open' }),
        row({ item_id: 'p', board: null, kind: 'pr', number: 6, labels: 'hold' })
    ]);
    assert.deepEqual([...keys].sort(), ['me/alpha#5', 'me/alpha#6']);
});

test('live_entries: the shown projects’ runs, newest first, under the filters', () => {
    const runs = [
        live(),
        live({ repo: 'me/beta', id: 101, agent: 'review', status: 'queued', started_at: '2026-12-25T11:00:00Z', issue: null, pr: 9 }),
        live({ repo: 'me/other', id: 102 })
    ];
    const all = live_entries(runs, projects);
    assert.deepEqual(all.map(e => [e.id, e.project, e.state]), [['101', 'beta', 'queued'], ['100', 'alpha', 'in_progress']]);
    const ids = (o, needs) => live_entries(runs, projects, view(o), needs).map(e => e.id);
    assert.deepEqual(ids({ project: ['alpha'] }), ['100']);
    assert.deepEqual(ids({ project: ['alpha', 'beta'] }), ['101', '100']);
    assert.deepEqual(ids({ agent: ['review'] }), ['101']);
    assert.deepEqual(ids({ agent: ['implement', 'review'] }), ['101', '100']);
    assert.deepEqual(ids({ status: ['failed'] }), []);
    assert.deepEqual(ids({ status: ['succeeded', 'failed'] }), []);
    assert.deepEqual(ids({ status: ['running'] }), ['101', '100']);
    assert.deepEqual(ids({ status: ['running', 'failed'] }), ['101', '100']);
    assert.deepEqual(ids({ status: ['running', 'succeeded', 'failed'] }), ['101', '100']);
    // Only tickets that need you narrows the rest, and none without the boards
    const needs = new Set(['me/beta#9']);
    assert.deepEqual(ids({ needs: true }, needs), ['101']);
    assert.deepEqual(ids({ needs: true }, null), []);
    assert.deepEqual(ids({ needs: true, project: ['alpha'] }, needs), []);
    assert.deepEqual(ids({ needs: true, status: ['failed'] }, needs), []);
    // Filters work together
    assert.deepEqual(ids({ project: ['alpha'], agent: ['review'] }), []);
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
    const going = live_entries(copy.runs, projects, view({ status: ['running'] }));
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
    const query = (o, needs = null) => stored_query(view(o), projects, needs);
    const page = { kind: 'page', projects: ['alpha', 'beta'], agents: [], outcomes: [] };
    assert.deepEqual(query({ status: ['running'] }), { kind: 'none' });
    assert.deepEqual(query({}), page);
    assert.deepEqual(
        query({
            status: ['running', 'succeeded', 'failed'],
            project: ['alpha', 'beta'],
            agent: ['implement', 'review', 'repair']
        }),
        page
    );
    assert.deepEqual(query({ status: ['failed'], project: ['beta'], agent: ['repair'] }), {
        kind: 'page',
        projects: ['beta'],
        agents: ['repair'],
        outcomes: ['error']
    });
    assert.deepEqual(query({ status: ['succeeded', 'failed'] }).outcomes, ['success', 'error']);
    // Running with a finished status reads that status too
    assert.deepEqual(query({ status: ['running', 'succeeded'] }).outcomes, ['success']);
    assert.deepEqual(query({ agent: ['implement', 'repair'] }).agents, ['implement', 'repair']);
});

test('stored_query: only tickets that need you narrows the other choices', () => {
    const query = (o, needs) => stored_query(view({ needs: true, ...o }), projects, needs);
    assert.deepEqual(query({}, null), { kind: 'unknown' });
    // Said even when no finished run would be read
    assert.deepEqual(query({ status: ['running'] }, null), { kind: 'unknown' });
    const needs = new Set(['me/alpha#6', 'me/alpha#5', 'me/gone#1']);
    assert.deepEqual(query({ status: ['failed'], agent: ['review'] }, needs), {
        kind: 'tickets',
        tickets: [{ project: 'alpha', numbers: [5, 6] }],
        agents: ['review'],
        outcomes: ['error']
    });
    assert.deepEqual(query({ project: ['beta'] }, needs).tickets, []);
    assert.deepEqual(query({ status: ['running'] }, needs), { kind: 'none' });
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
