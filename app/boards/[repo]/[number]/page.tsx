import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { Judgments, type Judgment } from '@/components/judgments';
import { Markdown } from '@/components/markdown';
import { Outcome } from '@/components/outcome';
import { PrChanges } from '@/components/pr-changes';
import { RequestChanges } from '@/components/request-changes';
import { Term } from '@/components/term';
import { TicketChats } from '@/components/ticket-chats';
import { Labels, PrLink, StageBadge, stages, type Badge } from '@/components/work-stage';
import { label_badges, pr_of } from '@/lib/boards.mjs';
import { changes_prs } from '@/lib/changes.mjs';
import {
    all_runs,
    board_copy,
    eval_results,
    projects,
    work_items,
    type BoardItem,
    type EvalResult,
    type LiveRun,
    type Project,
    type Run,
    type WorkItem
} from '@/lib/data';
import { parse_details } from '@/lib/eval-stats.mjs';
import { agent_color, duration, money, project_path, repo_url, when } from '@/lib/format';
import { chat_about_href } from '@/lib/chat-tabs.mjs';
import { pr_changes_read, ticket_body_read, type ChangesRead, type TicketBody } from '@/lib/github-live';
import { bridge_url } from '@/lib/plan-stream.mjs';
import {
    read_request_state,
    request_pr,
    ROUNDS_MAX,
    TEXT_MAX,
    type RequestState
} from '@/lib/request-changes.mjs';
import { session, type Session } from '@/lib/session';
import { elapsed, runs_for } from '@/lib/pipeline-stage.mjs';
import {
    find_ticket,
    project_of_repo,
    run_totals,
    ticket_judgments,
    ticket_prs,
    ticket_runs
} from '@/lib/ticket.mjs';

export const metadata: Metadata = { title: 'Ticket · Work · agent-console' };

type Props = PageProps<'/boards/[repo]/[number]'>;

/**
 * One issue's or PR's whole story (#222): what was asked, what the agent changed (#232), the
 * agent runs, what they cost and how its PR was judged. Public like Work and read-only, but for
 * the signed-in owner's "Request changes" (#227); only a public repo's body and PR show.
 */
export default function TicketPage({ params }: Props) {
    return (
        <>
            <nav aria-label="Breadcrumb" className="breadcrumb">
                <ol>
                    <li>
                        <Link href="/boards">Work</Link>
                    </li>
                    <li>
                        <span className="crumb-sep" aria-hidden="true">
                            &gt;
                        </span>
                        {/* The last thing on the line, so nothing moves when it arrives */}
                        <Suspense fallback={null}>
                            <CrumbNumber params={params} />
                        </Suspense>
                    </li>
                </ol>
            </nav>
            <Suspense fallback={<p className="empty">Loading the ticket…</p>}>
                <Ticket params={params} />
            </Suspense>
        </>
    );
}

/** The breadcrumb's last part: the page you're on, so not a link. */
async function CrumbNumber({ params }: Pick<Props, 'params'>) {
    const { number } = await params;
    return (
        <span className="num" aria-current="page">
            #{number}
        </span>
    );
}

