import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    already_posted,
    check_request,
    check_text,
    is_agent_pr,
    read_request_state,
    request_pr,
    request_state,
    ROUND_MARKER,
    rounds_used,
    run_refusal,
    send_request,
    TEXT_MAX
} from '../lib/request-changes.mjs';

const REPO = 'stevehetzl/agent-console';
const issue = { kind: 'issue', state: 'open', repo: REPO, number: 39, pr: 40, pr_state: 'open' };
const pr_row = { kind: 'pr', state: 'open', repo: REPO, number: 50, labels: 'agent-pr, hold' };
const rows = [issue, pr_row];
const me = { login: 'stevehetzl', token: 't' };
const owner = 'stevehetzl';

const pull = (extra = {}) => ({
    number: 40,
    state: 'open',
    merged: false,
    labels: [{ name: 'agent-pr' }, { name: 'review-ok' }],
    head: { ref: '39-a-change', repo: { full_name: REPO } },
    ...extra
});
const round = { user: { login: 'github-actions[bot]' }, body: `Round\n${ROUND_MARKER}` };
const mine = body => ({ user: { login: 'SteveHetzl' }, body });

/**
 * A made-up GitHub: answers the reads from `world` and records the writes. `fail` answers a
 * write (by `METHOD path` under the repo) with a status, or throws for 0.
 */
function github(world = {}, fail = {}) {
    const calls = [];
    const writes = [];
    const fetch = async (url, init) => {
        const { pathname, searchParams } = new URL(url);
        const path = pathname.replace(`/repos/${REPO}`, '');
        const method = init.method;
        calls.push(`${method} ${path}`);
        assert.equal(init.headers.authorization, 'Bearer t');
        const json = (data, status = 200) => ({ status, json: async () => data });
        if (method !== 'GET') {
            const body = init.body ? JSON.parse(init.body) : undefined;
            const status = fail[`${method} ${path}`];
            if (status === 0) throw new Error('network');
            if (status) return json({ message: 'Nope' }, status);
            writes.push({ method, path, body });
            return path.endsWith('/dispatches') ? { status: 204 } : json({});
        }
        if (path === '/pulls/40') return world.pr === null ? json({}, 404) : json(world.pr ?? pull());
        if (path === '/issues/40/comments') {
            const page = Number(searchParams.get('page'));
            return json((world.comments ?? []).slice((page - 1) * 100, page * 100));
        }
        if (path === '/actions/runs') {
            return json({ workflow_runs: (world.runs ?? []).filter(r => r.status === searchParams.get('status')) });
        }
        if (path === '/actions/workflows/revise.yml') {
            return world.workflow === null ? json({ message: 'Not Found' }, 404) : json({ state: 'active' });
        }
        if (path === '') return json({ default_branch: 'main' });
        return json({}, 404);
    };
    return { fetch, calls, writes };
}

const send = (gh, text = 'Use a table instead.') =>
    send_request({ fetch: gh.fetch, token: 't', login: 'stevehetzl', repo: REPO, pr: 40, issue: 39, text });

const steps = writes => writes.map(w => `${w.method} ${w.path}`);
const ALL_STEPS = [
    'DELETE /issues/40/labels/review-ok',
    'POST /issues/40/labels',
    'POST /issues/40/comments',
    'POST /actions/workflows/revise.yml/dispatches'
];

test('check_text: empty and too long are refused, line ends are normalised', () => {
    assert.equal(check_text('').ok, false);
    assert.equal(check_text('  \n ').ok, false);
    assert.equal(check_text(undefined).ok, false);
    assert.equal(check_text('x'.repeat(TEXT_MAX + 1)).ok, false);
    assert.equal(check_text('x'.repeat(TEXT_MAX)).ok, true);
    assert.equal(check_text(`hi ${ROUND_MARKER}`).ok, false);
    assert.deepEqual(check_text(' a\r\nb \n'), { ok: true, text: 'a\nb' });
});

test('request_pr: the board’s open linked PR, else the live copy’s agent PR on the issue’s branch', () => {
    assert.equal(request_pr(issue), 40);
    assert.equal(request_pr(pr_row), 50);
    assert.equal(request_pr({ ...pr_row, state: 'closed' }), null);
    assert.equal(request_pr({ ...issue, pr_state: 'merged' }), null);
    assert.equal(request_pr({ ...issue, pr: null }), null);
    const live = {
        prs: {
            [REPO]: {
                41: { number: 41, head: '39-again', labels: ['agent-pr'] },
                42: { number: 42, head: '39-by-hand', labels: [] },
                43: { number: 43, head: '390-other', labels: ['agent-pr'] }
            }
        }
    };
    assert.equal(request_pr({ ...issue, pr: null }, live), 41);
    assert.equal(request_pr({ ...issue, pr_state: 'closed' }, live), 41);
});

