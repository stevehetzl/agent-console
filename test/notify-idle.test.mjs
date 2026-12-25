import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    counted_runs,
    next_link,
    NOTIFY_GAP_MS,
    pipeline_left,
    read_idle
} from '../lib/notify.mjs';
import { TABLE } from '../lib/schema.mjs';

const NOW = Date.parse('2026-12-11T12:00:00Z');
const MIN = 60_000;
const HOUR = 60 * MIN;
const iso = t => new Date(t).toISOString();

const project = (slug, repo) => ({
    project: slug,
    repo,
    agent_workflows: 'implement,resolve,security-fix,deps-update',
    active: 1
});
const PROJECTS = [project('invokedb', 'stevehetzl/invoke-db')];

let n = 0;
/** A stored run that started `ago` before NOW and took 5 minutes. */
const run = (ago, o = {}) => ({
    project: 'invokedb',
    agent: 'security-fix',
    started_at: iso(NOW - ago),
    ended_at: iso(NOW - ago + 5 * MIN),
    cost_usd: 0.67,
    url: `https://github.com/stevehetzl/invoke-db/actions/runs/${++n}/job/1`,
    ...o
});

const db_of = (runs, projects = PROJECTS) => ({
    async query_all(table) {
        return table === TABLE.projects ? projects : runs;
    }
});

/** GitHub with these issues and activities (newest first), counting the reads. */
const gh_of = ({ issues = [], activity = [] } = {}) => {
    const gh = {
        reads: 0,
        async list(path, key, stop) {
            gh.reads++;
            const end = issues.findIndex(stop);
            return end < 0 ? issues : issues.slice(0, end);
        },
        async request() {
            gh.reads++;
            return new Response(JSON.stringify(activity));
        }
    };
    return gh;
};

/** A state that has seen nothing yet, checked 10 minutes before NOW. */
const seen_nothing = { invokedb: { at: NOW - 10 * MIN, agents: {} } };

const opened = (at, login = 'claude[bot]') => ({ created_at: iso(at), user: { login } });
const pushed = (at, o = {}) => ({
    timestamp: iso(at),
    activity_type: 'push',
    actor: { login: 'claude[bot]' },
    ...o
});

const three_runs = () => [run(3 * HOUR), run(2 * HOUR), run(HOUR)];

test('only a scheduled agent’s run with a cost counts', () => {
    const rows = [
        run(3 * HOUR),
        run(2 * HOUR, { cost_usd: 0 }),
        run(2 * HOUR, { cost_usd: null }),
        run(2 * HOUR, { agent: 'implement' }),
        run(HOUR, { agent: 'resolve' })
    ];
    assert.deepEqual(
        counted_runs(rows).map(r => r.agent),
        ['security-fix', 'resolve']
    );
});

test('three runs with nothing to show send one message; a fourth sends nothing', async () => {
    const runs = [run(3 * HOUR), run(2 * HOUR)];
    const two = await read_idle(seen_nothing, { db: db_of(runs), gh: gh_of(), now: NOW - 5 * MIN });
    assert.deepEqual(two.messages, []);
    runs.push(run(HOUR));
    const three = await read_idle(two.state, { db: db_of(runs), gh: gh_of(), now: NOW });
    assert.deepEqual(three.messages, [
        '🔁 invoke-db: security-fix used Claude 3 times in a row without opening a PR or an issue ' +
            `(about $2)\n${runs[2].url}`
    ]);
    runs.push(run(30 * MIN));
    const four = await read_idle(three.state, { db: db_of(runs), gh: gh_of(), now: NOW + 10 * MIN });
    assert.deepEqual(four.messages, []);
    assert.equal(four.state.invokedb.agents['security-fix'].count, 4);
});

test('an agent not seen before is judged by its newest 3 runs', async () => {
    const runs = [4, 3, 2, 1].map(h => run(h * HOUR, { agent: 'resolve', cost_usd: 0.1 }));
    const out = await read_idle(seen_nothing, { db: db_of(runs), gh: gh_of(), now: NOW });
    assert.deepEqual(out.messages, [
        '🔁 invoke-db: resolve used Claude 3 times in a row without pushing a branch or opening ' +
            `a PR or an issue (about $0.30)\n${runs[3].url}`
    ]);
});

test('a PR, an issue or a push by the pipeline during a run resets the count', async () => {
    const during = NOW - 2 * HOUR + MIN;
    for (const github of [
        { issues: [opened(during)] },
        { issues: [opened(during, 'github-actions[bot]')] },
        { activity: [pushed(during)] },
        { activity: [pushed(during, { activity_type: 'branch_creation' })] }
    ]) {
        const out = await read_idle(seen_nothing, {
            db: db_of(three_runs()),
            gh: gh_of(github),
            now: NOW
        });
        assert.deepEqual(out.messages, []);
        assert.equal(out.state.invokedb.agents['security-fix'].count, 1);
    }
});

