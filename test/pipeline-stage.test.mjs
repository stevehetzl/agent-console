import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    active_agent_runs,
    active_branch_runs,
    agent_of,
    badges_beside,
    ci_by_branch,
    elapsed,
    header_detail,
    is_branch_run,
    pipeline_stage,
    run_target,
    runs_for
} from '../lib/pipeline-stage.mjs';

const issue = (labels = [], state = 'open') => ({ kind: 'issue', state, labels });
const pr = (labels = [], state = 'open') => ({ kind: 'pr', state, labels });
const run = (agent, started_at = '2026-11-29T10:00:00Z') => ({
    agent,
    status: 'in_progress',
    started_at,
    url: `https://github.com/o/r/actions/runs/${agent}`
});
const key = s => s?.key ?? null;

test('Queued: an open issue labelled agent, no PR, no implement run', () => {
    assert.equal(key(pipeline_stage(issue(['agent']))), 'queued');
    // a closed (not merged) PR leaves it queued
    assert.equal(
        key(pipeline_stage(issue(['agent']), { pr: { number: 3, state: 'closed' } })),
        'queued'
    );
});

test('an open issue without agent and no PR has not started', () => {
    const s = pipeline_stage(issue(['enhancement']));
    assert.equal(s.key, 'not_started');
    assert.equal(s.label, 'Not started');
});

test('Implementing: an implement run in progress, linked', () => {
    const r = run('implement');
    const s = pipeline_stage(issue(['agent']), { runs: [r] });
    assert.equal(s.key, 'implementing');
    assert.equal(s.label, 'Implementing');
    assert.equal(s.run, r);
});

test('In review: an open PR with no review label, or a review run in progress', () => {
    assert.equal(key(pipeline_stage(pr(['agent-pr']))), 'in_review');
    assert.equal(key(pipeline_stage(pr(['agent-pr', 'review-ok']), { runs: [run('review')] })), 'in_review');
    // an issue whose linked PR is open
    assert.equal(
        key(pipeline_stage(issue(['agent']), { pr: { number: 4, state: 'open', labels: ['agent-pr'] } })),
        'in_review'
    );
});

test('Revising: review-changes, or a revise run in progress', () => {
    assert.equal(key(pipeline_stage(pr(['agent-pr', 'review-changes']))), 'revising');
    assert.equal(key(pipeline_stage(pr(['agent-pr']), { runs: [run('revise')] })), 'revising');
    assert.equal(
        key(pipeline_stage(issue([]), { pr: { number: 4, state: 'open', labels: ['review-changes'] } })),
        'revising'
    );
});

test('Fixing CI: CI failed, or a repair run in progress', () => {
    assert.equal(key(pipeline_stage(pr(['agent-pr', 'review-ok']), { ci: 'failure' })), 'fixing_ci');
    assert.equal(key(pipeline_stage(pr(['agent-pr']), { runs: [run('repair')] })), 'fixing_ci');
});

test('Resolving conflicts: a resolve run in progress', () => {
    assert.equal(key(pipeline_stage(pr(['agent-pr', 'review-ok']), { runs: [run('resolve')] })), 'resolving');
});

test('Ready to merge: review-ok and CI passed (or unknown); CI still running is in review', () => {
    assert.equal(key(pipeline_stage(pr(['review-ok']), { ci: 'success' })), 'ready');
    assert.equal(key(pipeline_stage(pr(['review-ok']))), 'ready');
    const s = pipeline_stage(pr(['review-ok']), { ci: 'pending' });
    assert.equal(s.key, 'in_review');
    assert.equal(s.detail, 'CI running');
});

test('Waiting on owner: hold, needs-owner or agent-stuck, saying which in words', () => {
    const words = { hold: 'held', 'needs-owner': 'needs your review', 'agent-stuck': 'agent stuck' };
    for (const [l, w] of Object.entries(words)) {
        const s = pipeline_stage(pr(['agent-pr', l]));
        assert.equal(s.key, 'owner');
        assert.equal(s.detail, w);
    }
    // on an issue, or on its open PR, which is named so it doesn't read as the issue's label
    assert.equal(pipeline_stage(issue(['agent', 'agent-stuck'])).detail, 'agent stuck');
    assert.equal(
        pipeline_stage(issue(['agent']), { pr: { number: 64, state: 'open', labels: ['hold'] } }).detail,
        'PR #64 held'
    );
    // a merged PR's labels don't hold the issue
    assert.notEqual(
        pipeline_stage(issue(['agent']), { pr: { number: 64, state: 'merged', labels: ['hold'] } }).key,
        'owner'
    );
});

