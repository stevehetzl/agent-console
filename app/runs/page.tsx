import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { KeepBoards, type RefreshFailure } from '@/components/keep-boards';
import { LiveRefresh } from '@/components/live-refresh';
import { Outcome } from '@/components/outcome';
import { RunFocus } from '@/components/run-focus';
import { Term } from '@/components/term';
import { relative_time } from '@/lib/boards.mjs';
import { boards_error_kind } from '@/lib/boards-fetch.mjs';
import {
    board_items,
    PAGE_SIZE,
    projects as all_projects,
    run_by_id,
    run_ids,
    runs_feed,
    runs_of_tickets,
    type BoardItem,
    type BoardsRead,
    type Project,
    type Run
} from '@/lib/data';
import { agent_color, duration, money, project_path, repo_url, when } from '@/lib/format';
import { elapsed } from '@/lib/pipeline-stage.mjs';
import {
    agents_of,
    drop_finished,
    filter_href,
    filters_text,
    find_chosen,
    job_of,
    live_entries,
    needs_you_keys,
    page_runs,
    parse_view,
    run_projects,
    run_ticket,
    runs_href,
    STATUSES,
    stored_entries,
    stored_query
} from '@/lib/runs-feed.mjs';

export const metadata: Metadata = { title: 'Runs · agent-console' };

type Props = PageProps<'/runs'>;

interface Entry {
    id: string;
    live: boolean;
    project: string;
    repo: string;
    agent: string;
    issue: number | null;
    pr: number | null;
    state: string;
    started_at: string | null;
    ended_at: string | null;
    duration_ms: number | null;
    num_turns: number | null;
    cost_usd: number | null;
    model: string | null;
    url: string;
}

interface View {
    status: string;
    project: string;
    agent: string;
    run: string;
    cursor: string;
}

interface Ticket {
    kind: 'issue' | 'pr';
    number: number;
    title: string | null;
    page: string | null;
}

/** The list's finished runs, or why there are none to show. */
type Finished =
    | { ok: true; entries: Entry[]; next_cursor: string | null }
    | { ok: false; reason: 'error' | 'no_boards' };

/** The chosen run: found, not among the runs, or unreadable. */
type Chosen = { entry: Entry } | { missing: true } | { error: true };

const clock = () => Date.now();

/** A failed read, stamped with when it failed, for the note over what's kept on screen (#154). */
const failed = (kind: string): RefreshFailure => ({ failed_at: clock(), kind });

/**
 * Every project's agent runs in one list (#233), those going now first, with the chosen one
 * beside it. Public and read-only; the filters and the chosen run are in the URL.
 */
export default function RunsPage({ searchParams }: Props) {
    return (
        <>
            <h1>Runs</h1>
            <p className="page-note">
                What the agents are doing and what they just finished, across every project.
                Finished <Term id="run">runs</Term> are stored by the hourly collect, so one that
                just ended may be missing for up to an hour.
            </p>
            <Suspense fallback={<p className="empty">Loading runs…</p>}>
                <Runs searchParams={searchParams} />
            </Suspense>
        </>
    );
}

