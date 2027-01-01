// Pure rules for the Work page's Pipeline column and "Running now" strip (#50; with the CI and
// deploy runs on each repo's default branch since #216): where each issue
// or PR is in the agent pipeline (AGENTS.md, "The cloud agent"), from its labels, its linked PR,
// that PR's CI and the agent runs in progress. lib/live-copy.mjs reads the runs from GitHub and
// keeps a copy in InvokeDB (#81); this file decides.

/** The stages, in the order of the issue's table, with their badge tone. */
export const STAGES = {
    not_started: { label: 'Not started', tone: 'muted' },
    queued: { label: 'Queued', tone: 'muted' },
    in_session: { label: 'In session', tone: 'running' },
    implementing: { label: 'Implementing', tone: 'running' },
    in_review: { label: 'In review', tone: 'running' },
    revising: { label: 'Revising', tone: 'running' },
    fixing_ci: { label: 'Fixing CI', tone: 'critical' },
    resolving: { label: 'Resolving conflicts', tone: 'running' },
    ready: { label: 'Ready to merge', tone: 'good' },
    owner: { label: 'Waiting on owner', tone: 'owner' },
    merged: { label: 'Merged', tone: 'muted' }
};

/** The agent workflow (its file's name) whose run in progress puts an item in a stage. */
export const STAGE_BY_AGENT = {
    implement: 'implementing',
    review: 'in_review',
    revise: 'revising',
    repair: 'fixing_ci',
    resolve: 'resolving'
};

/**
 * The agents that work on no ticket in particular (#252): their runs are listed as going, on
 * Work's "Running now" and on Runs, but put no row in a stage.
 */
export const UNSTAGED_AGENTS = ['security-fix', 'deps-update'];

/** Every agent whose runs in progress the live copy keeps. */
const LIVE_AGENTS = [...Object.keys(STAGE_BY_AGENT), ...UNSTAGED_AGENTS];

/** Labels that hand an item to the owner, in the order they're named. */
export const OWNER_LABELS = ['hold', 'needs-owner', 'agent-stuck'];
/** Each owner label in words, for the stage's reason (#66). */
const OWNER_WORDS = { hold: 'held', 'needs-owner': 'needs your review', 'agent-stuck': 'agent stuck' };

/**
 * Why an item waits on the owner, in words, or null: its own owner labels, then its open PR's,
 * named so it doesn't read as a label of the item ("PR #64 held").
 */
function owner_reason(own_labels, pr) {
    const words = labels => OWNER_LABELS.filter(l => labels.has(l)).map(l => OWNER_WORDS[l]);
    const own = words(new Set(own_labels));
    if (own.length) return own.join(', ');
    const theirs = pr ? words(new Set(pr.labels || [])) : [];
    if (!theirs.length) return null;
    return pr.number ? `PR #${pr.number} ${theirs.join(', ')}` : theirs.join(', ');
}

/**
 * A stage's reason as a ticket's header says it beside the badge (#301), with the labels on the
 * same line: what one of them already says (`hold`, `needs-owner`, `agent-stuck`) is left out,
 * so null when they say all of it. `pr` is the PR it names ("PR #64 held"), apart so the header
 * can link it.
 * @param {string | null | undefined} detail a stage's detail
 * @param {string[]} [shown] the names of the labels shown
 * @returns {{ pr: number | null, text: string } | null}
 */
