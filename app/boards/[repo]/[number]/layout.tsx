import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense, type ReactNode } from 'react';
import { AgentToggle } from '@/components/agent-toggle';
import { ChatAboutLink } from '@/components/chat-about-link';
import { GitHubLink } from '@/components/github-link';
import { LocalTime, RecentAge } from '@/components/local-time';
import { RequestChanges } from '@/components/request-changes';
import { TicketChatsRead } from '@/components/ticket-chats';
import { TicketNav } from '@/components/ticket-nav';
import { Labels, StageBadge, stages, type Badge, type Stage } from '@/components/work-stage';
import { label_badges, pr_of } from '@/lib/boards.mjs';
import { chat_about_href } from '@/lib/chat-tabs.mjs';
import { agent_queues, type BoardItem, type LivePipeline } from '@/lib/data';
import { repo_url } from '@/lib/format';
import { AGENT_LABEL, has_agent_label, offers_toggle } from '@/lib/label-toggle.mjs';
import { header_detail } from '@/lib/pipeline-stage.mjs';
import {
    read_request_state,
    request_pr,
    ROUNDS_MAX,
    TEXT_MAX,
    type RequestState
} from '@/lib/request-changes.mjs';
import { type Session } from '@/lib/session';
import { give_href, with_labels } from '@/lib/stuck.mjs';
import { closed_issues, closing_time } from '@/lib/ticket.mjs';
import { read_sections, read_stuck_ticket, read_ticket, viewer } from './read';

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
    const { copy } = read;
    let { item } = read;
    if (!item || !item.repo || !item.number) notFound();
    const repo = item.repo;
    const now = copy.now;
    let { rows, live } = copy;
    const { who, bridge, full } = await viewer();
    // #414: the owner acts on a stuck ticket here, so its labels and stage are GitHub's, not the
    // copy's that hasn't caught up
    const stuck = who ? await read_stuck_ticket(item, copy) : null;
    if (stuck?.read?.public) {
        ({ item, rows, live } = with_labels(item, rows, live, { pr: stuck.pr, labels: stuck.read.labels }) as {
            item: BoardItem;
            rows: BoardItem[];
            live: LivePipeline;
        });
    }
    const queues = await agent_queues();
    const stage = stages(rows, live, queues)(item);
    const badges = label_badges(item) as Badge[];
    const pr = pr_of(item);
    const closing = closing_time(item);
    const github = item.url || `${repo_url(repo)}/${item.kind === 'pr' ? 'pull' : 'issues'}/${item.number}`;
    // "Request changes" (#227): for the signed-in owner, on a ticket with an open PR
    const requested = who ? request_pr(item, live) : null;
    // The `agent` toggle, by Work's rule (#39, #410): it takes the `agent` badge's place
    const toggle =
        who && offers_toggle(item, queues) ? (
            <AgentToggle
                repo={repo}
                number={Number(item.number)}
                has={has_agent_label(item)}
                panel={give_href(item)}
                refresh
            />
        ) : null;
    const shown = toggle ? badges.filter(b => b.name !== AGENT_LABEL) : badges;

    const { sections } = await read_sections(repo, full || !!bridge);

    return (
        <TicketChatsRead bridge={full ? null : bridge} ticket={`${repo}#${Number(item.number)}`}>
            <header className="card ticket-head">
                <div className="ticket-title">
                    <h1>
                        {item.title} <span className="work-ref num">#{item.number}</span>
                    </h1>
                    <div className="ticket-actions">
                        <GitHubLink href={github} what={item.kind === 'pr' ? 'this PR' : 'this issue'} />
                        {(full || bridge) && <ChatAboutLink href={chat_about_href(repo, Number(item.number))} />}
                    </div>
                </div>
                <div className="ticket-facts">
                    <span className="muted">
                        {item.kind === 'pr' ? 'Pull request' : 'Issue'} in {repo}
                    </span>
                    {stage && <HeaderStage stage={stage} now={now} badges={badges} repo={repo} />}
                    {(shown.length > 0 || toggle) && <Labels badges={shown} toggle={toggle} />}
                    {pr && item.kind !== 'pr' && (
                        <span>
                            <a href={pr.url} className="ticket-link num">
                                PR #{pr.number}
                            </a>{' '}
                            <span className="muted">{pr.state}</span>
                        </span>
                    )}
                    {closed_issues(item, rows).map(issue => (
                        <Link key={issue.number} href={issue.path} className="ticket-link num">
                            Closes #{issue.number}
                        </Link>
                    ))}
                    {closing && (
                        <span className="muted">
                            {closing.word} <LocalTime at={closing.iso} now={now} />
                            <RecentAge at={closing.iso} now={now} />
                        </span>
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
 * The stage in the header (#301): the badge with its reason on the same line, left out when a
 * label shown says it (`header_detail`). A PR the reason names is a link.
 */
function HeaderStage({ stage, now, badges, repo }: { stage: Stage; now: number; badges: Badge[]; repo: string }) {
    const detail = header_detail(
        stage.detail,
        badges.map(b => b.name)
    );
    return (
        <span className="ticket-stage">
            <StageBadge stage={{ ...stage, detail: null }} now={now} />
            {detail && (
                <span className="stage-detail">
                    {detail.pr && (
                        <>
                            <a href={`${repo_url(repo)}/pull/${detail.pr}`} className="ticket-link num">
                                PR #{detail.pr}
                            </a>{' '}
                        </>
                    )}
                    {detail.text}
                </span>
            )}
        </span>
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
                Couldn’t check{' '}
                <a href={`${repo_url(repo)}/pull/${pr}`} className="ticket-link num">
                    PR #{pr}
                </a>{' '}
                on GitHub, so changes can’t be requested just now: {e instanceof Error ? e.message : 'no answer'}.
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
                url={`${repo_url(repo)}/pull/${pr}`}
                offer={state.offer}
                reason={state.reason}
                used={state.used}
                rounds={ROUNDS_MAX}
                max={TEXT_MAX}
            />
        </section>
    );
}