test('a PR with both hold and review-ok waits on the owner', () => {
    const s = pipeline_stage(pr(['agent-pr', 'review-ok', 'hold']), { ci: 'success' });
    assert.equal(s.key, 'owner');
    assert.equal(s.detail, 'held');
    assert.equal(s.label, 'Waiting on owner');
});

test('a run in progress comes before the owner labels', () => {
    assert.equal(key(pipeline_stage(pr(['agent-stuck']), { runs: [run('repair')] })), 'fixing_ci');
});

test('the newest run in progress decides; other workflows are ignored', () => {
    const s = pipeline_stage(pr([]), {
        runs: [run('review', '2026-11-29T10:00:00Z'), run('resolve', '2026-11-29T10:05:00Z'), run('ci', '2026-11-29T10:09:00Z')]
    });
    assert.equal(s.key, 'resolving');
});

test('an open issue with a merged PR is Merged; a closed issue shows nothing', () => {
    assert.equal(key(pipeline_stage(issue(['agent']), { pr: { number: 5, state: 'merged' } })), 'merged');
    assert.equal(pipeline_stage(issue(['agent'], 'closed'), { pr: { number: 5, state: 'merged' } }), null);
});

test('Merged / Closed rows show none, nor drafts', () => {
    assert.equal(pipeline_stage(pr(['review-ok'], 'merged')), null);
    assert.equal(pipeline_stage(pr([], 'closed')), null);
    assert.equal(pipeline_stage(issue([], 'closed')), null);
    assert.equal(pipeline_stage({ kind: 'draft', state: 'open', labels: [] }), null);
    // even with a run going
    assert.equal(pipeline_stage(pr([], 'merged'), { runs: [run('review')] }), null);
});

test('agent_of names a workflow by its file', () => {
    assert.equal(agent_of('.github/workflows/implement.yml'), 'implement');
    assert.equal(agent_of('review'), 'review');
    assert.equal(agent_of(null), '');
});

test('run_target: the PR by its list or head branch, the issue by branch or implement title', () => {
    const prs = [{ number: 60, head: '50-pipeline-stage' }];
    assert.deepEqual(run_target({ path: 'x/review.yml', head_branch: '50-pipeline-stage' }, prs), {
        pr: 60,
        issue: 50
    });
    assert.deepEqual(
        run_target({ path: 'x/revise.yml', head_branch: 'other', pull_requests: [{ number: 7 }] }, prs),
        { pr: 7, issue: null }
    );
    assert.deepEqual(
        run_target({ path: '.github/workflows/implement.yml', head_branch: 'main', display_title: 'Implement #42' }),
        { pr: null, issue: 42 }
    );
    // a dispatched implement run with only the workflow's name names nothing
    assert.deepEqual(
        run_target({ path: '.github/workflows/implement.yml', head_branch: 'main', display_title: 'Implement' }),
        { pr: null, issue: null }
    );
    // `#N` only counts for implement
    assert.deepEqual(run_target({ path: 'x/resolve.yml', head_branch: 'main', display_title: 'Fix #3' }), {
        pr: null,
        issue: null
    });
});

test('run_target: a Revise, Repair or Resolve run-name names the PR or branch (#250)', () => {
    const prs = [
        { number: 60, head: '50-pipeline-stage' },
        { number: 61, head: 'deps/monthly' }
    ];
    const on = (agent, display_title, more = {}) =>
        run_target({ path: `.github/workflows/${agent}.yml`, head_branch: 'main', display_title, ...more }, prs);
    // dispatched: the PR's number, and its issue from its branch
    for (const [agent, name] of [['revise', 'Revise'], ['repair', 'Repair'], ['resolve', 'Resolve']]) {
        assert.deepEqual(on(agent, `${name} PR #60`), { pr: 60, issue: 50, named: true });
    }
    assert.deepEqual(on('revise', 'Revise PR #61'), { pr: 61, issue: null, named: true });
    // a PR that isn't among the open ones keeps its number
    assert.deepEqual(on('revise', 'Revise PR #7'), { pr: 7, issue: null, named: true });
    // workflow_run: the branch
    assert.deepEqual(on('revise', 'Revise branch 50-pipeline-stage'), { pr: 60, issue: 50, named: true });
    assert.deepEqual(on('repair', 'Repair branch deps/monthly'), { pr: 61, issue: null, named: true });
    // a branch that's no open PR's still says what the run is on
    assert.deepEqual(on('revise', 'Revise branch 9-gone'), { pr: null, issue: 9, named: true });
    assert.deepEqual(on('repair', 'Repair branch main'), { pr: null, issue: null, named: true });
    // the run-name decides over GitHub's own list and head branch
    assert.deepEqual(
        on('revise', 'Revise PR #61', { head_branch: '50-pipeline-stage', pull_requests: [{ number: 60 }] }),
        { pr: 61, issue: null, named: true }
    );
    // anything else names nothing
    for (const [agent, title] of [
        ['revise', 'Revise'],
        ['revise', 'Revise PR #'],
        ['revise', 'Revise PR #60 again'],
        ['revise', 'Revise branch '],
        ['revise', 'Fix the Revise PR #60 title'],
        ['revise', 'Repair PR #60'],
        ['repair', 'Repair run 12345'],
        ['resolve', 'Resolve conflicts'],
        ['resolve', 'Resolve branch main']
    ]) {
        assert.deepEqual(on(agent, title), { pr: null, issue: null }, title);
    }
    // only for these agents
    assert.deepEqual(on('review', 'Revise PR #60'), { pr: null, issue: null });
});