async function Runs({ searchParams }: Pick<Props, 'searchParams'>) {
    await connection();
    const query = await searchParams;
    let projects: Project[];
    try {
        projects = run_projects(await all_projects()) as Project[];
    } catch {
        // A failed refresh keeps the page that's on screen, and its retry (#154)
        return (
            <KeepBoards
                failure={failed('invokedb')}
                card={
                    <div className="card empty error-box" role="alert">
                        Couldn’t read the projects from InvokeDB just now. Try again in a minute.
                    </div>
                }
            />
        );
    }
    if (!projects.length) return <div className="card empty">No projects yet.</div>;
    const view = parse_view(query, projects) as View;

    // The boards' copy gives the runs going now, the tickets' titles and Needs you
    let failure: RefreshFailure | null = null;
    let boards: BoardsRead | null = null;
    try {
        boards = await board_items();
    } catch (e) {
        failure = failed(boards_error_kind(e));
    }
    const rows: BoardItem[] = boards?.ok ? boards.rows : [];
    const live = boards?.ok && boards.live.enabled ? boards.live : null;
    const needs: Set<string> | null = boards?.ok ? needs_you_keys(rows) : null;
    const now = clock();

    let finished: Finished;
    try {
        finished = await read_finished(view, projects, needs);
    } catch {
        failure = failed('invokedb');
        finished = { ok: false, reason: 'error' };
    }
    const stored = finished.ok ? finished.entries : [];
    // Runs going now head the first page only
    const going = drop_finished(live_entries(live?.runs ?? [], projects, view, needs), stored) as Entry[];
    const running = view.cursor ? [] : going;
    const entries = [...running, ...stored];

    let chosen: Chosen | null = null;
    let chosen_failure: RefreshFailure | null = null;
    if (view.run) {
        const all_live = drop_finished(live_entries(live?.runs ?? [], projects), stored) as Entry[];
        const found = find_chosen(view.run, all_live, stored) as { entry: Entry | null; lookup: string | null };
        let entry = found.entry;
        if (!entry && found.lookup) {
            try {
                const slugs = projects.map(p => p.project);
                // A link made while the run was going names its workflow run, not its job
                const run_id = found.lookup.includes('-')
                    ? found.lookup
                    : job_of(await run_ids(slugs), found.lookup);
                const run: Run | null = run_id ? await run_by_id(slugs, run_id) : null;
                entry = run ? ((stored_entries([run], projects) as Entry[])[0] ?? null) : null;
            } catch {
                chosen_failure = failed('invokedb');
            }
        }
        chosen = entry ? { entry } : chosen_failure ? { error: true } : { missing: true };
    }
    const chosen_id = chosen && 'entry' in chosen ? chosen.entry.id : null;

    const name_of = (slug: string) => projects.find(p => p.project === slug)?.name ?? slug;
    const on = filters_text(view, projects);
    const failed_repos = (live?.failed ?? []).filter(repo =>
        projects.some(p => p.repo.toLowerCase() === repo.toLowerCase())
    );

    const list = (
        <section className="card runs-list" aria-label="Runs">
            {boards?.ok && <LiveRefresh fetched_at={boards.fetched_at} what="runs" />}
            {!live && view.status !== 'succeeded' && view.status !== 'failed' && !view.cursor && (
                <p className="live-note muted">
                    Can’t tell what’s running right now, so no run going now is listed.
                </p>
            )}
            {failed_repos.length > 0 && (
                <p className="live-note muted">
                    Couldn’t read {failed_repos.join(', ')} from GitHub just now: their runs going
                    now may be missing.
                </p>
            )}
            {!finished.ok && (
                <p className="live-note" role="alert">
                    {finished.reason === 'no_boards'
                        ? 'Couldn’t read the boards just now, so which runs need you can’t be told.'
                        : 'Couldn’t read the finished runs from InvokeDB just now. Try again in a minute.'}
                </p>
            )}
            {entries.length > 0 ? (
                <ul className="runs-rows">
                    {entries.map(e => (
                        <Row
                            key={e.id}
                            entry={e}
                            // With a keyboard, the run's details are one Tab away from its row
                            skip={e.id === chosen_id}
                            ticket={run_ticket(e, rows) as Ticket | null}
                            project={name_of(e.project)}
                            href={runs_href({ ...view, run: e.id })}
                            current={e.id === chosen_id}
                            now={now}
                        />
                    ))}
                </ul>
            ) : (
                // Running without the live copy: the note above already says it can't tell
                finished.ok && (live || view.status !== 'running') && (
                    <p className="empty">{empty_note(view, on)}</p>
                )
            )}
            {(view.cursor || (finished.ok && finished.next_cursor)) && (
                <nav className="pager" aria-label="Pages of runs">
                    <span>
                        {view.cursor ? (
                            <Link href={runs_href({ ...view, cursor: '', run: '' })}>← Newest</Link>
                        ) : null}
                    </span>
                    <span>
                        {finished.ok && finished.next_cursor ? (
                            <Link href={runs_href({ ...view, cursor: finished.next_cursor, run: '' })}>
                                Older →
                            </Link>
                        ) : null}
                    </span>
                </nav>
            )}
        </section>
    );

    const detail = (
        <section className="card runs-detail" aria-label="Chosen run">
            {view.run && (
                <p className="runs-back">
                    <Link href={runs_href({ ...view, run: '' })} scroll={false}>
                        ← All runs
                    </Link>
                </p>
            )}
            {!chosen ? (
                <p className="empty">Choose a run to see its details.</p>
            ) : 'entry' in chosen ? (
                <Detail
                    entry={chosen.entry}
                    ticket={run_ticket(chosen.entry, rows) as Ticket | null}
                    project={projects.find(p => p.project === chosen.entry.project) as Project}
                    now={now}
                />
            ) : (
                <p className="empty" id="run-heading" tabIndex={-1} role={'error' in chosen ? 'alert' : undefined}>
                    {'error' in chosen
                        ? 'Couldn’t read this run from InvokeDB just now. Try again in a minute.'
                        : 'That run isn’t here. One that just finished shows once the hourly collect has stored it.'}
                </p>
            )}
        </section>
    );

    const page = (
        <div className="runs-page" data-open={view.run ? '' : undefined}>
            <RunFocus run={view.run} />
            <Filters view={view} projects={projects} on={on} />
            <div className="runs-split">
                {/* A failed refresh keeps what's on screen (#154), for the list and the run apart */}
                <KeepBoards
                    key={runs_href({ ...view, run: '' })}
                    failure={failure}
                    card={list}
                >
                    {list}
                </KeepBoards>
                <KeepBoards key={`run ${view.run}`} failure={chosen_failure ?? failure} card={detail}>
                    {detail}
                </KeepBoards>
            </div>
        </div>
    );
    // At the same place as the failed projects read's, so that one can keep this on screen
    return <KeepBoards failure={null}>{page}</KeepBoards>;
}

