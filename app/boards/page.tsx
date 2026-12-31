import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { Term } from '@/components/term';
import { Labels, PrLink, StageBadge, stages, type Badge, type Stage, type StageOf } from '@/components/work-stage';
import {
    chosen_boards,
    DONE_DAYS,
    finished_at,
    label_badges,
    owner_pr_state,
    owner_row,
    pr_of,
    relative_time,
    ticket_count,
    work_groups,
    work_view
} from '@/lib/boards.mjs';
import { AgentToggle } from '@/components/agent-toggle';
import { KeepBoards, type RefreshFailure } from '@/components/keep-boards';
import { LiveRefresh } from '@/components/live-refresh';
import { WorkControls } from '@/components/work-controls';
import { WorkGroup } from '@/components/work-group';
import { default_open } from '@/lib/work-groups.mjs';
import { boards_error_kind } from '@/lib/boards-fetch.mjs';
import {
    agent_queues,
    board_items,
    type BoardItem,
    type BoardsRead,
    type BranchRun,
    type LivePipeline,
    type LiveRun
} from '@/lib/data';
import { parse_db_date } from '@/lib/dates.mjs';
import { AGENT_LABEL, has_agent_label, offers_toggle } from '@/lib/label-toggle.mjs';
import { session } from '@/lib/session';
import { give_href } from '@/lib/stuck.mjs';
import { elapsed, STAGE_BY_AGENT, STAGES } from '@/lib/pipeline-stage.mjs';
import { ticket_path } from '@/lib/ticket.mjs';
import { matches_search, search_note, search_text, work_href } from '@/lib/ticket-search.mjs';

export const metadata: Metadata = { title: 'Work · agent-console' };

type Props = PageProps<'/boards'>;
interface Group {
    key: 'needs_you' | 'in_progress' | 'todo' | 'backlog' | 'done';
    title: string;
    count: number;
    rows: BoardItem[];
    hidden: number;
    page?: { page: number; pages: number; start: number; end: number };
}

function one(v: string | string[] | undefined): string {
    return (Array.isArray(v) ? v[0] : v) || '';
}

/**
 * Every board of the owner in one table (#30, #36): changes are made on GitHub, except the
 * owner's `agent` toggle on open issues (#39).
 */
export default function WorkPage({ searchParams }: Props) {
    return (
        <>
            <h1>Work</h1>
            <p className="page-note">
                Every <Term id="board">board</Term>’s issues and PRs by status, with each one’s{' '}
                <Term id="pipeline_stage">pipeline stage</Term>. Updated from GitHub every minute.
            </p>
            <Suspense
                fallback={
                    <>
                        <NewProject alone />
                        <p className="empty">Loading boards…</p>
                    </>
                }
            >
                <Work searchParams={searchParams} />
            </Suspense>
        </>
    );
}

/**
 * "New project" (#334), for the signed-in owner only; its page checks the session itself. It ends
 * the filter row (#370). `alone`, it's a row of its own, for when there are no filters to end (the
 * boards loading, unread or empty), so it never depends on reading them.
 */
function NewProject({ alone = false }: { alone?: boolean }) {
    return (
        <Suspense fallback={null}>
            <NewProjectLink alone={alone} />
        </Suspense>
    );
}

async function NewProjectLink({ alone }: { alone: boolean }) {
    await connection();
    if (!(await session())) return null;
    const link = (
        <Link href="/projects/new" className="button-link work-new" prefetch={false}>
            New project
        </Link>
    );
    return alone ? <div className="controls work-filters">{link}</div> : link;
}

/** What /auth/callback sends back when it gave no session (#38). */
const SIGN_IN_NOTICES: Record<string, string> = {
    denied: 'Only the owner can sign in; you can still read everything here.',
    failed: 'Signing in didn’t work. Try again.'
};

async function Work({ searchParams }: Pick<Props, 'searchParams'>) {
    await connection();
    const query = await searchParams;
    const signin = one(query.signin);
    const notice = Object.hasOwn(SIGN_IN_NOTICES, signin) ? SIGN_IN_NOTICES[signin] : null;
    return (
        <>
            {notice && (
                <p className="card notice" role="status">
                    {notice}
                </p>
            )}
            <Boards query={query} />
        </>
    );
}

/**
 * Why the boards couldn't be read just now (#52), as a card, naming the service that failed
 * (#154): the copy in InvokeDB, or GitHub when there was no copy and refreshing it failed.
 */
const BOARDS_ERRORS: Record<string, string> = {
    invokedb: 'Couldn’t read the boards’ copy from InvokeDB just now. Try again in a minute.',
    rate_limit:
        'GitHub is rate-limiting the boards read just now. Reload the page in a few minutes.',
    access: 'GitHub refused to show the boards: GITHUB_READ_TOKEN needs to be a classic token with repo and read:project.',
    error: 'Couldn’t read the boards from GitHub just now. Try again in a minute.'
};

