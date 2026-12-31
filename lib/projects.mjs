// Pure rules for projects (#11): one GitHub repo whose agents are Claude Code in GitHub
// Actions. A `projects` row (lib/schema.mjs) becomes the settings the collector and the app use.

export const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const WORKFLOW = /^[A-Za-z0-9_.-]+$/;

/**
 * The replay suite's project (#106): the sandbox's runs, kept apart from real work. Its rows
 * never count in Work, time to signal, escapes or another project's pages.
 */
export const REPLAY_PROJECT = 'replay';

/** Whether a project's rows are replays, not real work. */
export const is_replay_project = project =>
    String(typeof project === 'string' ? project : project?.project ?? '') === REPLAY_PROJECT;

/**
 * The slug a torn-down project's rows are moved to when its name is used again (#375,
 * lib/retire.mjs): `<slug>~<UTC time>`. `~` isn't in `SLUG`, so no project can ever have it.
 * @param {string} slug
 * @param {Date} at
 */
export const retired_slug = (slug, at) => `${slug}~${at.toISOString().replace(/\D/g, '').slice(0, 14)}`;

/** Whether a row's `project` is one `retired_slug` made. */
export const is_retired_slug = project => String(project ?? '').includes('~');

/** Where cases are replayed (#105; private: the owner's `gh` reaches it, agents don't). */
export const SANDBOX_REPO = 'stevehetzl/pipeline-sandbox';

/**
 * Whether a project is the replay sandbox (#209), a test bench rather than a repo the
 * pipeline works on: the `replay` project, or any project whose repo is `SANDBOX_REPO`. It
 * stays out of the Project menu and every number under All; the collect and the judges still
 * work on it, and its replays show only on /evals/replay and the Replays tabs.
 * @param {string | { project?: string, repo?: string } | null | undefined} project a slug or a row
 */
export function is_sandbox_project(project) {
    if (is_replay_project(project)) return true;
    const repo = typeof project === 'string' ? '' : String(project?.repo ?? '');
    return repo.trim().toLowerCase() === SANDBOX_REPO.toLowerCase();
}

/**
 * The repos (lowercase) whose agent queue can start an issue (#462): the active projects that run
 * `implement`, but not the sandbox, whose queue stays off. It goes by the projects, not by whether
 * a repo has an `agent-queue.yml`: agent-pipeline has one, the reusable workflow, which queues
 * nothing of its own.
 * @param {{ project: string, repo: string, agent_workflows: string[] }[]} projects from
 *   `active_projects`
 * @returns {Set<string>}
 */
export function queue_repos(projects) {
    return new Set(
        projects
            .filter(p => p.agent_workflows.includes('implement') && !is_sandbox_project(p))
            .map(p => p.repo.toLowerCase())
    );
}

/**
 * Whether `agent` on an issue of this repo does anything. Without the projects (`queues` null:
 * they couldn't be read) every repo is taken to have a queue.
 * @param {Set<string> | null | undefined} queues from `queue_repos`
 * @param {string | null | undefined} repo
 */
export function has_agent_queue(queues, repo) {
    return !queues || queues.has(String(repo ?? '').toLowerCase());
}

/** The workflows the first project, InvokeDB, runs Claude in. */
export const DEFAULT_AGENT_WORKFLOWS = [
    'implement',
    'revise',
    'repair',
    'resolve',
    'review',
    'security-fix',
    'deps-update'
];

/** InvokeDB's own project row, the one every project before #11 belonged to. */
export const INVOKEDB_PROJECT = {
    project: 'invokedb',
    name: 'invoke-db',
    repo: 'stevehetzl/invoke-db',
    description: 'The Claude agents that build InvokeDB: implement, review, revise, repair and more.',
    agent_workflows: DEFAULT_AGENT_WORKFLOWS.join(','),
    agent_pr_label: 'agent-pr',
    ci_workflow: 'ci',
    deploy_workflow: 'cd',
    e2e_workflow: 'e2e',
    active: 1
};

/** 'implement' from 'implement', 'implement.yml' or '.github/workflows/implement.yaml'. */
export function workflow_name(value) {
    return String(value || '')
        .trim()
        .split('/')
        .pop()
        .replace(/\.ya?ml$/, '');
}

function list(value) {
    return String(value || '')
        .split(',')
        .map(workflow_name)
        .filter(Boolean);
}

function optional(value) {
    const v = workflow_name(value);
    return v || null;
}

// A `deploy_workflow` of `status:<context>` (#478): the project deploys outside Actions, and
// the deploy shows as that commit status on its default branch (Vercel's is `status:Vercel`)
const DEPLOY_STATUS = /^status:\s*(\S.*)$/;

/** The commit status a project's deploys show as, or null when a workflow deploys it (or nothing). */
export function deploy_status(value) {
    return DEPLOY_STATUS.exec(String(value || '').trim())?.[1] ?? null;
}

/**
 * A `projects` row checked and turned into settings; throws with what's wrong.
 * @returns {{ project: string, name: string, repo: string, description: string,
 *   agent_workflows: string[], agent_pr_label: string | null, ci_workflow: string | null,
 *   deploy_workflow: string | null, e2e_workflow: string | null, active: boolean }}
 */
export function project_settings(row) {
    const project = String(row?.project || '').trim();
    if (!SLUG.test(project)) {
        throw new Error(
            `project ${JSON.stringify(project)}: lowercase letters, digits and -, at most 40`
        );
    }
    const repo = String(row.repo || '').trim();
    if (!REPO.test(repo)) throw new Error(`${project}: repo must be owner/name`);
    const workflows = list(row.agent_workflows);
    const bad = workflows.find(w => !WORKFLOW.test(w));
    if (bad) throw new Error(`${project}: bad workflow name ${JSON.stringify(bad)}`);
    if (!workflows.length) throw new Error(`${project}: name at least one agent workflow`);
    const label = String(row.agent_pr_label || '').trim();
    return {
        project,
        name: String(row.name || '').trim() || project,
        repo,
        description: String(row.description || '').trim(),
        agent_workflows: workflows,
        agent_pr_label: label || null,
        ci_workflow: optional(row.ci_workflow),
        deploy_workflow: deploy_status(row.deploy_workflow)
            ? `status:${deploy_status(row.deploy_workflow)}`
            : optional(row.deploy_workflow),
        e2e_workflow: optional(row.e2e_workflow),
        // A row without `active` counts as active; 0 turns a project off
        active: row.active === undefined || row.active === null || Number(row.active) !== 0
    };
}

/** The active projects of the table's rows, skipping (and reporting) invalid ones. */
export function active_projects(rows, warn = () => {}) {
    const out = [];
    const seen = new Set();
    for (const row of rows) {
        let p;
        try {
            p = project_settings(row);
        } catch (e) {
            warn(e.message);
            continue;
        }
        if (seen.has(p.project)) {
            warn(`${p.project}: listed twice, the first row wins`);
            continue;
        }
        seen.add(p.project);
        if (p.active) out.push(p);
    }
    return out;
}
