import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
    board_url,
    check_input,
    DESCRIPTION_MAX,
    failed_step,
    find_run,
    going_run,
    homepage_url,
    job_views,
    keeps_polling,
    parse_progress,
    progress_href,
    read_progress,
    run_title,
    start_project,
    step_state
} from '../lib/new-project.mjs';

const workflow = readFileSync(new URL('../.github/workflows/new-project.yml', import.meta.url), 'utf8');
const ID = '0b9f7a52-3c1d-4e8a-9f10-2b6c5d4e3f21';
const me = { login: 'stevehetzl', token: 'own' };
const RUNS = '/repos/stevehetzl/agent-console/actions/workflows/new-project.yml/runs';
const DISPATCH = 'POST /repos/stevehetzl/agent-console/actions/workflows/new-project.yml/dispatches';

const run = (extra = {}) => ({
    id: 7,
    display_title: run_title('my-app', ID),
    status: 'in_progress',
    conclusion: null,
    html_url: 'https://github.com/stevehetzl/agent-console/actions/runs/7',
    ...extra
});

/**
 * A made-up GitHub: `routes` answers `METHOD path` (no query) with `[status, data]`, a function
 * of the token giving that, or 0 to fail; anything else is a 404. Records every call.
 */
function github(routes = {}) {
    const calls = [];
    const fetch = async (url, init) => {
        const key = `${init.method} ${new URL(url).pathname}`;
        const token = init.headers.authorization.replace('Bearer ', '');
        const body = init.body ? JSON.parse(init.body) : undefined;
        calls.push({ key, token, body });
        let answer = routes[key] ?? [404, { message: 'Not Found' }];
        if (typeof answer === 'function') answer = answer(token);
        if (answer === 0) throw new Error('network');
        const [status, data] = answer;
        return { status, json: async () => data };
    };
    return { fetch, calls, dispatches: () => calls.filter(c => c.key === DISPATCH) };
}

const start = (gh, extra = {}) =>
    start_project({
        fetch: gh.fetch,
        wait: async () => {},
        session: me,
        owner: 'stevehetzl',
        read_token: 'read',
        name: 'my-app',
        description: 'A thing',
        vercel: true,
        request: ID,
        ...extra
    });

const free = { [`GET ${RUNS}`]: [200, { workflow_runs: [] }], [DISPATCH]: [204, null] };

test('the name rule is the workflow’s', () => {
    const step = workflow.match(/name: Check the name\n {8}run: \|\n((?: {10}.*\n)+)/);
    const script = step[1].replace(/^ {10}/gm, '');
    const names = ['a', 'my-app', '2048', 'a-', 'a'.repeat(40), '', '-a', 'My-App', 'a b', 'a_b', 'a.b', 'a\nb', '$(id)', 'a'.repeat(41)];
    for (const name of names) {
        const theirs = spawnSync('bash', ['-e', '-c', script], { env: { PATH: process.env.PATH, NAME: name } });
        assert.equal(check_input({ name, description: 'x', vercel: true }).ok, theirs.status === 0, JSON.stringify(name));
    }
});

test('the description is required, one line and at most 200 characters', () => {
    const check = description => check_input({ name: 'a', description, vercel: false });
    assert.equal(check('  Two\nlines\t here ').description, 'Two lines here');
    assert.equal(check('x'.repeat(DESCRIPTION_MAX)).ok, true);
    for (const bad of ['', '  \n ', 'x'.repeat(DESCRIPTION_MAX + 1), undefined, 5]) assert.equal(check(bad).ok, false);
    assert.equal(check_input({ name: 'a', description: 'x', vercel: 'true' }).ok, false);
});

test('a run is named as the workflow names it, and found by that name', () => {
    assert.ok(
        workflow.includes(
            "run-name: New project ${{ inputs.name }}${{ inputs.request_id && format(' [{0}]', inputs.request_id) || '' }}"
        )
    );
    const mine = run();
    const others = [run({ display_title: run_title('my-app-2', ID) }), run({ display_title: 'New project my-app' })];
    assert.equal(find_run([...others, mine], 'my-app', ID), mine);
    assert.equal(find_run(others, 'my-app', ID), null);
});

test('a run still going for a name is seen, started here or by hand', () => {
    assert.deepEqual(going_run([run()], 'my-app'), { request: ID });
    const by_hand = run({ display_title: 'New project my-app', status: 'queued' });
    assert.deepEqual(going_run([by_hand], 'my-app'), { request: null });
    assert.equal(going_run([run({ status: 'completed' })], 'my-app'), null);
    assert.equal(going_run([run()], 'my'), null);
});