test('what others did, a merge, or something outside the runs is nothing to show', async () => {
    const during = NOW - 2 * HOUR + MIN;
    const gh = gh_of({
        issues: [opened(NOW - 30 * MIN), opened(during, 'stevehetzl')],
        activity: [
            pushed(during, { actor: { login: 'stevehetzl' } }),
            pushed(during, { activity_type: 'pr_merge' }),
            pushed(during, { activity_type: 'branch_deletion' })
        ]
    });
    const out = await read_idle(seen_nothing, { db: db_of(three_runs()), gh, now: NOW });
    assert.equal(out.messages.length, 1);
});

test('after a run with something to show, a new row of 3 sends again', async () => {
    const said = {
        invokedb: {
            at: NOW - 10 * MIN,
            agents: { 'security-fix': { last: NOW - 9 * HOUR, count: 3, cost: 2, said: true } }
        }
    };
    const runs = [4, 3, 2, 1].map(h => run(h * HOUR));
    const gh = gh_of({ issues: [opened(NOW - 4 * HOUR + MIN)] });
    const out = await read_idle(said, { db: db_of(runs), gh, now: NOW });
    assert.equal(out.messages.length, 1);
    assert.match(out.messages[0], /used Claude 3 times/);
});

test('the first check and one after a long gap record without sending', async () => {
    const old = { invokedb: { at: NOW - NOTIFY_GAP_MS - MIN, agents: {} } };
    for (const prev of [undefined, old]) {
        const out = await read_idle(prev, { db: db_of(three_runs()), gh: gh_of(), now: NOW });
        assert.deepEqual(out.messages, []);
        assert.equal(out.state.invokedb.agents['security-fix'].said, true);
    }
});

test('a restart, with the state read back from its file, doesn’t send it again', async () => {
    const runs = three_runs();
    const sent = await read_idle(seen_nothing, { db: db_of(runs), gh: gh_of(), now: NOW });
    assert.equal(sent.messages.length, 1);
    const saved = JSON.parse(JSON.stringify(sent.state));
    const gh = gh_of();
    const again = await read_idle(saved, { db: db_of(runs), gh, now: NOW + MIN });
    assert.deepEqual(again.messages, []);
    // no new run: GitHub isn't asked
    assert.equal(gh.reads, 0);
});

test('the sandbox, replays and projects turned off are left out', async () => {
    const projects = [
        project('replay', 'stevehetzl/pipeline-sandbox'),
        project('bench', 'stevehetzl/pipeline-sandbox'),
        { ...project('off', 'stevehetzl/off'), active: 0 }
    ];
    const gh = gh_of();
    const out = await read_idle({}, { db: db_of([run(HOUR)], projects), gh, now: NOW });
    assert.deepEqual(out, { state: {}, messages: [] });
    assert.equal(gh.reads, 0);
});

test('a failed InvokeDB read throws, so nothing is sent or changed', async () => {
    const db = {
        async query_all(table) {
            if (table === TABLE.runs) throw new Error('HTTP 503');
            return PROJECTS;
        }
    };
    await assert.rejects(read_idle(seen_nothing, { db, gh: gh_of(), now: NOW }), /503/);
});

test('a project GitHub won’t answer for keeps its state; the others are checked', async () => {
    const projects = [...PROJECTS, project('console', 'stevehetzl/agent-console')];
    const runs = [3, 2, 1].flatMap(h => [run(h * HOUR), run(h * HOUR, { project: 'console' })]);
    const prev = { ...seen_nothing, console: { at: NOW - 10 * MIN, agents: {} } };
    const ok = gh_of();
    const gh = {
        list: ok.list,
        async request(path) {
            return path.includes('invoke-db') ? new Response('no', { status: 403 }) : ok.request();
        }
    };
    const warned = [];
    const out = await read_idle(prev, {
        db: db_of(runs, projects),
        gh,
        now: NOW,
        warn: m => warned.push(m)
    });
    assert.deepEqual(out.state.invokedb, prev.invokedb);
    assert.equal(out.messages.length, 1);
    assert.match(out.messages[0], /^🔁 agent-console: /);
    assert.equal(warned.length, 1);
    assert.match(warned[0], /^invokedb: .*HTTP 403/);
});

test('the activity list is followed by its cursor, back to the oldest run', async () => {
    const next = name => `<https://api.github.com/${name}>; rel="next"`;
    const pages = [
        [[pushed(NOW - MIN)], next('second')],
        [[pushed(NOW - 3 * HOUR)], next('third')]
    ];
    const asked = [];
    const gh = {
        async list() {
            return [];
        },
        async request(path) {
            const [body, link] = pages[asked.length];
            asked.push(path);
            return new Response(JSON.stringify(body), { headers: { link } });
        }
    };
    const times = await pipeline_left(gh, 'stevehetzl/invoke-db', NOW - 2 * HOUR);
    assert.equal(asked.length, 2);
    assert.equal(asked[1], 'https://api.github.com/second');
    assert.deepEqual(times, [NOW - MIN, NOW - 3 * HOUR]);
    assert.equal(next_link('<https://x/a>; rel="prev"'), null);
});
