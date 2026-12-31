// Pure rules for a `work_items` row: one agent PR end to end, with the time-to-signal
// timestamps (labelled → PR opened → first CI result → first review verdict → merged →
// deployed → E2E passed). lib/collect.mjs gathers the inputs.

const VERDICT_LABELS = ['review-ok', 'review-changes'];
// An E2E run that starts this long before the deploy it follows still counts (clock skew)
const E2E_SLACK_MS = 60_000;

/**
 * @param {object} p
 * @param {object} p.pr { number, state (OPEN|CLOSED|MERGED), created_at, merged_at,
 *   additions, deletions, labels: string[], label_events: [{ name, at }],
 *   issue: { number, labels: string[], label_events: [{ name, at }] } | null }
 * @param {object[]} p.ci_runs the CI workflow's runs on the PR's branch
 * @param {object[]} p.cd_runs every CD run (deploys of main)
 * @param {object[]} p.e2e_runs every E2E run
 * @param {object[]} p.runs the `runs` rows of this PR (cost, repairs)
 * @param {string | null} [p.deployed] for a project whose deploys are a commit status (#478):
 *   when this PR was deployed (`status_deployed_at`), null when it isn't yet. `cd_runs` isn't
 *   read then, and `e2e_runs` are the runs that status started.
 */
export function build_work_item({ pr, ci_runs, cd_runs, e2e_runs, runs, deployed }) {
    const issue = pr.issue;
    const labelled_at = first_at(issue?.label_events || [], e => e.name === 'agent');
    const verdicts = (pr.label_events || []).filter(e => VERDICT_LABELS.includes(e.name));
    const merged_at = pr.merged_at || null;

    const by_status = deployed !== undefined;
    const deploy = merged_at && !by_status ? first_completed(cd_runs, merged_at, 0) : null;
    const deployed_at = (by_status ? merged_at && deployed : deploy?.updated_at) || null;
    const tested = deployed_at && (!by_status || e2e_had_begun(e2e_runs, deployed_at));
    const e2e = tested ? first_completed(e2e_runs, deployed_at, E2E_SLACK_MS) : null;

    const pr_runs = runs.filter(r => r.pr === pr.number);
    const cost = pr_runs.reduce((sum, r) => sum + (Number(r.cost_usd) || 0), 0);

    return {
        issue: issue?.number ?? null,
        pr: pr.number,
        labelled_at,
        pr_opened_at: pr.created_at,
        first_ci_at: first_ci_at(ci_runs, pr.created_at),
        first_verdict_at: first_at(verdicts, () => true),
        merged_at,
        deployed_at,
        e2e_at: e2e ? e2e.updated_at : null,
        review_rounds: verdicts.filter(e => e.name === 'review-changes').length,
        repairs: pr_runs.filter(r => r.agent === 'repair').length,
        outcome: outcome(pr),
        cost_usd: round(cost, 4),
        lines_changed: (pr.additions || 0) + (pr.deletions || 0)
    };
}

/** merged, closed, stuck, held or open. */
export function outcome(pr) {
    if (pr.state === 'MERGED') return 'merged';
    if (pr.state === 'CLOSED') return 'closed';
    const labels = [...(pr.labels || []), ...(pr.issue?.labels || [])];
    if (labels.includes('agent-stuck')) return 'stuck';
    if (labels.includes('hold') || labels.includes('needs-owner')) return 'held';
    return 'open';
}

/**
 * Nothing about a closed PR changes any more, nor about a merged one with E2E whose escape
 * (lib/escapes.mjs) is decided.
 */
export function is_final(item) {
    if (item.outcome === 'closed') return true;
    const decided = item.escaped !== null && item.escaped !== undefined && item.escaped !== '';
    return item.outcome === 'merged' && Boolean(item.e2e_at) && decided;
}

/** When the first CI run on the branch after the PR opened finished (any conclusion). */
export function first_ci_at(ci_runs, opened_at) {
    const opened = Date.parse(opened_at);
    const done = ci_runs
        .filter(r => r.status === 'completed' && Date.parse(r.created_at) >= opened - E2E_SLACK_MS)
        .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    return done.length ? done[0].updated_at : null;
}

/** The earliest successful run created at or after `after` (less `slack_ms`). */
export function first_completed(workflow_runs, after, slack_ms) {
    const from = Date.parse(after) - slack_ms;
    const ok = workflow_runs
        .filter(r => r.conclusion === 'success' && Date.parse(r.created_at) >= from)
        .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    return ok[0] || null;
}

/**
 * Whether E2E already ran after deploys when this one happened: a PR deployed before the first
 * run was never tested, so a run weeks later isn't its signal (#478).
 */
function e2e_had_begun(e2e_runs, deployed_at) {
    const first = Math.min(...e2e_runs.map(r => Date.parse(r.created_at)));
    return Date.parse(deployed_at) >= first - E2E_SLACK_MS;
}

/**
 * When a merge reached production, for a project whose deploys are a commit status (#478): the
 * earliest success on the merge commit or a later one of the default branch, since a deploy
 * that failed, or was skipped, goes out with the next.
 * @param {Array<{ sha: string, deployed_at: string | null }>} commits the default branch's
 *   first-parent commits, newest first (a merged branch's own commits have a preview's status)
 * @param {string | null} sha the PR's merge commit
 * @param {string | null} merged_at
 * @returns {string | null}
 */
export function status_deployed_at(commits, sha, merged_at) {
    const at = commits.findIndex(c => c.sha === sha);
    if (at < 0 || !merged_at) return null;
    const times = commits
        .slice(0, at + 1)
        .map(c => c.deployed_at)
        .filter(t => t && Date.parse(t) >= Date.parse(merged_at))
        .sort((a, b) => Date.parse(a) - Date.parse(b));
    return times[0] ?? null;
}

function first_at(events, pick) {
    const at = events
        .filter(pick)
        .map(e => e.at)
        .sort((a, b) => Date.parse(a) - Date.parse(b));
    return at[0] || null;
}

function round(n, places) {
    const f = 10 ** places;
    return Math.round(n * f) / f;
}