test('a named Revise run ties to its PR’s rows (#250)', () => {
    const runs = active_agent_runs(
        'o/r',
        [{ id: 1, path: '.github/workflows/revise.yml', head_branch: 'main', display_title: 'Revise PR #12' }],
        [{ number: 12, head: '9-x' }]
    );
    assert.equal(runs_for({ kind: 'issue', repo: 'o/r', number: 9 }, runs).length, 1);
    assert.equal(runs_for({ kind: 'pr', repo: 'o/r', number: 12 }, runs).length, 1);
    assert.equal(runs_for({ kind: 'pr', repo: 'o/r', number: 13 }, runs).length, 0);
});

test('active_agent_runs keeps the stage agents once each, newest first', () => {
    const runs = [
        { id: 1, path: '.github/workflows/ci.yml', status: 'in_progress', head_branch: 'a' },
        { id: 2, path: '.github/workflows/review.yml', status: 'in_progress', head_branch: '9-x', run_started_at: '2026-11-29T10:00:00Z', html_url: 'u2' },
        { id: 3, path: '.github/workflows/implement.yml', status: 'queued', head_branch: 'main', created_at: '2026-11-29T10:05:00Z', html_url: 'u3' },
        { id: 2, path: '.github/workflows/review.yml', status: 'in_progress', head_branch: '9-x' }
    ];
    const out = active_agent_runs('o/r', runs, [{ number: 12, head: '9-x' }]);
    assert.deepEqual(
        out.map(r => [r.id, r.agent, r.status, r.pr, r.issue, r.url]),
        [
            [3, 'implement', 'queued', null, null, 'u3'],
            [2, 'review', 'in_progress', 12, 9, 'u2']
        ]
    );
    assert.equal(out[0].repo, 'o/r');
});

test('security-fix and deps-update runs are kept as going, and stage no row (#252)', () => {
    const runs = active_agent_runs(
        'o/r',
        [
            { id: 1, path: '.github/workflows/security-fix.yml', status: 'in_progress', head_branch: 'main' },
            { id: 2, path: '.github/workflows/deps-update.yml', status: 'queued', head_branch: '9-x' },
            { id: 3, path: '.github/workflows/automerge.yml', status: 'in_progress', head_branch: 'main' }
        ],
        [{ number: 12, head: '9-x' }]
    );
    assert.deepEqual(runs.map(r => r.agent).sort(), ['deps-update', 'security-fix']);
    // Even one that names a row's issue leaves its stage as it was
    const item = { kind: 'issue', state: 'open', labels: ['agent'] };
    const mine = runs_for({ kind: 'issue', repo: 'o/r', number: 9 }, runs);
    assert.equal(mine.length, 1);
    assert.deepEqual(pipeline_stage(item, { runs: mine }), pipeline_stage(item));
    assert.equal(pipeline_stage(item, { runs }).key, 'queued');
});