async function read_finished(view: View, projects: Project[], needs: Set<string> | null): Promise<Finished> {
    const query = stored_query(view, projects, needs);
    if (query.kind === 'unknown') return { ok: false, reason: 'no_boards' };
    if (query.kind === 'none') return { ok: true, entries: [], next_cursor: null };
    const page: { data: Run[]; next_cursor: string | null } =
        query.kind === 'page'
            ? await runs_feed(query.projects ?? [], query.agent ?? '', query.outcome ?? '', view.cursor || null)
            : page_runs(await runs_of_tickets(query.tickets ?? [], query.agent ?? ''), view.cursor, PAGE_SIZE);
    return { ok: true, entries: stored_entries(page.data, projects) as Entry[], next_cursor: page.next_cursor };
}

function empty_note(view: View, on: string | null): string {
    if (view.status === 'running') return 'No run is going now that matches.';
    if (view.status === 'needs-you') return 'No runs for anything that needs you.';
    return on ? 'No runs match these filters.' : 'No agent runs yet.';
}

/** Status, project and agent as links that set the URL, then what's on in words. */
function Filters({ view, projects, on }: { view: View; projects: Project[]; on: string | null }) {
    const agents = agents_of(projects, view.project) as string[];
    if (view.agent && !agents.includes(view.agent)) agents.push(view.agent);
    const href = (change: Partial<View>) => filter_href(view, change, projects);
    return (
        <div className="runs-filters">
            <div className="judgment-filters">
                <Filter
                    label="Status"
                    current={view.status}
                    options={STATUSES.map(s => ({ key: s.key, label: s.label, href: href({ status: s.key }) }))}
                />
                <Filter
                    label="Project"
                    current={view.project}
                    options={[
                        { key: '', label: 'All', href: href({ project: '' }) },
                        ...projects.map(p => ({ key: p.project, label: p.name, href: href({ project: p.project }) }))
                    ]}
                />
                <Filter
                    label="Agent"
                    current={view.agent}
                    options={[
                        { key: '', label: 'All', href: href({ agent: '' }) },
                        ...agents.map(a => ({ key: a, label: a, href: href({ agent: a }) }))
                    ]}
                />
            </div>
            {on && (
                <p className="runs-on">
                    {on} <Link href="/runs">Clear filters</Link>
                </p>
            )}
        </div>
    );
}

function Filter({
    label,
    options,
    current
}: {
    label: string;
    options: { key: string; label: string; href: string }[];
    current: string;
}) {
    return (
        <div className="judgment-filter">
            <span className="muted">{label}</span>
            <nav className="seg wrap" aria-label={label}>
                {options.map(o => (
                    <Link key={o.key} href={o.href} scroll={false} aria-current={o.key === current ? 'true' : undefined}>
                        {o.label}
                    </Link>
                ))}
            </nav>
        </div>
    );
}

