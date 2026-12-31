// Server-only reads from InvokeDB, and the refresh of the Work page's copy of the boards (#77).
// The keys stay on the server: `server-only` makes any import of this file from a client
// component a build error.
import 'server-only';
import { cacheLife, cacheTag } from 'next/cache';
import { after } from 'next/server';
import { DEFAULT_OWNER } from './auth.mjs';
import { copy_state } from './boards.mjs';
import { one_per_item, read_sync, refresh_boards } from './boards-sync.mjs';
import { GitHub } from './github.mjs';
import { InvokeDB } from './invokedb.mjs';
import { live_from_rows, NO_LIVE } from './live-copy.mjs';
import { active_projects, queue_repos } from './projects.mjs';
import { retry_once } from './refresh-failure.mjs';
import { baseline_marks } from './replay.mjs';
import { TABLE } from './schema.mjs';

export interface Project {
    project: string;
    name: string;
    repo: string;
    description: string;
    agent_workflows: string[];
    agent_pr_label: string | null;
    ci_workflow: string | null;
    deploy_workflow: string | null;
    e2e_workflow: string | null;
    active: boolean;
}

export interface Run {
    _id: string;
    run_id: string;
    source: string;
    agent: string;
    issue: number | null;
    pr: number | null;
    model: string | null;
    started_at: string;
    ended_at: string | null;
    duration_ms: number | null;
    num_turns: number | null;
    cost_usd: number | null;
    outcome: string;
    url: string;
    project: string;
}

export interface Span {
    _id: string;
    span_id: string;
    run_id: string;
    parent_span_id: string | null;
    name: string;
    kind: string;
    started_at: string;
    duration_ms: number | null;
    status: string | null;
    error: string | null;
}

export interface RunFilters {
    agent?: string;
    outcome?: string;
    pr?: number;
}

export const PAGE_SIZE = 50;

function db() {
    return new InvokeDB();
}

interface Filter {
    column: string;
    op: string;
    value: string | number;
}

const in_project = (project: string): Filter => ({ column: 'project', op: 'eq', value: project });

/** The cache tag of `projects()`, expired when a project is removed (#373). */
export const PROJECTS_TAG = 'projects';

/** The active projects, in the table's order. */
export async function projects(): Promise<Project[]> {
    'use cache';
    cacheLife('minutes');
    cacheTag(PROJECTS_TAG);
    return active_projects(await db().query_all(TABLE.projects)) as Project[];
}

/** The repos with an agent queue (#462, `queue_repos`); null when the projects can't be read. */
export async function agent_queues(): Promise<Set<string> | null> {
    try {
        return queue_repos(await projects());
    } catch {
        return null;
    }
}

export interface ProjectRow {
    _id: string;
    project: string;
    repo: string;
}

/** Every `projects` row as stored, not cached: what teardown (#373) lists and checks. */
export async function project_rows(): Promise<ProjectRow[]> {
    return (await db().query_all(TABLE.projects)) as ProjectRow[];
}

/**
 * Deletes one `projects` row (#373), with INVOKEDB_PROJECTS_KEY (read-write on `projects`
 * only). Null when it isn't set: then teardown can't remove the row.
 */
export function project_row_deleter(): ((id: string) => Promise<void>) | null {
    const key = process.env.INVOKEDB_PROJECTS_KEY;
    if (!key) return null;
    return id => new InvokeDB({ key }).delete(TABLE.projects, [id]);
}

export async function project(slug: string): Promise<Project | null> {
    return (await projects()).find(p => p.project === slug) ?? null;
}

/** Every run of a project, for its overview (a few hundred rows; cached for a few minutes). */
export async function all_runs(project: string): Promise<Run[]> {
    'use cache';
    cacheLife('minutes');
    return (await db().query_all(TABLE.runs, { filters: [in_project(project)] })) as Run[];
}

