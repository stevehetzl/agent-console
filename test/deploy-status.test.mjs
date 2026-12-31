// #478: a project whose deploys are a commit status (Vercel's), and pages that end at the last
// step a project tracks.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { collect } from '../lib/collect.mjs';
import { deploy_status, project_settings } from '../lib/projects.mjs';
import { build_work_item, status_deployed_at } from '../lib/signal.mjs';
import { gaps, gaps_to, last_step, time_to_signal } from '../lib/time-to-signal.mjs';

const MIN = 60_000;
const at = m => new Date(Date.parse('2026-12-20T10:00:00Z') + m * MIN).toISOString();

const PROJECT = {
    project: 'web',
    repo: 'me/web',
    agent_workflows: ['implement'],
    agent_pr_label: 'agent-pr',
    ci_workflow: null,
    deploy_workflow: 'status:Vercel',
    e2e_workflow: 'e2e'
};

test('deploy_status reads status:<context>; a workflow name stays one', () => {
    assert.equal(deploy_status('status:Vercel'), 'Vercel');
    assert.equal(deploy_status(' status: ci/deploy '), 'ci/deploy');
    for (const v of ['cd', 'status', 'status:', '', null]) assert.equal(deploy_status(v), null);
    const row = { project: 'web', repo: 'me/web', agent_workflows: 'implement' };
    const deploy = v => project_settings({ ...row, deploy_workflow: v }).deploy_workflow;
    assert.equal(deploy('status: ci/deploy'), 'status:ci/deploy');
    assert.equal(deploy('.github/workflows/cd.yml'), 'cd');
    assert.equal(deploy(''), null);
});

test('status_deployed_at: its own deploy, else the next commit that got out', () => {
    const commits = [
        { sha: 'c', deployed_at: at(30) },
        { sha: 'b', deployed_at: null }, // rate limited
        { sha: 'a', deployed_at: at(5) }
    ];
    assert.equal(status_deployed_at(commits, 'a', at(4)), at(5));
    assert.equal(status_deployed_at(commits, 'b', at(10)), at(30));
    assert.equal(status_deployed_at(commits.slice(1), 'b', at(10)), null, 'not deployed yet');
    assert.equal(status_deployed_at(commits, 'a', at(6)), at(30), 'a success before the merge is a preview');
    assert.equal(status_deployed_at(commits, 'gone', at(4)), null);
});

const PR = {
    number: 1, state: 'MERGED', created_at: at(0), merged_at: at(10), label_events: [], issue: null
};
const e2e_run = m => ({ conclusion: 'success', created_at: at(m), updated_at: at(m + 2) });

test('build_work_item: a PR deployed before E2E first ran never gets a later run', () => {
    const item = (deployed, e2e_runs) =>
        build_work_item({ pr: PR, ci_runs: [], cd_runs: [], e2e_runs, runs: [], deployed });
    assert.equal(item(at(11), [e2e_run(500), e2e_run(900)]).e2e_at, null);
    assert.equal(item(at(11), []).e2e_at, null);
    assert.equal(item(at(501), [e2e_run(500), e2e_run(900)]).e2e_at, at(502));
    assert.equal(item(at(600), [e2e_run(500), e2e_run(900)]).e2e_at, at(902), 'fixed later');
    assert.equal(item(null, [e2e_run(500)]).deployed_at, null);
});

function pr_node(number, merged, oid) {
    return {
        number, title: `Change ${number}`, body: '', state: 'MERGED',
        createdAt: at(0), mergedAt: merged, additions: 1, deletions: 1,
        headRefName: `${number}-x`, mergeCommit: { oid },
        repository: { nameWithOwner: PROJECT.repo }, author: { login: 'claude' },
        labels: { nodes: [{ name: 'agent-pr' }] },
        timelineItems: { nodes: [] }, closingIssuesReferences: { nodes: [] }
    };
}
const commit = (oid, parent, m, state = 'SUCCESS') => ({
    oid,
    parents: { nodes: parent ? [{ oid: parent }] : [] },
    status: m === null ? null : { contexts: [{ context: 'Vercel', state, createdAt: at(m) }] }
});

function fakes({ commits, stored = [], prs }) {
    const calls = [];
    const inserts = [];
    const updates = [];
    const page = nodes => ({ pageInfo: { hasNextPage: false, endCursor: null }, nodes });
    const gh = {
        graphql: async (query, vars) => {
            if (!query.includes('history(')) return { repository: { pullRequests: page(prs) } };
            calls.push(`history since ${vars.since}`);
            if (!commits) throw new Error('GraphQL: FORBIDDEN');
            return { repository: { defaultBranchRef: { target: { history: page(commits) } } } };
        },
        list: async path => {
            calls.push(path);
            return path.includes('/e2e.yml/') ? [e2e_run(21)] : [];
        },
        json: async () => ({ jobs: [] }),
        job_log: async () => null
    };
    const db = {
        query_all: async table => (table === 'work_items' ? stored : []),
        insert: async (_t, rows) => inserts.push(...rows),
        update: async (_t, rows) => updates.push(...rows),
        delete: async () => {}
    };
    return { gh, db, calls, inserts, updates };
}