test('is_branch_run: CI and deploys on the default branch, without the noise (#216)', () => {
    const on = (path, more = {}) => ({ path, head_branch: 'main', event: 'push', name: 'X', ...more });
    // CI and a deploy after a merge, or dispatched by hand
    assert.equal(is_branch_run(on('.github/workflows/ci.yml', { name: 'CI' }), 'main'), true);
    assert.equal(is_branch_run(on('.github/workflows/cd.yml', { name: 'CD' }), 'main'), true);
    assert.equal(is_branch_run(on('.github/workflows/deploy.yml', { event: 'workflow_dispatch' }), 'main'), true);
    // another branch, or no default branch known
    assert.equal(is_branch_run(on('.github/workflows/ci.yml', { head_branch: '9-x' }), 'main'), false);
    assert.equal(is_branch_run(on('.github/workflows/ci.yml'), null), false);
    assert.equal(is_branch_run(on('.github/workflows/ci.yml', { head_branch: 'master' }), 'master'), true);
    // GitHub's dynamic CodeQL ("Push on main"), and CodeQL by file or by name
    assert.equal(
        is_branch_run(on('dynamic/github-code-scanning/codeql', { event: 'dynamic', name: 'CodeQL' }), 'main'),
        false
    );
    assert.equal(is_branch_run(on('.github/workflows/codeql.yml'), 'main'), false);
    assert.equal(is_branch_run(on('.github/workflows/scan.yml', { name: 'CodeQL Advanced' }), 'main'), false);
    // Dependabot, by workflow or by actor
    assert.equal(is_branch_run(on('dynamic/dependabot/dependabot-updates', { event: 'dynamic' }), 'main'), false);
    assert.equal(is_branch_run(on('.github/workflows/ci.yml', { actor: { login: 'dependabot[bot]' } }), 'main'), false);
    assert.equal(
        is_branch_run(on('.github/workflows/ci.yml', { triggering_actor: { login: 'dependabot[bot]' } }), 'main'),
        false
    );
    // scheduled housekeeping
    assert.equal(is_branch_run(on('.github/workflows/collect.yml', { event: 'schedule' }), 'main'), false);
    // the pipeline's own workflows (implement is dispatched on main; it shows as an agent run)
    for (const w of ['implement', 'review', 'agent-queue', 'automerge', 'security-fix', 'deps-update'])
        assert.equal(is_branch_run(on(`.github/workflows/${w}.yml`, { event: 'workflow_dispatch' }), 'main'), false, w);
});

test('active_branch_runs keeps the shown runs once each, newest first', () => {
    const runs = [
        { id: 1, path: '.github/workflows/ci.yml', name: 'CI', event: 'push', head_branch: 'main', status: 'in_progress', run_started_at: '2026-11-29T10:00:00Z', html_url: 'u1' },
        { id: 2, path: '.github/workflows/cd.yml', name: 'CD', event: 'push', head_branch: 'main', status: 'queued', created_at: '2026-11-29T10:05:00Z', html_url: 'u2' },
        { id: 3, path: 'dynamic/github-code-scanning/codeql', name: 'CodeQL', event: 'dynamic', head_branch: 'main', status: 'in_progress' },
        { id: 4, path: '.github/workflows/ci.yml', name: 'CI', event: 'pull_request', head_branch: '9-x', status: 'in_progress' },
        { id: 1, path: '.github/workflows/ci.yml', name: 'CI', event: 'push', head_branch: 'main', status: 'in_progress' }
    ];
    assert.deepEqual(active_branch_runs('o/r', runs, 'main'), [
        { repo: 'o/r', id: 2, workflow: 'CD', branch: 'main', status: 'queued', started_at: '2026-11-29T10:05:00Z', url: 'u2' },
        { repo: 'o/r', id: 1, workflow: 'CI', branch: 'main', status: 'in_progress', started_at: '2026-11-29T10:00:00Z', url: 'u1' }
    ]);
    assert.deepEqual(active_branch_runs('o/r', runs, null), []);
});

test('ci_by_branch: the newest CI run per branch', () => {
    const runs = [
        { path: 'w/ci.yml', head_branch: 'a', status: 'completed', conclusion: 'failure', run_started_at: '2026-11-29T09:00:00Z' },
        { path: 'w/ci.yml', head_branch: 'a', status: 'completed', conclusion: 'success', run_started_at: '2026-11-29T10:00:00Z' },
        { path: 'w/ci.yml', head_branch: 'b', status: 'completed', conclusion: 'success', run_started_at: '2026-11-29T09:00:00Z' },
        { path: 'w/ci.yml', head_branch: 'b', status: 'completed', conclusion: 'cancelled', run_started_at: '2026-11-29T10:00:00Z' },
        { path: 'w/ci.yml', head_branch: 'c', status: 'in_progress', run_started_at: '2026-11-29T10:00:00Z' },
        { path: 'w/review.yml', head_branch: 'd', status: 'completed', conclusion: 'failure' }
    ];
    assert.deepEqual(ci_by_branch(runs), { a: 'success', b: 'failure', c: 'pending' });
    assert.deepEqual(ci_by_branch(runs, ['check']), {});
});