export interface WorkItem {
    _id: string;
    issue: number | null;
    pr: number;
    labelled_at: string | null;
    pr_opened_at: string | null;
    first_ci_at: string | null;
    first_verdict_at: string | null;
    merged_at: string | null;
    deployed_at: string | null;
    e2e_at: string | null;
    review_rounds: number | null;
    repairs: number | null;
    outcome: string;
    cost_usd: number | null;
    lines_changed: number | null;
    project: string;
    escaped?: number | null;
    escaped_by?: number | null;
    escape_kind?: string | null;
    escape_files?: string | null;
    /** #167: why the fix counted (`named`, or the lines it rewrote), and the rule version */
    escape_note?: string | null;
    escape_rule?: string | null;
    /** A replayed case's PR (#106, project `replay`) */
    replay_label?: string | null;
    case_id?: string | null;
    checks?: number | null;
    num_turns?: number | null;
    duration_ms?: number | null;
}

/** Every work item of a project, for time to signal (one per agent PR; cached a few minutes). */
export async function work_items(project: string): Promise<WorkItem[]> {
    'use cache';
    cacheLife('minutes');
    return (await db().query_all(TABLE.work_items, {
        filters: [in_project(project)]
    })) as WorkItem[];
}

export interface EvalResult {
    _id: string;
    result_id: string;
    pr: number;
    judge: string;
    judge_version: number;
    score: number | null;
    passed: number | null;
    reasoning: string;
    details: string | null;
    judge_model: string | null;
    judged_at: string;
    cost_usd: number | null;
    project: string;
    replay_label?: string | null;
    case_id?: string | null;
}

export interface EvalCase {
    case_id: string;
    dataset: string;
    input: string;
    expected: string;
    tags: string;
    project: string;
}

/** Every replay case (#104), for the replay comparison's reference PRs (#107) and a project's Replays tab (#206). */
export async function eval_cases(): Promise<EvalCase[]> {
    'use cache';
    cacheLife('minutes');
    return (await db().query_all(TABLE.eval_cases)) as EvalCase[];
}

export interface ReplayRecord {
    label: string;
    dataset: string | null;
    ref: string | null;
    commits: string | null;
    baseline: number | null;
    marked_at: string | null;
}

async function replay_records(): Promise<ReplayRecord[]> {
    'use cache';
    cacheLife('minutes');
    return (await db().query_all(TABLE.replays)) as ReplayRecord[];
}

/**
 * The replay labels marked as baselines (#289). `failed` when they can't be read (the `replays`
 * table isn't made yet, say): the pages then go by the labels' names and say so. A failure
 * isn't cached.
 */
export async function replay_marks(): Promise<{ marks: Map<string, number>; failed: boolean }> {
    try {
        return { marks: baseline_marks(await replay_records()), failed: false };
    } catch (e) {
        console.error('replay marks:', e instanceof Error ? e.message : e);
        return { marks: new Map(), failed: true };
    }
}

/** Every judge result of a project (#5; cached a few minutes). */
export async function eval_results(project: string): Promise<EvalResult[]> {
    'use cache';
    cacheLife('minutes');
    return (await db().query_all(TABLE.eval_results, {
        filters: [in_project(project)]
    })) as EvalResult[];
}

async function scorecard_tables(project: string) {
    'use cache';
    cacheLife('minutes');
    const client = db();
    const [cards, misses] = await Promise.all([
        client.query_all(TABLE.scorecards, { filters: [in_project(project)] }),
        client.query_all(TABLE.scorecard_misses, { filters: [in_project(project)] })
    ]);
    return { cards, misses } as {
        cards: Record<string, unknown>[];
        misses: Record<string, unknown>[];
    };
}

/**
 * A project's model scorecards and their misses (#424; cached a few minutes). `failed` when
 * they can't be read (the tables aren't made yet, say); a failure isn't cached.
 */
export async function scorecards(project: string) {
    try {
        return { ...(await scorecard_tables(project)), failed: false };
    } catch (e) {
        console.error('scorecards:', e instanceof Error ? e.message : e);
        return { cards: [], misses: [], failed: true };
    }
}

export interface BoardItem {
    item_id: string;
    board: number | null;
    board_title: string | null;
    position: number | null;
    kind: 'issue' | 'pr' | 'draft';
    repo: string | null;
    number: number | null;
    title: string;
    url: string | null;
    state: string;
    status: string | null;
    labels: string | null;
    assignees: string | null;
    pr: number | null;
    pr_state: string | null;
    updated_at: string | null;
    closed_at: string | null;
    /** Set by `work_view` on a quiet board's done items older than DONE_DAYS (#166) */
    older?: boolean;
    /** Set by `work_view` on an issue's Needs you row that stands for its PR too (#315) */
    owner_pr?: BoardItem;
}