/**
 * The boards, or, when the read failed (#154), a failure the browser shows as a note over the
 * boards already on screen (`KeepBoards`), and as the error card only with nothing to show.
 */
async function Boards({ query }: { query: Awaited<Props['searchParams']> }) {
    let read: BoardsRead;
    try {
        read = await board_items();
    } catch (e) {
        const failure = failure_of(e);
        const kind = failure.kind;
        return (
            <KeepBoards
                failure={failure}
                card={
                    <>
                        <NewProject alone />
                        <div className="card empty error-box" role="alert">
                            {BOARDS_ERRORS[kind]}
                        </div>
                    </>
                }
            />
        );
    }
    return <KeepBoards failure={null}>{await boards_view(read, query)}</KeepBoards>;
}

/** A failed read of the boards, stamped with when it failed (#154). */
function failure_of(error: unknown): RefreshFailure {
    return { failed_at: Date.now(), kind: boards_error_kind(error) };
}

async function boards_view(read: BoardsRead, query: Awaited<Props['searchParams']>) {
    if (!read.ok) {
        return (
            <>
                <NewProject alone />
                <div className="card empty">
                    {read.reason === 'syncing'
                        ? 'The boards are being read from GitHub for the first time. Reload in a few seconds.'
                        : 'Work shows a copy of the boards kept in InvokeDB, and nothing can fill it here: GITHUB_READ_TOKEN (a classic token with repo and read:project) and INVOKEDB_BOARDS_KEY (read-write on board_items and board_sync) need to be in Vercel’s env vars.'}
                </div>
            </>
        );
    }
    const rows = read.rows;
    // The live runs and open PRs come from the same copy (#81): no GitHub call on a load
    const live = read.live;
    // Needs you (#65): a PR waiting on the owner shows where it stands instead of its stage,
    // ready to merge first (by its live CI and mergeable state, #175)
    const owner_of = owner_states(live);
    const all = work_view(rows, { owner_state: owner_of });
    const now = all.now;
    // (#269) The boards the URL chooses; none, or every one, shows them all
    const { ticked, filter } = chosen_boards(
        query.board,
        all.all_boards.map(b => b.board)
    );
    const view = filter.length
        ? work_view(rows, { now, boards: filter, owner_state: owner_of })
        : all;
    // (#234) A search keeps only the matching tickets, from every group and all of Done
    const q = search_text(one(query.q));
    const match = q ? (item: BoardItem) => matches_search(item, q) : null;
    const groups = work_groups(view, { done_page: one(query.done), match }) as Group[];
    const found = q ? ticket_count(groups) : 0;
    // (#39) The signed-in owner can toggle `agent` on open issues; nobody else sees a toggle
    const can_write = (await session()) !== null;
    const queues = await agent_queues();
    const stage_of = stages(rows, live, queues);
    const needs_stage_of: StageOf = item => owner_of(item) ?? stage_of(item);

    if (!all.all_boards.length) {
        return (
            <>
                <LiveRefresh fetched_at={read.fetched_at} />
                <NewProject alone />
                <div className="card empty">No boards with items yet.</div>
            </>
        );
    }

    return (
        <>
            <LiveRefresh fetched_at={read.fetched_at} />
            <WorkControls
                boards={all.all_boards}
                ticked={ticked}
                q={q}
                note={q ? search_note(found, q, filter.length) : ''}
            >
                <NewProject />
            </WorkControls>
            {live.failed.length > 0 && (
                <p className="live-note muted">
                    Couldn’t read {live.failed.join(', ')} from GitHub just now: its stages come
                    from the labels.
                </p>
            )}
            <RunningNow runs={live.runs} branch_runs={live.branch_runs} rows={rows} now={now} />

            {groups.map(g => (
                <WorkGroup
                    key={g.key}
                    group={g.key}
                    // Done is closed by default (#144) but open on its later pages, so a pager
                    // link lands on it open
                    default_open={
                        g.key === 'done' &&
                        // A search has no pages: the URL's own says which page it cleared back to
                        (q ? Number(one(query.done)) : (g.page?.page ?? 1)) > 1
                            ? true
                            : default_open(g.key)
                    }
                    search={q}
                    hidden={q !== '' && g.count === 0}
                    summary={
                        <h2>
                            {g.title}{' '}
                            <span className="muted num">{g.count}</span>
                        </h2>
                    }
                >
                    {g.rows.length ? (
                        <WorkTable
                            rows={g.rows}
                            done={g.key === 'done'}
                            now={now}
                            stage_of={g.key === 'needs_you' ? needs_stage_of : stage_of}
                            can_toggle={item => can_write && offers_toggle(item, queues)}
                            reason_of={g.key === 'needs_you' ? reason_of(live) : undefined}
                        />
                    ) : (
                        <p className="muted">
                            {g.key === 'needs_you' ? 'Nothing waiting on you.' : 'None'}
                        </p>
                    )}
                    {g.key === 'done' && g.page && g.page.pages > 1 && (
                        <Pager page={g.page} count={g.count} boards={ticked} />
                    )}
                </WorkGroup>
            ))}
        </>
    );
}