test('check_request: only the owner, only the PR the stored copy links to the ticket', () => {
    const ask = o => check_request({ session: me, owner, rows, repo: REPO, ticket: 39, pr: 40, ...o });
    assert.deepEqual(ask({}), { ok: true, repo: REPO, pr: 40, issue: 39 });
    assert.deepEqual(ask({ ticket: 50, pr: 50 }), { ok: true, repo: REPO, pr: 50, issue: null });
    for (const session of [null, { login: 'someone', token: 't' }, { login: 'stevehetzl', token: '' }]) {
        assert.match(ask({ session }).error, /Sign in/);
    }
    const forged = [
        { repo: 'someone/else' },
        { repo: 'stevehetzl/agent-console/../x' },
        { repo: 5 },
        { ticket: 38 },
        { ticket: '39' },
        { pr: 41 },
        { pr: '40' },
        { ticket: 50, pr: 40 }
    ];
    for (const o of forged) assert.equal(ask(o).ok, false, JSON.stringify(o));
});

test('rounds_used and already_posted', () => {
    assert.equal(rounds_used([]), 0);
    assert.equal(rounds_used([round, mine('x'), round]), 2);
    assert.equal(already_posted([mine('x\r\n')], 'stevehetzl', 'x'), true);
    assert.equal(already_posted([mine('y')], 'stevehetzl', 'x'), false);
    assert.equal(already_posted([{ user: { login: 'other' }, body: 'x' }], 'stevehetzl', 'x'), false);
    // The same words after another round are a new request
    assert.equal(already_posted([mine('x'), round], 'stevehetzl', 'x'), false);
    assert.equal(already_posted([round, mine('x')], 'stevehetzl', 'x'), true);
});

test('is_agent_pr: open, labelled agent-pr, not from a fork', () => {
    assert.equal(is_agent_pr(pull(), REPO), true);
    assert.equal(is_agent_pr(pull({ state: 'closed' }), REPO), false);
    assert.equal(is_agent_pr(pull({ merged: true }), REPO), false);
    assert.equal(is_agent_pr(pull({ labels: [] }), REPO), false);
    assert.equal(is_agent_pr(pull({ head: { ref: 'x', repo: { full_name: 'fork/agent-console' } } }), REPO), false);
    assert.equal(is_agent_pr(pull({ head: { ref: 'x', repo: null } }), REPO), false);
    assert.equal(is_agent_pr(null, REPO), false);
});

test('request_state: offered, or why not', () => {
    const base = { pr: pull(), repo: REPO, issue: 39, comments: [round], runs: [], workflow: { state: 'active' } };
    assert.deepEqual(request_state(base), { show: true, offer: true, reason: null, used: 1 });
    assert.deepEqual(request_state({ ...base, pr: pull({ state: 'closed' }) }), { show: false });
    const stuck = pull({ labels: [{ name: 'agent-pr' }, { name: 'agent-stuck' }] });
    assert.match(request_state({ ...base, pr: stuck }).reason, /agent-stuck/);
    const spent = request_state({ ...base, comments: [round, round] });
    assert.equal(spent.offer, false);
    assert.equal(spent.used, 2);
    assert.match(spent.reason, /rounds are used/);
    const run = { id: 1, path: '.github/workflows/review.yml', head_branch: '39-a-change', status: 'in_progress' };
    assert.match(request_state({ ...base, runs: [run] }).reason, /in progress on this PR/);
    assert.match(request_state({ ...base, workflow: null }).reason, /no revise\.yml/);
    assert.match(request_state({ ...base, workflow: { state: 'disabled_manually' } }).reason, /turned off/);
});

test('run_refusal: this PR or issue, or a Revise, Repair or Resolve run tied to no PR', () => {
    const at = { pr: 40, issue: 39 };
    assert.equal(run_refusal([], at), null);
    assert.ok(run_refusal([{ agent: 'repair', pr: 40, issue: null }], at));
    assert.ok(run_refusal([{ agent: 'implement', pr: null, issue: 39 }], at));
    for (const [agent, name] of [['revise', 'Revise'], ['repair', 'Repair'], ['resolve', 'Resolve']]) {
        assert.match(run_refusal([{ agent, pr: null, issue: null }], at), new RegExp(`^A ${name} run is going`));
        assert.equal(run_refusal([{ agent, pr: 12, issue: null }], at), null);
    }
    assert.equal(run_refusal([{ agent: 'implement', pr: null, issue: null }], at), null);
});

test('request_state: a named run rules it out only when it’s on this PR (#250)', () => {
    const base = { pr: pull(), repo: REPO, issue: 39, comments: [], workflow: { state: 'active' } };
    const state = (agent, display_title) =>
        request_state({
            ...base,
            runs: [{ id: 1, path: `.github/workflows/${agent}.yml`, head_branch: 'main', display_title, status: 'queued' }]
        });
    const elsewhere = [
        ['revise', 'Revise PR #12'],
        ['revise', 'Revise branch 12-other'],
        ['repair', 'Repair branch main'],
        ['repair', 'Repair branch deps/monthly'],
        ['resolve', 'Resolve PR #12']
    ];
    for (const [agent, title] of elsewhere) assert.equal(state(agent, title).offer, true, title);
    for (const title of ['Revise PR #40', 'Revise branch 39-a-change']) {
        assert.match(state('revise', title).reason, /in progress on this PR/, title);
    }
    assert.match(state('revise', 'Revise').reason, /doesn’t say for which PR/);
    assert.match(state('resolve', 'Resolve conflicts').reason, /doesn’t say for which PR/);
});