async function Ticket({ params }: Pick<Props, 'params'>) {
    await connection();
    const { repo: repo_name, number } = await params;
    // Only what's in the stored copy has a page: anything else is a 404 without a GitHub call
    // A failed read (InvokeDB restarting, #154) is a card, never mistaken for an unknown ticket
    let copy: Awaited<ReturnType<typeof board_copy>>;
    try {
        copy = await board_copy();
    } catch {
        return (
            <div className="card empty error-box" role="alert">
                Couldn’t read the boards’ copy from InvokeDB just now. Try again in a minute.
            </div>
        );
    }
    const item = find_ticket(copy.rows, repo_name, number) as BoardItem | null;
    if (!item || !item.repo || !item.number) notFound();
    const repo = item.repo;
    const now = copy.now;
    const stage = stages(copy.rows, copy.live)(item);
    const badges = label_badges(item) as Badge[];
    const pr = pr_of(item);
    const github = item.url || `${repo_url(repo)}/${item.kind === 'pr' ? 'pull' : 'issues'}/${item.number}`;
    const live = runs_for(item, copy.live.runs) as LiveRun[];
    // "Chat about this" (#226) and the ticket's chats (#229): for the signed-in owner, when there's
    // a bridge to chat with; nobody else is given its address
    const address = bridge_url(process.env.NEXT_PUBLIC_BRIDGE_URL);
    const who = await session();
    const bridge = address && who ? address : null;
    // "Request changes" (#227): for the signed-in owner, on a ticket with an open PR
    const requested = who ? request_pr(item, copy.live) : null;

    let project: Project | null = null;
    try {
        project = project_of_repo(await projects(), repo) as Project | null;
    } catch {
        // InvokeDB's projects unreadable: the ticket alone
    }

    return (
        <>
            <header className="ticket-head">
                <h1>
                    {item.title} <span className="work-ref num">#{item.number}</span>
                </h1>
                <div className="work-sub">
                    <span className="muted">
                        {item.kind === 'pr' ? 'Pull request' : 'Issue'} in {repo}
                    </span>
                    {stage && <StageBadge stage={stage} now={now} />}
                    {badges.length > 0 && <Labels badges={badges} />}
                    {pr && item.kind !== 'pr' && (
                        <span>
                            PR <PrLink pr={pr} />
                        </span>
                    )}
                    <a href={github}>Open on GitHub</a>
                    {bridge && (
                        <Link href={chat_about_href(repo, Number(item.number))} className="ticket-chat">
                            Chat about this
                        </Link>
                    )}
                </div>
            </header>

            {who && requested && (
                <Suspense fallback={null}>
                    <Request who={who} item={item} pr={requested} />
                </Suspense>
            )}

            <section className="card ticket-section" aria-label="Ticket">
                <h2>Ticket</h2>
                <Suspense fallback={<p className="muted">Loading from GitHub…</p>}>
                    <Body repo={repo} number={Number(item.number)} github={github} />
                </Suspense>
            </section>

            <section className="card ticket-section" aria-label="Changes">
                <h2>Changes</h2>
                <Suspense fallback={<p className="muted">Loading from GitHub…</p>}>
                    <ChangesSection project={project} item={item} />
                </Suspense>
            </section>

            {project && (
                <Suspense fallback={<p className="empty">Loading runs and judgments…</p>}>
                    <Story project={project} item={item} live={live} now={now} />
                </Suspense>
            )}

            {bridge && <TicketChats bridge={bridge} ticket={`${repo}#${Number(item.number)}`} />}
        </>
    );
}

/**
 * "Request changes" (#227), for the owner only: shown when GitHub says the linked PR is an open
 * agent PR, offered or with why not. Read fresh with the owner's token, by the rules the send
 * goes through again.
 */
async function Request({ who, item, pr }: { who: Session; item: BoardItem; pr: number }) {
    const repo = item.repo as string;
    let state: RequestState;
    try {
        const issue = item.kind === 'issue' ? Number(item.number) : null;
        state = await read_request_state({ token: who.token, repo, pr, issue });
    } catch (e) {
        return (
            <p className="muted">
                Couldn’t check PR #{pr} on GitHub, so changes can’t be requested just now:{' '}
                {e instanceof Error ? e.message : 'no answer'}.
            </p>
        );
    }
    if (!state.show) return null;
    return (
        <section className="card ticket-section" aria-label="Request changes">
            <RequestChanges
                // Another PR of the ticket starts clean
                key={pr}
                repo={repo}
                ticket={Number(item.number)}
                pr={pr}
                offer={state.offer}
                reason={state.reason}
                used={state.used}
                rounds={ROUNDS_MAX}
                max={TEXT_MAX}
            />
        </section>
    );
}

/** The ticket's body from GitHub, only from a public repo; a note and the link otherwise. */
async function Body({ repo, number, github }: { repo: string; number: number; github: string }) {
    let body: TicketBody;
    try {
        body = await ticket_body_read(repo, number);
    } catch {
        body = { ok: false, reason: 'error' };
    }
    if (!body.ok) {
        return (
            <p className="muted">
                {body.reason === 'private'
                    ? 'This repo isn’t public, so its text isn’t shown here.'
                    : 'Couldn’t read it from GitHub just now.'}{' '}
                <a href={github}>Read it on GitHub</a>.
            </p>
        );
    }
    if (!body.body.trim()) return <p className="muted">No description.</p>;
    return (
        <Markdown text={body.body} />
    );
}

/**
 * What the agent changed (#232): the linked PR's description, size and files from GitHub, only
 * from a public repo, and links to the ticket's other PRs (from the project's work items). A
 * PR's own page leaves the description to the Ticket section.
 */