/**
 * Where each PR waiting on the owner stands (#65): Ready to merge, In review, Changes requested,
 * Checks failing or Conflicts (#175), from its live labels, CI and mergeable state (else its
 * row's labels); null for other rows. An issue's row that stands for its PR too (#315) says the
 * PR's.
 */
function owner_states(live: LivePipeline): StageOf {
    return row => {
        const item = owner_row(row) as BoardItem;
        const fresh = item.repo && item.number ? live.prs[item.repo]?.[item.number] : undefined;
        const state = owner_pr_state(item, {
            labels: fresh?.labels ?? null,
            ci: fresh?.ci ?? null,
            mergeable: fresh?.mergeable ?? null
        });
        return state ? { ...state, detail: null, run: null } : null;
    };
}

/**
 * The first line of why a stuck row in Needs you is (#414), from the copy: its PR's, else its own.
 */
function reason_of(live: LivePipeline) {
    return (item: BoardItem) => {
        const pr = owner_row(item) as BoardItem;
        return live.reasons?.[`${pr.repo}#${pr.number}`] ?? live.reasons?.[`${item.repo}#${item.number}`] ?? null;
    };
}

/**
 * Every agent run in progress or queued, across the repos (#50), then the CI and deploy runs on
 * each repo's default branch (#216); hidden when none is.
 */