test('collect: deploys from the status on main, not a preview’s, and E2E from its runs only', async () => {
    const f = fakes({
        prs: [pr_node(2, at(20), 'm2'), pr_node(1, at(10), 'm1')],
        commits: [
            commit('m2', 'm1', 21),
            commit('branch2', 'm1', 12), // PR 2's own commit: a preview, after PR 1's merge
            commit('m1', 'old', 11, 'FAILURE')
        ]
    });
    await collect({ gh: f.gh, db: f.db, project: PROJECT, log: () => {} });
    const by_pr = Object.fromEntries(f.inserts.map(r => [r.pr, r]));
    assert.equal(by_pr[1].deployed_at, at(21), 'its own deploy failed, the next took it out');
    assert.equal(by_pr[2].deployed_at, at(21));
    assert.equal(by_pr[2].e2e_at, at(23));
    assert.ok(f.calls.includes('/repos/me/web/actions/workflows/e2e.yml/runs?event=status&status=success'));
    assert.ok(!f.calls.some(c => c.includes('status:Vercel')), 'never asked for as a workflow');
});

test('collect: a stored deploy time stays, unread, and survives GitHub refusing the statuses', async () => {
    const row = {
        _id: 'w1', project: 'web', pr: 1, outcome: 'merged', escaped: null,
        merged_at: at(10), deployed_at: at(11), e2e_at: null
    };
    const kept = fakes({ prs: [pr_node(1, at(10), 'm1')], stored: [row], commits: [] });
    await collect({ gh: kept.gh, db: kept.db, project: PROJECT, log: () => {} });
    assert.ok(!kept.calls.some(c => c.startsWith('history')));

    const logs = [];
    const refused = fakes({
        prs: [pr_node(2, at(20), 'm2'), pr_node(1, at(10), 'm1')], stored: [row], commits: null
    });
    await collect({ gh: refused.gh, db: refused.db, project: PROJECT, log: m => logs.push(m) });
    assert.ok(logs.some(l => l.includes("couldn't read the Vercel status")));
    assert.ok(!refused.updates.some(u => 'deployed_at' in u));
    assert.equal(refused.inserts[0].deployed_at, null);
});

const work_item = (pr, extra) => ({
    pr, outcome: 'merged', labelled_at: at(0), pr_opened_at: at(5), merged_at: at(10),
    first_ci_at: at(6), first_verdict_at: at(7), deployed_at: null, e2e_at: null, ...extra
});

test('a project is timed to the last step it tracks', () => {
    assert.equal(last_step({ deploy_workflow: null, e2e_workflow: null }, []), 'merge');
    assert.equal(last_step({ deploy_workflow: 'status:Vercel', e2e_workflow: null }, []), 'deploy');
    const both = { deploy_workflow: 'cd', e2e_workflow: 'e2e' };
    assert.equal(last_step(both, [work_item(1)]), 'deploy', 'nothing has reached E2E yet');
    assert.equal(last_step(both, [work_item(1, { e2e_at: at(15) })]), 'e2e');
    assert.deepEqual(gaps_to('merge').map(g => g.key), ['build', 'ci', 'review', 'merge', 'total']);
    assert.equal(gaps_to('merge').at(-1).to, 'merged');
    assert.deepEqual(gaps_to('deploy').map(g => g.key), ['build', 'ci', 'review', 'merge', 'deploy', 'total']);
    assert.equal(gaps_to('deploy').at(-1).to, 'deployed');

    const item = work_item(1, { deployed_at: at(12), e2e_at: at(15) });
    assert.equal(gaps(item, 'merge').total, 10 * MIN);
    assert.equal(gaps(item, 'deploy').total, 12 * MIN);
    assert.equal(gaps(item).total, 15 * MIN);
    assert.equal(gaps(item).live, 12 * MIN);

    const t = time_to_signal([work_item(1), work_item(2, { merged_at: null })], {
        days: 0, now: Date.parse(at(60)), last: 'merge'
    });
    assert.deepEqual([t.finished, t.items, t.untested, t.slowest.length], [1, 2, 0, 1]);
});

test('items deployed before E2E first ran are counted apart, and ranked by their deploy', () => {
    const items = [
        work_item(1, { deployed_at: at(12) }), // before E2E
        work_item(2, { deployed_at: at(30), e2e_at: at(33) }), // the first with it
        work_item(3, { deployed_at: at(40) }) // E2E failed: it should have reached it
    ];
    const t = time_to_signal(items, { days: 0, now: Date.parse(at(60)) });
    assert.deepEqual([t.items, t.finished, t.untested], [3, 1, 1]);
    assert.deepEqual(t.slowest.map(s => s.pr), [2, 1]);

    const none = time_to_signal(items.slice(0, 1), { days: 0, now: Date.parse(at(60)) });
    assert.deepEqual([none.finished, none.untested], [0, 1], 'no E2E at all yet');
});

test('e2e.yml: only Vercel’s status on main, and it never passes without testing', () => {
    const file = readFileSync(new URL('../.github/workflows/e2e.yml', import.meta.url), 'utf8');
    const code = file.replace(/^\s*#.*$/gm, '');
    assert.match(code, /^on:\n {2}status:$/m);
    assert.doesNotMatch(code, /deployment_status/);
    const e2e = code.slice(code.indexOf('\n  e2e:'), code.indexOf('\n  report:'));
    assert.match(e2e, /state == 'success'[\s\S]*context == 'Vercel'[\s\S]*branches\.\*\.name, 'main'/);
    assert.doesNotMatch(e2e, /- if: (?!failure\(\))/, 'no step of it is skipped');
    const report = code.slice(code.indexOf('\n  report:'));
    assert.match(report, /\n\s+if: always\(\)\n\s+run: exit 1\n$/, 'a failed deploy ends the run as failed');
});
