import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { ChatAboutLink } from '@/components/chat-about-link';
import { Judgments, type Judgment } from '@/components/judgments';
import { StuckActions } from '@/components/stuck-actions';
import { StuckWhy, type RunLink } from '@/components/stuck-why';
import { LocalTime } from '@/components/local-time';
import { Markdown } from '@/components/markdown';
import { Outcome } from '@/components/outcome';
import { PrChanges } from '@/components/pr-changes';
import { Term } from '@/components/term';
import { FullTicketChats } from '@/components/full-chat';
import { changes_prs } from '@/lib/changes.mjs';
import { chat_about_href } from '@/lib/chat-links.mjs';
import {
    all_runs,
    eval_results,
    run_ids,
    work_items,
    type BoardItem,
    type EvalResult,
    type LivePipeline,
    type LiveRun,
    type Project,
    type Run,
    type WorkItem
} from '@/lib/data';
import { parse_details } from '@/lib/eval-stats.mjs';
import { agent_color, duration, money, project_path, repo_url } from '@/lib/format';
import { pr_changes_read, ticket_body_read, type ChangesRead, type TicketBody } from '@/lib/github-live';
import { elapsed, runs_for } from '@/lib/pipeline-stage.mjs';
import { job_of } from '@/lib/runs-feed.mjs';
import { TEXT_MAX } from '@/lib/request-changes.mjs';
import { offers_take_back, PANEL_ID, stuck_state } from '@/lib/stuck.mjs';
import { run_totals, ticket_judgments, ticket_prs, ticket_runs, ticket_section } from '@/lib/ticket.mjs';
import { read_sections, read_stuck_ticket, read_ticket, viewer } from './read';

export const metadata: Metadata = { title: 'Ticket · Work · agent-console' };

type Props = PageProps<'/boards/[repo]/[number]'>;

const loading = <p className="empty">Loading…</p>;

/**
 * The open section of a ticket's page (#283): one issue's or PR's whole story (#222), a section
 * at a time: what was asked, what the agent changed (#232), the agent runs, how its PR was
 * judged and, for the owner, the chats about it. Only the open one's data is read. The header
 * and the section list are the layout's. Public like Work; only a public repo's body and PR show.
 */
export default function TicketPage({ params, searchParams }: Props) {
    return (
        <Suspense fallback={loading}>
            <Open params={params} searchParams={searchParams} />
        </Suspense>
    );
}

/** A loading line of its own for each section, so the last one's content doesn't stay up. */
async function Open({ params, searchParams }: Props) {
    const { tab } = await searchParams;
    return (
        <Suspense key={String(tab ?? '')} fallback={loading}>
            <Section params={params} tab={tab} />
        </Suspense>
    );
}

async function Section({ params, tab }: { params: Props['params']; tab: string | string[] | undefined }) {
    await connection();
    const { repo: repo_name, number } = await params;
    const read = await read_ticket(repo_name, number);
    if (!read) {
        return (
            <div className="card empty error-box" role="alert">
                Couldn’t read the boards’ copy from InvokeDB just now. Try again in a minute.
            </div>
        );
    }
    const { copy, item } = read;
    if (!item || !item.repo || !item.number) notFound();
    const repo = item.repo;
    const { full } = await viewer();

    const { project, sections } = await read_sections(repo, !!full);
    const open = ticket_section(tab, sections);

    if (open === 'changes') {
        return (
            <section className="card ticket-section" aria-label="Changes">
                <h2 className="section-title">Changes</h2>
                <Suspense fallback={<p className="muted">Loading from GitHub…</p>}>
                    <ChangesSection project={project} item={item} />
                </Suspense>
            </section>
        );
    }
    if (open === 'runs' || open === 'judges') {
        if (!project) return <Unread />;
        return (
            <Suspense fallback={<p className="empty">Loading runs and judgments…</p>}>
                {open === 'runs' ? (
                    <Runs
                        project={project}
                        item={item}
                        live={runs_for(item, copy.live.runs) as LiveRun[]}
                        now={copy.now}
                    />
                ) : (
                    <Judges project={project} item={item} />
                )}
            </Suspense>
        );
    }
    if (open === 'chats' && full) return <FullTicketChats url={full} ticket={`${repo}#${Number(item.number)}`} />;
    const github = item.url || `${repo_url(repo)}/${item.kind === 'pr' ? 'pull' : 'issues'}/${item.number}`;
    return (
        <>
            {/* #414: at the top, why it's stuck and what to do about it */}
            <Suspense fallback={null}>
                <Stuck project={project} item={item} copy={copy} github={github} />
            </Suspense>
            <section className="card ticket-section" aria-label="Ticket">
                <h2 className="section-title">Ticket</h2>
                <Suspense fallback={<p className="muted">Loading from GitHub…</p>}>
                    <Body repo={repo} number={Number(item.number)} github={github} />
                </Suspense>
            </section>
        </>
    );
}

/**
 * The panel on a ticket that's stuck or waits on the owner (#414): why, for anyone, and for the
 * signed-in owner what to do, giving an issue of theirs to an agent among it (#420). For the
 * owner also "I'll do it myself" on an issue the agents have (#420). Nothing for any other
 * ticket. The owner's panel is always there, so an action's answer stays up after the ticket is
 * no longer stuck.
 */