export function header_detail(detail, shown = []) {
    if (!detail) return null;
    const named = detail.match(/^PR #(\d+) (.+)$/);
    const said = new Set(OWNER_LABELS.filter(l => shown.includes(l)).map(l => OWNER_WORDS[l]));
    const text = (named ? named[2] : detail)
        .split(', ')
        .filter(words => !said.has(words))
        .join(', ');
    return text ? { pr: named ? Number(named[1]) : null, text } : null;
}

/** The label that queues an issue for implement. */
export const AGENT_LABEL = 'agent';
/** The label of an issue a chat session is working on: the queue skips it (#468). */
export const IN_SESSION_LABEL = 'in-session';

/**
 * The labels shown beside a stage: `in-session` is left out when the stage is In session, which
 * says the same (#486). Beside any other stage it stays, as nothing else says it.
 * @template {{ name: string }} B
 * @param {B[]} badges
 * @param {{ key: string } | null} stage
 * @returns {B[]}
 */
export function badges_beside(badges, stage) {
    return stage?.key === 'in_session' ? badges.filter(b => b.name !== IN_SESSION_LABEL) : badges;
}

/**
 * @typedef {{ number: number, state: string, labels?: string[] | null }} LinkedPr
 * @typedef {{ agent: string, status: string, started_at: string | null, url: string }} ActiveRun
 * @typedef {'success' | 'failure' | 'pending' | null} Ci
 * @typedef {{ key: string, label: string, tone: string, detail: string | null,
 *   run: ActiveRun | null }} Stage
 */

const stage = (key, { detail = null, run = null } = {}) => ({ key, ...STAGES[key], detail, run });

/** 'implement' from '.github/workflows/implement.yml' (or a bare name). */
export function agent_of(path) {
    const base = String(path || '').split('/').pop() || '';
    return base.replace(/\.ya?ml$/, '');
}

/**
 * One issue or PR's pipeline stage, or null when it's closed or merged (its row shows none).
 * First a run in progress (the newest one's stage, linked), then the owner's labels on it or
 * its PR (hold, needs-owner, agent-stuck: Waiting on owner, saying which), then:
 * - an open PR (the item, or an issue's linked PR): CI failed → Fixing CI; `review-changes` →
 *   Revising; `review-ok` with CI passed (or unknown, without live data) → Ready to merge;
 *   otherwise (no verdict yet, or CI still running) → In review;
 * - an open issue labelled `in-session` → In session (#468), also when a PR of it merged: the
 *   label stays until the work is done;
 * - an open issue whose PR merged → Merged; labelled `agent` → Queued, or in a repo without an
 *   agent queue (#462) Not started, saying so; else Not started.
 * @param {{ kind: string, state: string, labels: string[] }} item
 * @param {{ pr?: LinkedPr | null, ci?: Ci, runs?: ActiveRun[], queue?: boolean }} [o] `pr` an
 *   issue's linked PR; `queue` whether its repo has an agent queue (`has_agent_queue`)
 * @returns {Stage | null}
 */
export function pipeline_stage(item, { pr = null, ci = null, runs = [], queue = true } = {}) {
    if (String(item.state || 'open').toLowerCase() !== 'open') return null;
    if (item.kind === 'draft') return null;

    const active = runs
        .filter(r => STAGE_BY_AGENT[r.agent])
        .sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')));
    if (active[0]) return stage(STAGE_BY_AGENT[active[0].agent], { run: active[0] });

    const own = item.kind === 'pr';
    const linked = own ? { number: 0, state: 'open', labels: item.labels } : pr;
    const pr_state = String(linked?.state || '').toLowerCase();
    const open_pr = pr_state === 'open';
    const labels = new Set([...(item.labels || []), ...(open_pr ? linked?.labels || [] : [])]);

    const why = owner_reason(item.labels || [], !own && open_pr ? linked : null);
    if (why) return stage('owner', { detail: why });

    if (open_pr) {
        if (ci === 'failure') return stage('fixing_ci');
        if (labels.has('review-changes')) return stage('revising');
        if (labels.has('review-ok')) {
            if (ci === 'pending') return stage('in_review', { detail: 'CI running' });
            return stage('ready');
        }
        return stage('in_review');
    }
    if (labels.has(IN_SESSION_LABEL)) return stage('in_session');
    if (pr_state === 'merged') return stage('merged');
    if (labels.has(AGENT_LABEL)) {
        return queue ? stage('queued') : stage('not_started', { detail: 'no agents in this repo' });
    }
    return stage('not_started');
}

/**
 * The run-names by which these agents' callers say what a run is on (#250): a dispatched or
 * `workflow_run` run of theirs is on the default branch, and GitHub names no PR for it. Each
 * captures a PR's number, then a branch. Resolve names only a PR: any other run of it may work
 * on every open PR.
 */
const RUN_NAMES = {
    revise: /^Revise (?:PR #(\d+)|branch (\S+))$/,
    repair: /^Repair (?:PR #(\d+)|branch (\S+))$/,
    resolve: /^Resolve PR #(\d+)$/
};

/**
 * What a workflow run is about: its PR and its issue. A run-name of RUN_NAMES decides alone
 * (`named`: the run is known to be on that, even when it's no open PR's branch). Otherwise the
 * PR is from the run's own PR list, or its head branch being an open PR's. The issue is from a
 * `<issue>-<slug>` branch, or `#N` in an implement run's title. Implement runs are dispatched on
 * `main`, so without `#N` in their title they name nothing.
 * @param {{ path?: string, head_branch?: string | null, display_title?: string | null,
 *   pull_requests?: { number: number }[] }} run
 * @param {{ number: number, head: string }[]} open_prs the repo's open PRs and head branches
 * @returns {{ pr: number | null, issue: number | null, named?: true }}
 */
export function run_target(run, open_prs = []) {
    const agent = agent_of(run.path);
    const named = RUN_NAMES[agent]?.exec(String(run.display_title || ''));
    const number = named?.[1] ? Number(named[1]) : null;
    const branch =
        number !== null
            ? String(open_prs.find(p => p.number === number)?.head || '')
            : String((named ? named[2] : run.head_branch) || '');
    const by_branch = open_prs.find(p => p.head === branch);
    const listed = named ? null : run.pull_requests?.[0]?.number;
    const pr = number ?? listed ?? by_branch?.number ?? null;
    const prefix = branch.match(/^(\d+)-/);
    let issue = prefix ? Number(prefix[1]) : null;
    if (issue === null && agent === 'implement') {
        const title = String(run.display_title || '').match(/#(\d+)/);
        if (title) issue = Number(title[1]);
    }
    return named ? { pr, issue, named: true } : { pr, issue };
}

/**
 * The repo's agent runs in progress or queued (the stages' agents and UNSTAGED_AGENTS), with
 * what each is about, newest first.
 * @param {string} repo
 * @param {any[]} runs GitHub workflow runs (status in_progress or queued)
 * @param {{ number: number, head: string }[]} open_prs
 */
export function active_agent_runs(repo, runs, open_prs = []) {
    const seen = new Set();
    return runs
        .filter(r => {
            if (seen.has(r.id)) return false;
            seen.add(r.id);
            return LIVE_AGENTS.includes(agent_of(r.path));
        })
        .map(r => ({
            repo,
            id: r.id,
            agent: agent_of(r.path),
            status: String(r.status || 'in_progress'),
            started_at: r.run_started_at || r.created_at || null,
            url: r.html_url,
            ...run_target(r, open_prs)
        }))
        .sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')));
}

/**
 * The pipeline's own workflows (agent-pipeline's callers): never shown as a default-branch
 * run (#216). The agents show as agent runs; the rest are its housekeeping.
 */
export const PIPELINE_WORKFLOWS = [...LIVE_AGENTS, 'agent-queue', 'automerge'];

/** Events whose runs on the default branch are noise: schedules and GitHub's dynamic CodeQL. */
const QUIET_EVENTS = ['schedule', 'dynamic'];
/** A workflow, by its file or its name, that's noise anywhere: CodeQL and Dependabot. */
const NOISE = /codeql|code-scanning|dependabot/i;

/**
 * Whether a workflow run in progress or queued is one Work shows as running on the default
 * branch (#216): a run on `default_branch` (CI, a deploy after a merge) that isn't the
 * pipeline's own (PIPELINE_WORKFLOWS), a schedule, GitHub's dynamic CodeQL ("Push on main",
 * `dynamic/github-code-scanning/...`), CodeQL or Dependabot. The one place for the filter.
 * @param {{ path?: string, name?: string | null, event?: string, head_branch?: string | null,
 *   actor?: { login?: string } | null, triggering_actor?: { login?: string } | null }} run
 * @param {string | null | undefined} default_branch
 */
export function is_branch_run(run, default_branch) {
    if (!default_branch || run.head_branch !== default_branch) return false;
    const path = String(run.path || '');
    if (path.startsWith('dynamic/')) return false;
    if (QUIET_EVENTS.includes(String(run.event || ''))) return false;
    if (PIPELINE_WORKFLOWS.includes(agent_of(path))) return false;
    if (NOISE.test(path) || NOISE.test(String(run.name || ''))) return false;
    const actors = [run.actor?.login, run.triggering_actor?.login].map(a => String(a || ''));
    if (actors.some(a => /^dependabot/i.test(a))) return false;
    return true;
}

/**
 * The repo's runs in progress or queued on its default branch that Work shows (#216,
 * `is_branch_run`), once each, newest first, each with its workflow's name.
 * @param {string} repo
 * @param {any[]} runs GitHub workflow runs (status in_progress or queued)
 * @param {string | null | undefined} default_branch
 */
export function active_branch_runs(repo, runs, default_branch) {
    const seen = new Set();
    return runs
        .filter(r => {
            if (seen.has(r.id)) return false;
            seen.add(r.id);
            return is_branch_run(r, default_branch);
        })
        .map(r => ({
            repo,
            id: r.id,
            workflow: String(r.name || agent_of(r.path)),
            branch: String(default_branch),
            status: String(r.status || 'in_progress'),
            started_at: r.run_started_at || r.created_at || null,
            url: r.html_url || ''
        }))
        .sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')));
}

/**
 * Each open PR's CI from the repo's recent workflow runs: the newest run of a CI workflow on
 * its head branch, 'pending' while it runs, else 'success' or 'failure' (any other conclusion
 * but skipped or neutral counts as failed). Keyed by head branch.
 * @param {any[]} runs recent workflow runs, any status
 * @param {string[]} [ci_workflows] the CI workflows' names ('ci' for ci.yml)
 * @returns {Record<string, Ci>}
 */
export function ci_by_branch(runs, ci_workflows = ['ci']) {
    const out = {};
    const newest = {};
    for (const r of runs) {
        if (!ci_workflows.includes(agent_of(r.path))) continue;
        const branch = r.head_branch;
        if (!branch) continue;
        const at = String(r.run_started_at || r.created_at || '');
        if (newest[branch] !== undefined && newest[branch] >= at) continue;
        newest[branch] = at;
        if (r.status !== 'completed') out[branch] = 'pending';
        else if (['success', 'skipped', 'neutral'].includes(r.conclusion)) out[branch] = 'success';
        else out[branch] = 'failure';
    }
    return out;
}

/**
 * The runs in progress for one Work row: those naming its issue or its PR (a PR row: its
 * number; an issue row: its number or its linked PR's).
 * @param {{ kind: string, repo: string | null, number: number | null, pr?: number | null }} row
 * @param {{ repo: string, pr: number | null, issue: number | null }[]} runs
 */
export function runs_for(row, runs) {
    if (!row.repo || !row.number) return [];
    return runs.filter(r => {
        if (r.repo !== row.repo) return false;
        if (row.kind === 'pr') return r.pr === row.number;
        return r.issue === row.number || (row.pr != null && r.pr === Number(row.pr));
    });
}

/**
 * How long a run has been going, short: '45s', '4m', '1h 5m'; null without a start.
 * @param {string | null} started_at ISO
 * @param {number} now
 */
export function elapsed(started_at, now) {
    const t = Date.parse(String(started_at || ''));
    if (!Number.isFinite(t)) return null;
    const s = Math.max(0, Math.floor((now - t) / 1000));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m`;
    return `${Math.floor(m / 60)}h ${m % 60}m`;
}