/** A running run's badge with its elapsed time, or a finished one's outcome. */
function State({ entry, now }: { entry: Entry; now: number }) {
    if (!entry.live) return <Outcome value={entry.state} />;
    const since = elapsed(entry.started_at, now);
    return (
        <span className="label tone-running">
            {entry.state === 'queued' ? 'queued' : `running${since ? ` · ${since}` : ''}`}
        </span>
    );
}

/** What a run worked on, in one line: `#12 Title`, `PR #12`, or that GitHub doesn't say. */
function ticket_line(ticket: Ticket | null) {
    if (!ticket) return <span className="muted">No issue or PR named</span>;
    const ref = `${ticket.kind === 'pr' ? 'PR ' : ''}#${ticket.number}`;
    return (
        <>
            <span className="num">{ref}</span>
            {ticket.title ? ` ${ticket.title}` : ''}
        </>
    );
}

function Row({
    entry,
    ticket,
    project,
    href,
    current,
    skip,
    now
}: {
    entry: Entry;
    ticket: Ticket | null;
    project: string;
    href: string;
    current: boolean;
    skip: boolean;
    now: number;
}) {
    return (
        <li>
            <Link
                href={href}
                scroll={false}
                className="runs-row"
                data-run={entry.id}
                aria-current={current ? 'true' : undefined}
            >
                <span className="runs-what">{ticket_line(ticket)}</span>
                <span className="runs-meta">
                    <span className="muted">{project}</span>
                    <span>{entry.agent}</span>
                    <State entry={entry} now={now} />
                    {!entry.live && <span className="muted">{relative_time(entry.started_at, now)}</span>}
                </span>
            </Link>
            {skip && (
                <a href="#run-heading" className="runs-skip">
                    Go to its details
                </a>
            )}
        </li>
    );
}

/** A summary of one run, with links to its ticket, its trace and GitHub. */
function Detail({
    entry,
    ticket,
    project,
    now
}: {
    entry: Entry;
    ticket: Ticket | null;
    project: Project;
    now: number;
}) {
    const repo = repo_url(project.repo);
    return (
        <>
            <h2 id="run-heading" tabIndex={-1}>
                <span className="swatch" style={{ background: agent_color(entry.agent, project.agent_workflows) }} />
                {entry.agent} · {project.name}
            </h2>
            <p className="runs-ticket">
                {ticket?.page ? <Link href={ticket.page}>{ticket_line(ticket)}</Link> : ticket_line(ticket)}
            </p>
            <dl className="facts">
                <Fact label="Ticket">
                    {ticket ? (
                        <a href={`${repo}/${ticket.kind === 'pr' ? 'pull' : 'issues'}/${ticket.number}`}>
                            {ticket.kind === 'pr' ? 'PR' : 'Issue'} #{ticket.number} on GitHub
                        </a>
                    ) : (
                        '–'
                    )}
                </Fact>
                <Fact label="Pull request">
                    {entry.pr ? <a href={`${repo}/pull/${entry.pr}`}>#{entry.pr}</a> : '–'}
                </Fact>
                <Fact label={<Term id="agent" />}>{entry.agent}</Fact>
                <Fact label={<Term id="outcome" />}>
                    <State entry={entry} now={now} />
                </Fact>
                <Fact label="Started">
                    {entry.started_at ? `${when(entry.started_at)} UTC` : '–'}
                </Fact>
                <Fact label="Duration">
                    {entry.live ? (elapsed(entry.started_at, now) ?? '–') : duration(entry.duration_ms)}
                </Fact>
                <Fact label="Model">{entry.model || '–'}</Fact>
                <Fact label={<Term id="turns" />}>{entry.num_turns ?? '–'}</Fact>
                <Fact label={<Term id="cost" />}>{money(entry.cost_usd)}</Fact>
            </dl>
            {entry.live && (
                <p className="card-note">
                    Its model, turns, cost and <Term id="trace">trace</Term> come once it has finished
                    and the hourly collect has stored it. A run that never started Claude isn’t
                    stored.
                </p>
            )}
            <p className="runs-links">
                {!entry.live && (
                    <Link href={project_path(entry.project, `/runs/${encodeURIComponent(entry.id)}`)}>
                        Full trace
                    </Link>
                )}
                {entry.url && <a href={entry.url}>The run on GitHub</a>}
            </p>
        </>
    );
}

function Fact({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
    return (
        <div>
            <dt>{label}</dt>
            <dd>{children}</dd>
        </div>
    );
}