export interface LiveRun {
    repo: string;
    id: number;
    agent: string;
    status: string;
    started_at: string | null;
    url: string;
    pr: number | null;
    issue: number | null;
}

/** A CI or deploy run in progress or queued on a repo's default branch (#216). */
export interface BranchRun {
    repo: string;
    id: number;
    /** The workflow's name, as GitHub shows it ('CI', 'CD') */
    workflow: string;
    branch: string;
    status: string;
    started_at: string | null;
    url: string;
}

export interface LivePr {
    number: number;
    head: string;
    labels: string[];
    ci: 'success' | 'failure' | 'pending' | null;
    /** Whether a PR waiting on the owner merges cleanly (#175); null when unknown. */
    mergeable?: 'clean' | 'conflicting' | null;
}

/** The copy of the live pipeline (#81, lib/live-copy.mjs); `enabled` false without one. */
export interface LivePipeline {
    enabled: boolean;
    runs: LiveRun[];
    /** CI and deploy runs on each repo's default branch (#216, `is_branch_run`). */
    branch_runs: BranchRun[];
    /** Open PRs by repo, then number. */
    prs: Record<string, Record<number, LivePr>>;
    /** Repos GitHub wouldn't read (no access, or an error), so their stages come from labels. */
    failed: string[];
    /** By `owner/name#n`, the first line of why a stuck ticket is (#414); public repos only. */
    reasons?: Record<string, string>;
}

export type BoardsRead =
    | { ok: true; rows: BoardItem[]; fetched_at: number; live: LivePipeline }
    | { ok: false; reason: 'not_set' | 'syncing' };

/** Whose boards Work shows: the owners of the projects' repos, else the owner's login. */
export async function board_owners(): Promise<string[]> {
    let owners: string[] = [];
    try {
        owners = (await projects()).map(p => p.repo.split('/')[0]).filter(Boolean);
    } catch {
        // InvokeDB down: still the owner's boards
    }
    if (!owners.length) owners = [(process.env.OWNER_LOGIN || '').trim() || DEFAULT_OWNER];
    return [...new Set(owners)].sort();
}

/**
 * What refreshes the copy (#77): GitHub with GITHUB_READ_TOKEN (a classic token with `repo`
 * and `read:project`) and InvokeDB with INVOKEDB_BOARDS_KEY (read-write on `board_items`,
 * `board_sync` and `live_pipeline` only, #81). Null when either isn't set; Work then only
 * shows the copy it has.
 */
function boards_writer() {
    const token = process.env.GITHUB_READ_TOKEN;
    const key = process.env.INVOKEDB_BOARDS_KEY;
    if (!token || !key) return null;
    return { gh: new GitHub(token), db: new InvokeDB({ key }) };
}

/**
 * Refreshes the copy of the boards if it may (lib/boards-sync.mjs). `force` is the pinger's
 * call (/api/boards/refresh): it refreshes even a fresh copy, though never two at once.
 */
export async function refresh_board_copy({ force = false } = {}) {
    const writer = boards_writer();
    if (!writer) return { ran: false as const, why: 'not_set' as const };
    return refresh_boards({
        ...writer,
        owners: await board_owners(),
        ci_workflows: await ci_workflows(),
        force
    });
}

/** Each project repo's CI workflow, for the open PRs' CI (#50); every other repo's is `ci`. */
async function ci_workflows(): Promise<Record<string, string[]>> {
    const ci: Record<string, string[]> = {};
    try {
        for (const p of await projects()) if (p.ci_workflow) ci[p.repo] = [p.ci_workflow];
    } catch {
        // without the projects, every repo's CI is `ci`
    }
    return ci;
}

/**
 * The stored copy of the boards, its `board_sync` row and the live pipeline's rows (#81), read
 * with the app's read-only key. The live rows read as none when they can't be read (no table
 * yet), so the stages come from the labels.
 */