test('runs_for matches a row by its issue, its PR or its linked PR, in its repo', () => {
    const runs = [
        { repo: 'o/r', pr: 12, issue: 9 },
        { repo: 'o/r', pr: null, issue: 5 },
        { repo: 'o/other', pr: null, issue: 5 }
    ];
    assert.equal(runs_for({ kind: 'issue', repo: 'o/r', number: 5 }, runs).length, 1);
    assert.equal(runs_for({ kind: 'issue', repo: 'o/r', number: 8, pr: 12 }, runs).length, 1);
    assert.equal(runs_for({ kind: 'pr', repo: 'o/r', number: 12 }, runs).length, 1);
    assert.equal(runs_for({ kind: 'pr', repo: 'o/r', number: 9 }, runs).length, 0);
    assert.equal(runs_for({ kind: 'draft', repo: null, number: null }, runs).length, 0);
});

test('header_detail: left out when a label shown says it, kept when none does (#301)', () => {
    assert.equal(header_detail('agent stuck', ['bug', 'agent-stuck']), null);
    assert.equal(header_detail('held', ['hold']), null);
    assert.equal(header_detail('needs your review', ['needs-owner']), null);
    assert.equal(header_detail('held, agent stuck', ['hold', 'agent-stuck']), null);
    // An issue whose PR is stuck: no label of the issue says so
    assert.deepEqual(header_detail('PR #64 agent stuck', ['agent']), { pr: 64, text: 'agent stuck' });
    assert.deepEqual(header_detail('PR #64 held, needs your review'), { pr: 64, text: 'held, needs your review' });
    // Only what no label says stays
    assert.deepEqual(header_detail('held, agent stuck', ['hold']), { pr: null, text: 'agent stuck' });
    assert.deepEqual(header_detail('CI running', ['review-ok']), { pr: null, text: 'CI running' });
    assert.equal(header_detail(null, ['hold']), null);
});

test('elapsed is short', () => {
    const now = Date.parse('2026-11-29T11:00:00Z');
    assert.equal(elapsed('2026-11-29T10:59:15Z', now), '45s');
    assert.equal(elapsed('2026-11-29T10:56:00Z', now), '4m');
    assert.equal(elapsed('2026-11-29T09:55:00Z', now), '1h 5m');
    assert.equal(elapsed(null, now), null);
});

test('agent in a repo without an agent queue is Not started, saying why (#462)', () => {
    const s = pipeline_stage(issue(['agent']), { queue: false });
    assert.equal(s.key, 'not_started');
    assert.equal(s.detail, 'no agents in this repo');
    assert.equal(pipeline_stage(issue(['agent']), { queue: true }).key, 'queued');
    // nothing else about it changes
    assert.equal(pipeline_stage(issue(['bug']), { queue: false }).detail, null);
    assert.equal(pipeline_stage(issue(['agent']), { queue: false, pr: { number: 5, state: 'merged' } }).key, 'merged');
    assert.equal(pipeline_stage(issue(['agent', 'agent-stuck']), { queue: false }).key, 'owner');
});

test('In session: a chat session is on it, until an open PR, a run or the owner says more (#468)', () => {
    const s = pipeline_stage(issue(['bug', 'in-session']));
    assert.equal(s.key, 'in_session');
    assert.equal(s.label, 'In session');
    // the queue skips it, and a merged PR may not be the end of the work
    assert.equal(key(pipeline_stage(issue(['agent', 'in-session']))), 'in_session');
    assert.equal(key(pipeline_stage(issue(['in-session']), { pr: { number: 5, state: 'merged' } })), 'in_session');
    assert.equal(key(pipeline_stage(issue(['in-session']), { pr: { number: 5, state: 'open', labels: [] } })), 'in_review');
    assert.equal(key(pipeline_stage(issue(['in-session']), { runs: [run('implement')] })), 'implementing');
    assert.equal(key(pipeline_stage(issue(['in-session', 'hold']))), 'owner');
    assert.equal(pipeline_stage(issue(['in-session'], 'closed')), null);
});

test('badges_beside: in-session is left out only when the stage says it (#486)', () => {
    const badges = [{ name: 'bug' }, { name: 'in-session' }];
    const names = stage => badges_beside(badges, stage).map(b => b.name);
    assert.deepEqual(names(pipeline_stage(issue(['bug', 'in-session']))), ['bug']);
    assert.deepEqual(names(pipeline_stage(issue(['bug', 'in-session', 'hold']))), ['bug', 'in-session']);
    assert.deepEqual(names(null), ['bug', 'in-session']);
});