test('the URL names a request, or the form shows', () => {
    const href = progress_href('my-app', ID);
    assert.equal(href, `/projects/new?request=${ID}&name=my-app`);
    const query = Object.fromEntries(new URL(href, 'http://x').searchParams);
    assert.deepEqual(parse_progress(query), { name: 'my-app', request: ID });
    assert.ok(parse_progress({ name: 'my-app', request: randomUUID() }));
    for (const bad of [
        {},
        { name: 'my-app' },
        { name: 'My App', request: ID },
        { name: 'a', request: 'x' },
        { name: ['a', 'b'], request: ID }
    ]) {
        assert.equal(parse_progress(bad), null);
    }
});

test('a start dispatches once, on main, with the owner’s token', async () => {
    const gh = github(free);
    assert.deepEqual(await start(gh), { ok: true, href: progress_href('my-app', ID) });
    assert.deepEqual(gh.dispatches(), [
        {
            key: DISPATCH,
            token: 'own',
            body: { ref: 'main', inputs: { name: 'my-app', description: 'A thing', vercel: 'true', request_id: ID } }
        }
    ]);
});

test('anyone but the owner is refused before GitHub is read', async () => {
    for (const session of [null, { login: 'someone', token: 't' }, { login: 'stevehetzl', token: '' }]) {
        const gh = github(free);
        const result = await start(gh, { session });
        assert.match(result.error, /Sign in as the owner/);
        assert.equal(gh.calls.length, 0);
    }
});

test('a bad name or description is refused before GitHub is read', async () => {
    for (const extra of [{ name: 'Bad Name' }, { description: '' }]) {
        const gh = github(free);
        assert.equal((await start(gh, extra)).ok, false);
        assert.equal(gh.calls.length, 0);
    }
});

test('an existing repo is refused, a private one too', async () => {
    const path = 'GET /repos/stevehetzl/my-app';
    // The sign-in's token doesn't see a private repo; the read token does
    for (const answer of [[200, {}], token => (token === 'read' ? [200, {}] : [404, {}])]) {
        const gh = github({ ...free, [path]: answer });
        const result = await start(gh);
        assert.match(result.error, /already exists/);
        assert.equal(result.rerun, true);
        assert.equal(gh.dispatches().length, 0);
    }
});

test('nothing is dispatched when a check can’t be made or a run is going', async () => {
    const cases = [
        [{ 'GET /repos/stevehetzl/my-app': [500, {}] }, {}, /Couldn’t check whether the repo exists/],
        [{ 'GET /repos/stevehetzl/my-app': 0 }, {}, /didn’t answer/],
        [{}, { read_token: '' }, /GITHUB_READ_TOKEN/],
        [{ [`GET ${RUNS}`]: [403, {}] }, {}, /Couldn’t check the runs/],
        [{ [`GET ${RUNS}`]: [200, { workflow_runs: [run()] }] }, {}, /already going/]
    ];
    for (const [routes, extra, error] of cases) {
        const gh = github({ ...free, ...routes });
        assert.match((await start(gh, extra)).error, error);
        assert.equal(gh.dispatches().length, 0);
    }
});

test('a refused dispatch says so, without looking or retrying', async () => {
    const gh = github({ ...free, [DISPATCH]: [403, { message: 'No' }] });
    const result = await start(gh);
    assert.match(result.error, /HTTP 403/);
    assert.equal(result.follow, undefined);
    assert.equal(gh.dispatches().length, 1);
    assert.equal(gh.calls.at(-1).key, DISPATCH);
});

test('a lost answer looks for the run before saying it failed, and never sends again', async () => {
    for (const lost of [0, [502, {}]]) {
        let looks = 0;
        const found = github({
            ...free,
            [DISPATCH]: () => lost,
            // Empty for the check before and the first look, listed on the second
            [`GET ${RUNS}`]: () => [200, { workflow_runs: ++looks > 2 ? [run()] : [] }]
        });
        assert.equal((await start(found)).ok, true);
        assert.equal(found.dispatches().length, 1);

        const gone = github({ ...free, [DISPATCH]: () => lost });
        const result = await start(gone);
        assert.match(result.error, /no run has appeared/);
        assert.equal(result.follow, progress_href('my-app', ID));
        assert.equal(gone.dispatches().length, 1);
    }
});

test('a step’s and job’s state', () => {
    for (const [status, conclusion, state] of [
        ['queued', null, 'waiting'],
        ['pending', null, 'waiting'],
        ['waiting', null, 'waiting'],
        ['in_progress', null, 'running'],
        ['completed', 'success', 'succeeded'],
        ['completed', 'failure', 'failed'],
        ['completed', 'timed_out', 'failed'],
        ['completed', 'cancelled', 'cancelled'],
        ['completed', 'skipped', 'skipped']
    ]) {
        assert.equal(step_state(status, conclusion), state, `${status} ${conclusion}`);
    }
});