async function read_copy() {
    const d = db();
    // A failed read is tried once more after a second (#154): InvokeDB's deploys leave a gap
    // of a few seconds
    const [rows, sync, live] = await retry_once(() =>
        Promise.all([
            d.query_all(TABLE.board_items),
            read_sync(d),
            d.query_all(TABLE.live_pipeline).catch(() => [])
        ])
    );
    return { rows: one_per_item(rows) as BoardItem[], sync, live: live as Record<string, unknown>[] };
}

/**
 * The stored copy's rows only, never refreshing it: what the `agent` toggle (#39) checks a
 * request against, so the toggle itself never writes to InvokeDB.
 */
export async function board_copy_rows(): Promise<BoardItem[]> {
    return (await read_copy()).rows;
}

/**
 * The stored copy's rows and its live pipeline (#81), never refreshing it: a ticket's page on
 * Work (#222) finds its row here, so an unknown ticket is a 404 without a GitHub call.
 */
export async function board_copy(): Promise<{ rows: BoardItem[]; live: LivePipeline; now: number }> {
    const copy = await read_copy();
    const now = Date.now();
    const live = (copy.live.length ? live_from_rows(copy.live, now) : NO_LIVE) as LivePipeline;
    return { rows: copy.rows, live, now };
}

/**
 * Every item on the owners' boards, for the Work page (#30, #77; not per project), and the
 * live pipeline's runs and open PRs (#81), from InvokeDB's copy, which the refresh keeps current (the Mac mini's pinger calls it every
 * minute). Not cached: one InvokeDB read, so every instance sees the same copy. A copy older
 * than 15 s is refreshed after the response (`after`); one older than 2 min, or none, is
 * refreshed first, so a visit after a long gap doesn't show old boards. A GitHub error then
 * throws only when there's no copy to show.
 */
export async function board_items(): Promise<BoardsRead> {
    let copy = await read_copy();
    const state = copy_state(copy.sync, Date.now());
    if (state === 'wait') {
        try {
            const done = await refresh_board_copy();
            if (done.ran) copy = await read_copy();
        } catch (e) {
            if (!copy.rows.length) throw e;
        }
    } else if (state === 'stale') {
        after(() => refresh_board_copy().catch(() => {}));
    }
    const fetched_at = Number(copy.sync?.fetched_at) || 0;
    if (!fetched_at) return { ok: false, reason: boards_writer() ? 'syncing' : 'not_set' };
    // The live copy is used only while it's recent (LIVE_MAX_AGE_MS), else the stages come from
    // the labels
    const live = (copy.live.length ? live_from_rows(copy.live, Date.now()) : NO_LIVE) as LivePipeline;
    return { ok: true, rows: copy.rows, fetched_at, live };
}

/**
 * The stored board items' repos (#45): what the Agent panel's Create may file issues in. Read
 * from InvokeDB's copy on each Create (not cached), never taken from the browser.
 */
export async function board_repo_rows(): Promise<{ repo: string | null }[]> {
    return (await read_copy()).rows.map(r => ({ repo: r.repo }));
}

export interface SyncRow {
    fetched_at: number;
    pinged_at: number;
    rows: number;
    error: string;
}

/**
 * The Admin page's look at the boards copy and the pinger (#79): the `board_sync` row, read
 * with the app's read-only key. Not cached, so it says how things stand right now.
 */
export async function board_sync_row(): Promise<SyncRow | null> {
    return (await read_sync(db())) as SyncRow | null;
}

export interface JudgeCost {
    judged_at: string;
    cost_usd: number | null;
}

/** Every project's judgments, only when and what each cost, for the Admin page (#79). */
export async function judge_costs(): Promise<JudgeCost[]> {
    'use cache';
    cacheLife('minutes');
    return (await db().query_all(TABLE.eval_results, {
        fields: ['judged_at', 'cost_usd']
    })) as JudgeCost[];
}