function RunningNow({
    runs,
    branch_runs,
    rows,
    now
}: {
    runs: LiveRun[];
    branch_runs: BranchRun[];
    rows: BoardItem[];
    now: number;
}) {
    if (!runs.length && !branch_runs.length) return null;
    const title = (repo: string, n: number | null) =>
        n ? rows.find(r => r.repo === repo && r.number === n)?.title : undefined;
    return (
        <section className="card running-now" aria-label="Running now">
            <h2>
                Running now <span className="muted num">{runs.length + branch_runs.length}</span>
            </h2>
            <ul>
                {runs.map(r => {
                    const stage = STAGES[STAGE_BY_AGENT[r.agent as keyof typeof STAGE_BY_AGENT] as keyof typeof STAGES];
                    const n = r.pr ?? r.issue;
                    const url = r.pr
                        ? `https://github.com/${r.repo}/pull/${r.pr}`
                        : `https://github.com/${r.repo}/issues/${r.issue}`;
                    const what = title(r.repo, r.pr) || title(r.repo, r.issue);
                    const since = r.status === 'queued' ? 'queued' : elapsed(r.started_at, now);
                    return (
                        <li key={r.id}>
                            <a href={r.url} className="label tone-running" title="The run on GitHub">
                                {stage?.label ?? r.agent}
                                {since && ` · ${since}`}
                            </a>
                            <span className="muted">{r.repo.split('/')[1]}</span>
                            {n ? (
                                <a href={url} className="num">
                                    #{n}
                                </a>
                            ) : (
                                // A security fix or dependency update names none by design (#252)
                                stage && <span className="muted">({r.agent}, no issue named)</span>
                            )}
                            {what && <span>{what}</span>}
                        </li>
                    );
                })}
                {branch_runs.map(r => {
                    const since = r.status === 'queued' ? 'queued' : elapsed(r.started_at, now);
                    const tip = r.started_at ? `The run on GitHub, started ${r.started_at}` : 'The run on GitHub';
                    return (
                        <li key={`branch-${r.id}`}>
                            <a href={r.url} className="label tone-running" title={tip}>
                                {r.workflow}
                                {since && ` · ${since}`}
                            </a>
                            <span className="muted">{r.repo.split('/')[1]}</span>
                            <code>{r.branch}</code>
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}

/** One group's rows: Title, Project, Pipeline, Labels, PR and Updated (Closed, for Done). */
function WorkTable({
    rows,
    done,
    now,
    stage_of,
    can_toggle,
    reason_of
}: {
    rows: BoardItem[];
    done: boolean;
    now: number;
    stage_of: StageOf;
    can_toggle: (item: BoardItem) => boolean;
    reason_of?: (item: BoardItem) => string | null;
}) {
    return (
        // The columns are fitted to this box's width (#385, #389, app/globals.css)
        <div className="work-box">
            <table className="work-table">
                <thead>
                    <tr>
                        <th className="c-title">Title</th>
                        <th className="c-project">Project</th>
                        <th className="c-stage wide">
                            <Term id="pipeline_stage">Pipeline</Term>
                        </th>
                        <th className="c-labels wide">Labels</th>
                        <th className="c-pr wide">PR</th>
                        <th className="c-updated wide">{done ? 'Closed' : 'Updated'}</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map(item => (
                        <Row
                            key={item.item_id}
                            item={item}
                            done={done}
                            now={now}
                            stage={stage_of(item)}
                            can_toggle={can_toggle(item)}
                            reason={reason_of?.(item) ?? null}
                        />
                    ))}
                </tbody>
            </table>
        </div>
    );
}

function Row({
    item,
    done,
    now,
    stage,
    can_toggle,
    reason
}: {
    item: BoardItem;
    done: boolean;
    now: number;
    stage: Stage | null;
    can_toggle: boolean;
    reason: string | null;
}) {
    const ref = item.repo && item.number ? `${item.repo.split('/')[1]}#${item.number}` : 'draft';
    const page = ticket_path(item);
    // (#39) With the toggle, the `agent` label is the toggle itself
    const toggle =
        can_toggle && item.repo ? (
            <AgentToggle
                repo={item.repo}
                number={Number(item.number)}
                has={has_agent_label(item)}
                panel={give_href(item)}
            />
        ) : null;
    const all_badges = label_badges(item) as Badge[];
    const badges = toggle ? all_badges.filter(b => b.name !== AGENT_LABEL) : all_badges;
    // (#315) The PR an issue's row stands for is open, whatever the issue's row last read
    const pr = pr_of(owner_row(item));
    const when = done ? finished_at(item) : parse_db_date(item.updated_at);
    const iso = Number.isFinite(when) ? new Date(when).toISOString() : undefined;
    const labels = badges.length || toggle ? <Labels badges={badges} toggle={toggle} /> : null;
    const pr_link = pr ? <PrLink pr={pr} /> : null;
    const badge = stage ? <StageBadge stage={stage} now={now} /> : null;
    return (
        <tr>
            <td className="c-title">
                <div className="work-title">
                    {/* #222: the title opens the ticket's page; its ref still links GitHub */}
                    {page ? (
                        <Link href={page}>{item.title}</Link>
                    ) : item.url ? (
                        <a href={item.url}>{item.title}</a>
                    ) : (
                        item.title
                    )}{' '}
                    {item.url ? (
                        <a href={item.url} className="work-ref num" title="Open on GitHub">
                            {ref}
                        </a>
                    ) : (
                        <span className="work-ref num">{ref}</span>
                    )}
                </div>
                {reason && <div className="work-reason muted">{reason}</div>}
                {(labels || pr_link || badge) && (
                    <div className="work-sub">
                        {badge}
                        {labels}
                        {pr_link}
                    </div>
                )}
            </td>
            <td className="c-project">
                {item.board_title || <span className="muted">{item.repo}</span>}
            </td>
            <td className="c-stage wide">{badge}</td>
            <td className="c-labels wide">{labels}</td>
            <td className="c-pr wide">{pr_link}</td>
            <td className="c-updated wide muted">
                <time dateTime={iso}>{relative_time(when, now)}</time>
                {done && item.older && (
                    <span
                        className="flag"
                        title={`Its board has nothing done in the last ${DONE_DAYS} days, so it shows its last done items`}
                    >
                        older
                    </span>
                )}
            </td>
        </tr>
    );
}

/** Done's pages (#75): Newer and Older around "11–20 of 47"; each link keeps Done in view. */
function Pager({
    page,
    count,
    boards
}: {
    page: NonNullable<Group['page']>;
    count: number;
    boards: number[];
}) {
    const link = (n: number, label: string, rel: 'prev' | 'next') => (
        <Link href={`${work_href(boards, n)}#done`} rel={rel} scroll={false} className="pager-link">
            {label}
        </Link>
    );
    const off = (label: string) => (
        <span className="pager-link" aria-disabled="true">
            {label}
        </span>
    );
    return (
        <nav className="pager" aria-label="Done pages">
            {page.page > 1 ? link(page.page - 1, '‹ Newer', 'prev') : off('‹ Newer')}
            <span className="pager-where muted num">
                {page.start + 1}–{page.end} of {count}
            </span>
            {page.page < page.pages ? link(page.page + 1, 'Older ›', 'next') : off('Older ›')}
        </nav>
    );
}

