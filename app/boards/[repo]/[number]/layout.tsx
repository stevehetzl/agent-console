import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense, type ReactNode } from 'react';
import { RequestChanges } from '@/components/request-changes';
import { TicketChatsRead } from '@/components/ticket-chats';
import { TicketNav } from '@/components/ticket-nav';
import { Labels, PrLink, StageBadge, stages, type Badge } from '@/components/work-stage';
import { label_badges, pr_of } from '@/lib/boards.mjs';
import { chat_about_href } from '@/lib/chat-tabs.mjs';
import { projects, type BoardItem, type Project } from '@/lib/data';
import { repo_url } from '@/lib/format';
import {
    read_request_state,
    request_pr,
    ROUNDS_MAX,
    TEXT_MAX,
    type RequestState
} from '@/lib/request-changes.mjs';
import { type Session } from '@/lib/session';
import { project_of_repo, ticket_sections } from '@/lib/ticket.mjs';
import { read_ticket, viewer } from './read';

type Props = LayoutProps<'/boards/[repo]/[number]'>;

/**
 * A ticket's page (#222) around its open section (#283): the breadcrumb, the header card and
 * the section list. Changing section only renders the page again, so these stay as they are,
 * with any text typed in "Request changes" (#227).
 */
export default function TicketLayout({ params, children }: Props) {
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
                <Ticket params={params}>{children}</Ticket>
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

async function Ticket({ params, children }: { params: Props['params']; children: ReactNode }) {
    await connection();
    const { repo: repo_name, number } = await params;
    // Only what's in the stored copy has a page: anything else is a 404 without a GitHub call
    // A failed read (InvokeDB restarting, #154) is a card, never mistaken for an unknown ticket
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
    const now = copy.now;
    const stage = stages(copy.rows, copy.live)(item);
    const badges = label_badges(item) as Badge[];
    const pr = pr_of(item);
    const github = item.url || `${repo_url(repo)}/${item.kind === 'pr' ? 'pull' : 'issues'}/${item.number}`;
    const { who, bridge } = await viewer();
    // "Request changes" (#227): for the signed-in owner, on a ticket with an open PR
    const requested = who ? request_pr(item, copy.live) : null;

    let project: Project | null = null;
    try {
        project = project_of_repo(await projects(), repo) as Project | null;
    } catch {
        // InvokeDB's projects unreadable: no Runs or Judges
    }
    const sections = ticket_sections({ project: !!project, chats: !!bridge });

    return (
        <TicketChatsRead bridge={bridge} ticket={`${repo}#${Number(item.number)}`}>
            <header className="card ticket-head">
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
                {who && requested && (
                    <Suspense fallback={null}>
                        <Request who={who} item={item} pr={requested} />
                    </Suspense>
                )}
            </header>

            <div className="ticket-body">
                <TicketNav sections={sections} />
                <div className="ticket-panel">{children}</div>
            </div>
        </TicketChatsRead>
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
            <p className="muted ticket-request">
                Couldn’t check PR #{pr} on GitHub, so changes can’t be requested just now:{' '}
                {e instanceof Error ? e.message : 'no answer'}.
            </p>
        );
    }
    if (!state.show) return null;
    return (
        <section className="ticket-request" aria-label="Request changes">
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