const step = (number, name, conclusion) => ({ number, name, status: 'completed', conclusion });
const JOBS = [
    { name: 'starter', status: 'completed', conclusion: 'success', steps: [step(1, 'Make the app', 'success')] },
    {
        name: 'create',
        status: 'completed',
        conclusion: 'failure',
        steps: [step(1, 'Set up job', 'success'), step(2, 'Run the bootstrap', 'failure'), step(3, 'Summary', 'success')]
    }
];

test('the failed step is the first failed one of the failed job', () => {
    assert.deepEqual(failed_step(job_views(JOBS)), { job: 'create', step: 'Run the bootstrap' });
    const cancelled = [{ name: 'starter', status: 'completed', conclusion: 'cancelled' }];
    assert.deepEqual(failed_step(job_views(cancelled)), { job: 'starter', step: null });
    assert.equal(failed_step([]), null);
});

const read = gh =>
    read_progress({
        fetch: gh.fetch,
        token: 'own',
        read_token: 'read',
        owner: 'stevehetzl',
        name: 'my-app',
        request: ID
    });
const JOBS_PATH = 'GET /repos/stevehetzl/agent-console/actions/runs/7/jobs';
const listed = r => ({ [`GET ${RUNS}`]: [200, { workflow_runs: [r] }] });

test('progress: missing, running, failed and unreadable', async () => {
    const with_jobs = r => ({ ...listed(r), [JOBS_PATH]: [200, { jobs: JOBS }] });
    assert.deepEqual(await read(github({ [`GET ${RUNS}`]: [200, { workflow_runs: [] }] })), { state: 'missing' });
    const running = await read(github(with_jobs(run())));
    assert.equal(running.state, 'running');
    assert.equal(running.failed, null);
    assert.equal(running.made, null);
    const failed = await read(github(with_jobs(run({ status: 'completed', conclusion: 'failure' }))));
    assert.equal(failed.state, 'failed');
    assert.equal(failed.failed.step, 'Run the bootstrap');
    assert.equal(failed.url, run().html_url);
    assert.equal((await read(github({ [`GET ${RUNS}`]: 0 }))).state, 'unreadable');
    // The run is listed, its jobs aren't readable
    assert.equal((await read(github(listed(run())))).state, 'unreadable');
});

test('a successful run’s repo, board and live site are read from GitHub', async () => {
    const board = { title: 'my-app', url: 'https://github.com/users/stevehetzl/projects/9', closed: false };
    const repo = { html_url: 'https://github.com/stevehetzl/my-app', homepage: 'https://my-app.vercel.app' };
    const gh = github({
        ...listed(run({ status: 'completed', conclusion: 'success' })),
        [JOBS_PATH]: [200, { jobs: [] }],
        'GET /repos/stevehetzl/my-app': [200, repo],
        // Projects are only readable with the read token
        'POST /graphql': token => [
            200,
            { data: { repository: { projectsV2: { nodes: token === 'read' ? [board] : [] } } } }
        ]
    });
    const done = await read(gh);
    assert.equal(done.state, 'succeeded');
    assert.deepEqual(done.made, { repo: repo.html_url, live: repo.homepage, board: board.url, error: null });
});

test('the board and homepage rules', () => {
    const board = (title, url, closed = false) => ({ title, url, closed });
    const data = (linked, owned) => ({
        repository: { projectsV2: { nodes: linked } },
        user: { projectsV2: { nodes: owned } }
    });
    assert.equal(board_url(data([board('x', 'a'), board('My-App', 'b')], []), 'my-app'), 'b');
    assert.equal(board_url(data([board('x', 'a')], [board('my-app', 'b')]), 'my-app'), 'a');
    assert.equal(board_url(data([], [board('my-app old', 'a'), board('my-app', 'b')]), 'my-app'), 'b');
    assert.equal(board_url(data([board('my-app', 'a', true)], []), 'my-app'), null);
    assert.equal(board_url(undefined, 'my-app'), null);
    assert.equal(homepage_url('https://a.example'), 'https://a.example');
    assert.equal(homepage_url('a.vercel.app'), 'https://a.vercel.app');
    for (const bad of ['', null, 'javascript:alert(1)', 'not a url']) assert.equal(homepage_url(bad), null);
});

test('the page stops reading when the run ends, or never shows', () => {
    for (const state of ['running', 'unreadable', 'missing']) assert.equal(keeps_polling(state, false), true);
    for (const state of ['succeeded', 'failed']) assert.equal(keeps_polling(state, false), false);
    assert.equal(keeps_polling('missing', true), false);
    assert.equal(keeps_polling('running', true), true);
});
