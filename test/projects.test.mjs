import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    INVOKEDB_PROJECT,
    SANDBOX_REPO,
    has_agent_queue,
    is_sandbox_project,
    queue_repos,
    active_projects,
    project_settings,
    workflow_name
} from '../lib/projects.mjs';

test('the InvokeDB project row is valid and keeps the old settings', () => {
    const p = project_settings(INVOKEDB_PROJECT);
    assert.equal(p.project, 'invokedb');
    assert.equal(p.repo, 'stevehetzl/invoke-db');
    assert.deepEqual(p.agent_workflows, [
        'implement',
        'revise',
        'repair',
        'resolve',
        'review',
        'security-fix',
        'deps-update'
    ]);
    assert.equal(p.agent_pr_label, 'agent-pr');
    assert.deepEqual([p.ci_workflow, p.deploy_workflow, p.e2e_workflow], ['ci', 'cd', 'e2e']);
    assert.equal(p.active, true);
});

test('project_settings cleans workflow names and fills defaults', () => {
    const p = project_settings({
        project: 'my-app',
        repo: 'someone/my-app',
        agent_workflows: ' claude.yml, .github/workflows/review.yaml ,,',
        ci_workflow: '',
        active: null
    });
    assert.equal(p.name, 'my-app');
    assert.deepEqual(p.agent_workflows, ['claude', 'review']);
    assert.equal(p.agent_pr_label, null, 'no label: no work items');
    assert.equal(p.ci_workflow, null);
    assert.equal(p.active, true);
    assert.equal(workflow_name('.github/workflows/x.yml'), 'x');
});

test('project_settings refuses what would break URLs or GitHub calls', () => {
    const ok = { project: 'a', repo: 'o/r', agent_workflows: 'x' };
    assert.throws(() => project_settings({ ...ok, project: 'Has Space' }), /lowercase/);
    assert.throws(() => project_settings({ ...ok, project: '-x' }), /lowercase/);
    assert.throws(() => project_settings({ ...ok, repo: 'just-a-name' }), /owner\/name/);
    assert.throws(() => project_settings({ ...ok, repo: 'o/r/../x' }), /owner\/name/);
    assert.throws(() => project_settings({ ...ok, agent_workflows: '' }), /at least one/);
    assert.throws(() => project_settings({ ...ok, agent_workflows: 'a b' }), /bad workflow/);
});

test('active_projects skips off, invalid and repeated rows', () => {
    const warnings = [];
    const rows = [
        INVOKEDB_PROJECT,
        { project: 'off', repo: 'o/off', agent_workflows: 'x', active: 0 },
        { project: 'BAD', repo: 'o/r', agent_workflows: 'x' },
        { ...INVOKEDB_PROJECT, name: 'second copy' },
        { project: 'two', repo: 'o/two', agent_workflows: 'claude', active: '1' }
    ];
    const got = active_projects(rows, w => warnings.push(w));
    assert.deepEqual(
        got.map(p => p.project),
        ['invokedb', 'two']
    );
    assert.equal(got[0].name, 'invoke-db', 'the first row wins');
    assert.equal(warnings.length, 2);
});

test('is_sandbox_project: the replay project or the sandbox repo, nothing else (#209)', () => {
    assert.equal(is_sandbox_project('replay'), true);
    assert.equal(is_sandbox_project({ project: 'replay', repo: 'o/x' }), true);
    assert.equal(is_sandbox_project({ project: 'bench', repo: SANDBOX_REPO }), true);
    assert.equal(is_sandbox_project({ project: 'bench', repo: ' Stevehetzl/Pipeline-Sandbox ' }), true);
    assert.equal(is_sandbox_project(INVOKEDB_PROJECT), false);
    assert.equal(is_sandbox_project('invokedb'), false);
    assert.equal(is_sandbox_project(null), false);
});

test('queue_repos: active projects that run implement, never the sandbox (#462)', () => {
    const row = (project, repo, agent_workflows = 'implement,review', active = 1) => ({ project, repo, agent_workflows, active });
    const queues = queue_repos(
        active_projects([
            row('dash', 'stevehetzl/Dash'),
            row('reviews', 'stevehetzl/reviews', 'review'),
            row('off', 'stevehetzl/off', 'implement', 0),
            row('replay', SANDBOX_REPO)
        ])
    );
    assert.deepEqual([...queues], ['stevehetzl/dash']);
    assert.equal(has_agent_queue(queues, 'SteveHetzl/dash'), true);
    // it has an agent-queue.yml (the reusable one) but isn't a project
    assert.equal(has_agent_queue(queues, 'stevehetzl/agent-pipeline'), false);
    assert.equal(has_agent_queue(queues, null), false);
    // the projects couldn't be read
    assert.equal(has_agent_queue(null, 'stevehetzl/agent-pipeline'), true);
});