async function ChangesSection({ project, item }: { project: Project | null; item: BoardItem }) {
    const repo = item.repo as string;
    let items: WorkItem[] = [];
    if (project && item.kind !== 'pr') {
        try {
            items = await work_items(project.project);
        } catch {
            // InvokeDB unreadable: the board's linked PR alone
        }
    }
    const { pr, others } = changes_prs(item, items) as { pr: number | null; others: number[] };
    if (!pr) return <p className="muted">No PR yet, so no changes to show.</p>;
    const url = `${repo_url(repo)}/pull/${pr}`;
    let changes: ChangesRead;
    try {
        changes = await pr_changes_read(repo, pr);
    } catch {
        changes = { ok: false, reason: 'error' };
    }
    return (
        <>
            {changes.ok ? (
                <PrChanges changes={changes} number={pr} summary={item.kind !== 'pr'} />
            ) : (
                <p className="muted">
                    {changes.reason === 'private'
                        ? 'This repo isn’t public, so its changes aren’t shown here.'
                        : 'Couldn’t read the changes from GitHub just now.'}{' '}
                    <a href={url}>See PR #{pr} on GitHub</a>.
                </p>
            )}
            {others.length > 0 && (
                <p className="changes-others">
                    Other PRs for this ticket:{' '}
                    {others.map(n => (
                        <a key={n} href={`${repo_url(repo)}/pull/${n}`} className="num">
                            #{n}
                        </a>
                    ))}
                </p>
            )}
        </>
    );
}

/** The Runs and Judges sections, from the project's rows. */
async function Story({
    project,
    item,
    live,
    now
}: {
    project: Project;
    item: BoardItem;
    live: LiveRun[];
    now: number;
}) {
    let read: { runs: Run[]; items: WorkItem[]; results: EvalResult[] };
    try {
        const [runs, items, results] = await Promise.all([
            all_runs(project.project),
            work_items(project.project),
            eval_results(project.project)
        ]);
        read = { runs, items, results };
    } catch {
        return (
            <div className="card empty error-box" role="alert">
                Couldn’t read the runs and judgments from InvokeDB just now. Try again in a minute.
            </div>
        );
    }
    const prs = ticket_prs(item, read.items) as number[];
    const runs = ticket_runs(item, read.runs, prs) as Run[];
    const totals = run_totals(runs);
    const judgments = (ticket_judgments(read.results, prs) as Array<Omit<Judgment, 'details'> & { details: string | null }>).map(
        j => ({ ...j, details: parse_details(j.details) }) as Judgment
    );
    const repo = repo_url(project.repo);
    const trace = (id: string) => project_path(project.project, `/runs/${encodeURIComponent(id)}`);

    return (
        <>
            <section className="card ticket-section" aria-label="Runs">
                <h2>Runs</h2>
                {runs.length > 0 && (
                    <p className="sub-inline">
                        {totals.count} {totals.count === 1 ? 'run' : 'runs'}, {money(totals.cost_usd)}{' '}
                        <Term id="cost">cost</Term> in all. Times are UTC.
                    </p>
                )}
                {live.length > 0 && (
                    <ul className="ticket-live">
                        {live.map(r => (
                            <li key={r.id}>
                                <a href={r.url} className="label tone-running" title="The run on GitHub">
                                    {r.agent} · {r.status === 'queued' ? 'queued' : (elapsed(r.started_at, now) ?? 'running')}
                                </a>
                            </li>
                        ))}
                    </ul>
                )}
                {runs.length === 0 ? (
                    <p className="muted">{live.length ? 'No finished agent run yet.' : 'No agent runs yet.'}</p>
                ) : (
                    <div className="table-wrap">
                        <table>
                            <thead>
                                <tr>
                                    <th>Started</th>
                                    <th>
                                        <Term id="agent" />
                                    </th>
                                    <th>
                                        <Term id="outcome" />
                                    </th>
                                    <th>Model</th>
                                    <th className="r">Duration</th>
                                    <th className="r">
                                        <Term id="turns" />
                                    </th>
                                    <th className="r">
                                        <Term id="cost" />
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {runs.map(r => (
                                    <tr key={r.run_id}>
                                        <td className="num">
                                            <Link href={trace(r.run_id)}>{when(r.started_at)}</Link>
                                        </td>
                                        <td>
                                            <span
                                                className="swatch"
                                                style={{ background: agent_color(r.agent, project.agent_workflows) }}
                                            />
                                            {r.agent}
                                            {r.pr && item.kind !== 'pr' ? (
                                                <span className="muted num"> · PR #{r.pr}</span>
                                            ) : null}
                                        </td>
                                        <td>
                                            <Outcome value={r.outcome} />
                                        </td>
                                        <td className="muted">{r.model || '–'}</td>
                                        <td className="r num">{duration(r.duration_ms)}</td>
                                        <td className="r num">{r.num_turns ?? '–'}</td>
                                        <td className="r num">{money(r.cost_usd)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </section>

            <section className="card ticket-section" aria-label="Judges">
                <h2>
                    <Term id="judge">Judges</Term>
                </h2>
                {judgments.length ? (
                    <Judgments list={judgments} repo={repo} />
                ) : (
                    <p className="muted">
                        {prs.length
                            ? 'Not judged yet: the judges score a PR once it’s merged or closed.'
                            : 'No PR yet, so nothing to judge.'}
                    </p>
                )}
            </section>
        </>
    );
}