async function Stuck({
    project,
    item,
    copy,
    github
}: {
    project: Project | null;
    item: BoardItem;
    copy: { rows: BoardItem[]; live: LivePipeline; now: number };
    github: string;
}) {
    const { who, full } = await viewer();
    const stuck = await read_stuck_ticket(item, copy);
    const repo = item.repo as string;
    const ticket = Number(item.number);
    const read = stuck?.read ?? null;
    const open = read?.public ? read : null;
    // Nothing to say: not stuck in the copy, or GitHub says it no longer is
    const shown = !!stuck && !(open && !open.target);
    const run = open?.run ? await run_link(project, open.run) : null;
    const why = shown ? (
        <StuckWhy read={read} repo={repo} ticket={ticket} github={github} run={run} now={copy.now} />
    ) : null;
    if (!who) {
        return (
            why && (
                <section id={PANEL_ID} className="card ticket-section stuck" aria-label="Why it’s waiting">
                    {why}
                </section>
            )
        );
    }
    const target = open?.target ?? null;
    // #420: "I'll do it myself" with no panel of its own, by GitHub where it was read, else by
    // the stored copy
    const take_back = !target && (open ? open.mine : !stuck && offers_take_back(item, copy.live));
    return (
        <StuckActions
            // Another ticket starts clean
            key={`${repo}#${ticket}`}
            repo={repo}
            ticket={ticket}
            number={take_back ? ticket : (target?.number ?? null)}
            state={stuck_state(target, open?.explanation ?? null)}
            plan={take_back ? { retry: null, reason: null, mine: true } : (open?.plan ?? null)}
            give={open?.give ?? null}
            chat={!take_back && full && <ChatAboutLink href={chat_about_href(repo, ticket)} />}
            max={TEXT_MAX}
            with_agents={take_back}
        >
            {why}
        </StuckActions>
    );
}

/** A run of a stuck try: its trace once the project's collect has stored it, else GitHub. */
async function run_link(project: Project | null, run: { id: string; url: string }): Promise<RunLink> {
    if (project) {
        try {
            const stored = job_of(await run_ids([project.project]), run.id);
            if (stored) {
                return { href: project_path(project.project, `/runs/${encodeURIComponent(stored)}`), trace: true };
            }
        } catch {
            // InvokeDB unreadable: GitHub's run
        }
    }
    return { href: run.url, trace: false };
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

/** Runs or Judges when InvokeDB can't be read. */
function Unread() {
    return (
        <div className="card empty error-box" role="alert">
            Couldn’t read the runs and judgments from InvokeDB just now. Try again in a minute.
        </div>
    );
}

/** The Runs section, from the project's rows. */
async function Runs({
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
    let read: { runs: Run[]; items: WorkItem[] };
    try {
        const [runs, items] = await Promise.all([all_runs(project.project), work_items(project.project)]);
        read = { runs, items };
    } catch {
        return <Unread />;
    }
    const prs = ticket_prs(item, read.items) as number[];
    const runs = ticket_runs(item, read.runs, prs) as Run[];
    const totals = run_totals(runs);
    const trace = (id: string) => project_path(project.project, `/runs/${encodeURIComponent(id)}`);

    return (
        <section className="card ticket-section" aria-label="Runs">
            <h2 className="section-title">Runs</h2>
            {runs.length > 0 && (
                <p className="sub-inline">
                    {totals.count} {totals.count === 1 ? 'run' : 'runs'}, {money(totals.cost_usd)}{' '}
                    <Term id="cost">cost</Term> in all.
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
                                        <Link href={trace(r.run_id)}>
                                            <LocalTime at={r.started_at} short />
                                        </Link>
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
    );
}

/** The Judges section: the judgments of the ticket's PRs. */
async function Judges({ project, item }: { project: Project; item: BoardItem }) {
    let read: { items: WorkItem[]; results: EvalResult[] };
    try {
        const [items, results] = await Promise.all([work_items(project.project), eval_results(project.project)]);
        read = { items, results };
    } catch {
        return <Unread />;
    }
    const prs = ticket_prs(item, read.items) as number[];
    const judgments = (ticket_judgments(read.results, prs) as Array<Omit<Judgment, 'details'> & { details: string | null }>).map(
        j => ({ ...j, details: parse_details(j.details) }) as Judgment
    );
    const repo = repo_url(project.repo);

    return (
        <section className="card ticket-section" aria-label="Judges">
            <h2 className="section-title">Judges</h2>
            {judgments.length ? (
                <>
                    {/* Here, not in the title, which is hidden under the list (#494) */}
                    <p className="sub-inline">
                        How the <Term id="judge">judges</Term> scored it.
                    </p>
                    <Judgments list={judgments} repo={repo} />
                </>
            ) : (
                <p className="muted">
                    {prs.length ? (
                        <>
                            Not judged yet: the <Term id="judge">judges</Term> score a PR once it’s merged or closed.
                        </>
                    ) : (
                        <>
                            No PR yet, so nothing for the <Term id="judge">judges</Term> to score.
                        </>
                    )}
                </p>
            )}
        </section>
    );
}