/** One page of a project's runs, newest first. */
export async function runs_page(
    project: string,
    filters: RunFilters,
    cursor: string | null
): Promise<{ data: Run[]; next_cursor: string | null }> {
    'use cache';
    cacheLife('minutes');
    const where: Filter[] = [in_project(project)];
    if (filters.agent) where.push({ column: 'agent', op: 'eq', value: filters.agent });
    if (filters.outcome) where.push({ column: 'outcome', op: 'eq', value: filters.outcome });
    if (filters.pr) where.push({ column: 'pr', op: 'eq', value: filters.pr });
    return await db().call('POST', 'query', TABLE.runs, {
        filters: where,
        sort: [{ column: 'started_at', dir: 'desc' }],
        limit: PAGE_SIZE,
        cursor
    });
}

const newest_first = [{ column: 'started_at', dir: 'desc' }];

/** One page of several projects' runs, newest first, for the Runs page (#233). */
export async function runs_feed(
    projects: string[],
    agents: string[],
    outcomes: string[],
    cursor: string | null
): Promise<{ data: Run[]; next_cursor: string | null }> {
    'use cache';
    cacheLife('minutes');
    if (!projects.length) return { data: [], next_cursor: null };
    const where: { column: string; op: string; value: string | string[] }[] = [
        { column: 'project', op: 'in', value: projects }
    ];
    if (agents.length) where.push({ column: 'agent', op: 'in', value: agents });
    if (outcomes.length) where.push({ column: 'outcome', op: 'in', value: outcomes });
    return await db().call('POST', 'query', TABLE.runs, {
        filters: where,
        sort: newest_first,
        limit: PAGE_SIZE,
        cursor
    });
}

/**
 * Every run naming one of these tickets (its issue or its PR), for the Runs page's "Only
 * tickets that need you" (#233): two reads per project, so a run naming both comes back twice
 * (`page_runs`).
 */
export async function runs_of_tickets(
    tickets: { project: string; numbers: number[] }[],
    agents: string[],
    outcomes: string[]
): Promise<Run[]> {
    'use cache';
    cacheLife('minutes');
    const client = db();
    const reads = tickets.flatMap(t =>
        ['issue', 'pr'].map(column =>
            client.query_all(TABLE.runs, {
                filters: [
                    in_project(t.project),
                    { column, op: 'in', value: t.numbers },
                    ...(agents.length ? [{ column: 'agent', op: 'in', value: agents }] : []),
                    ...(outcomes.length ? [{ column: 'outcome', op: 'in', value: outcomes }] : [])
                ]
            })
        )
    );
    return (await Promise.all(reads)).flat() as Run[];
}

/**
 * The id and start of every stored run of these projects (#233): a link to a run made while it
 * was going names only its workflow run, and this finds its job (`job_of`). Cached whatever id
 * is asked, so a made-up one costs no read of its own.
 */
export async function run_ids(projects: string[]): Promise<Pick<Run, 'run_id' | 'started_at'>[]> {
    'use cache';
    cacheLife('minutes');
    if (!projects.length) return [];
    return (await db().query_all(TABLE.runs, {
        filters: [{ column: 'project', op: 'in', value: projects }],
        fields: ['run_id', 'started_at']
    })) as Pick<Run, 'run_id' | 'started_at'>[];
}

/** A run of one of these projects, by its id; null when there's none (#233). */
export async function run_by_id(projects: string[], run_id: string): Promise<Run | null> {
    'use cache';
    cacheLife('minutes');
    if (!projects.length) return null;
    const runs = (await db().query_all(TABLE.runs, {
        filters: [
            { column: 'run_id', op: 'eq', value: run_id },
            { column: 'project', op: 'in', value: projects }
        ]
    })) as Run[];
    return runs[0] ?? null;
}

/** A run of the project and its spans; null when the run isn't the project's. */
export async function run_with_spans(
    project: string,
    run_id: string
): Promise<{ run: Run | null; spans: Span[] }> {
    'use cache';
    cacheLife('minutes');
    const client = db();
    const runs = (await client.query_all(TABLE.runs, {
        filters: [{ column: 'run_id', op: 'eq', value: run_id }, in_project(project)]
    })) as Run[];
    if (!runs[0]) return { run: null, spans: [] };
    const spans = await client.query_all(TABLE.spans, {
        filters: [{ column: 'run_id', op: 'eq', value: run_id }]
    });
    return { run: runs[0], spans: spans as Span[] };
}