test('send_request: labels first, then the comment, then Revise on the default branch', async () => {
    const gh = github();
    assert.deepEqual(await send(gh), {
        ok: true,
        done: ['removed review-ok', 'added review-changes', 'posted your comment', 'started Revise']
    });
    assert.deepEqual(steps(gh.writes), ALL_STEPS);
    assert.deepEqual(gh.writes[1].body, { labels: ['review-changes'] });
    assert.deepEqual(gh.writes[2].body, { body: 'Use a table instead.' });
    assert.deepEqual(gh.writes[3].body, { ref: 'main', inputs: { pr: '40' } });
});

test('send_request: without review-ok there’s no label to remove', async () => {
    const gh = github({ pr: pull({ labels: [{ name: 'agent-pr' }] }) });
    assert.equal((await send(gh)).ok, true);
    assert.deepEqual(steps(gh.writes), ALL_STEPS.slice(1));
});

test('send_request: a review-ok already gone is fine; another 404 is a refusal', async () => {
    const gone = github();
    const answer = gone.fetch;
    gone.fetch = async (url, init) =>
        init.method === 'DELETE' ? { status: 404, json: async () => ({ message: 'Label does not exist' }) } : answer(url, init);
    assert.equal((await send(gone)).ok, true);
    const hidden = github({}, { 'DELETE /issues/40/labels/review-ok': 404 });
    const res = await send(hidden);
    assert.equal(res.ok, false);
    assert.deepEqual(hidden.writes, []);
});

test('send_request: nothing is written for a PR that isn’t an open agent PR, or can’t be offered', async () => {
    const worlds = [
        { pr: pull({ state: 'closed' }) },
        { pr: pull({ labels: [] }) },
        { pr: pull({ head: { ref: '39-x', repo: { full_name: 'fork/agent-console' } } }) },
        { pr: null },
        { pr: pull({ labels: [{ name: 'agent-pr' }, { name: 'agent-stuck' }] }) },
        { comments: [round, round] },
        { workflow: null },
        { runs: [{ id: 2, path: '.github/workflows/revise.yml', head_branch: 'main', status: 'pending' }] },
        { runs: [{ id: 3, path: '.github/workflows/repair.yml', head_branch: 'main', status: 'in_progress' }] },
        { runs: [{ id: 4, path: '.github/workflows/resolve.yml', head_branch: 'main', status: 'queued' }] }
    ];
    for (const world of worlds) {
        const gh = github(world);
        const res = await send(gh);
        assert.equal(res.ok, false, JSON.stringify(world));
        assert.match(res.error, /othing was changed/);
        assert.deepEqual(gh.writes, []);
    }
});

test('send_request: a failed step says what was and wasn’t done, and stops', async () => {
    const gh = github({}, { 'POST /issues/40/comments': 502 });
    const res = await send(gh);
    assert.equal(res.ok, false);
    assert.deepEqual(res.done, ['removed review-ok', 'added review-changes']);
    assert.deepEqual(res.left, ['post your comment', 'start Revise']);
    assert.match(res.error, /Couldn’t post your comment: GitHub answered HTTP 502: Nope\. It may have happened anyway/);
    assert.deepEqual(steps(gh.writes), ALL_STEPS.slice(0, 2));

    const silent = await send(github({}, { 'POST /issues/40/labels': 0 }));
    assert.match(silent.error, /GitHub didn’t answer\. It may have happened anyway/);
    assert.deepEqual(silent.done, ['removed review-ok']);

    const refused = await send(github({}, { 'POST /actions/workflows/revise.yml/dispatches': 403 }));
    assert.deepEqual(refused.left, ['start Revise']);
    assert.doesNotMatch(refused.error, /may have happened/);
});

test('send_request: a retry doesn’t post the comment twice, even from a later page', async () => {
    const filler = Array.from({ length: 100 }, () => mine('earlier'));
    // What the failed try left: review-changes on, review-ok off, the comment posted
    const gh = github({
        pr: pull({ labels: [{ name: 'agent-pr' }, { name: 'review-changes' }] }),
        comments: [...filler, mine('Use a table instead.')]
    });
    const res = await send(gh);
    assert.equal(res.ok, true);
    assert.ok(res.done.includes('your comment was already there (not posted again)'));
    assert.deepEqual(steps(gh.writes), [ALL_STEPS[1], ALL_STEPS[3]]);
});

test('read_request_state: a PR that isn’t an agent’s is the only thing read', async () => {
    const gh = github({ pr: pull({ labels: [] }) });
    assert.deepEqual(await read_request_state({ fetch: gh.fetch, token: 't', repo: REPO, pr: 40, issue: 39 }), {
        show: false
    });
    assert.deepEqual(gh.calls, ['GET /pulls/40']);
    await assert.rejects(
        read_request_state({ fetch: github({ pr: null }).fetch, token: 't', repo: REPO, pr: 40, issue: 39 }),
        /HTTP 404/
    );
});
