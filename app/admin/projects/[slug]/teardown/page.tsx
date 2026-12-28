import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { Suspense, type ReactNode } from 'react';
import { TeardownChecklist } from '@/components/teardown-checklist';
import { project_rows, type ProjectRow } from '@/lib/data';
import { SLUG } from '@/lib/projects.mjs';
import { session } from '@/lib/session';
import {
    board_page_url,
    BRIDGE_CLONE_MINUTES,
    is_protected,
    parse_links,
    read_teardown,
    teardown_href,
    type Teardown
} from '@/lib/teardown.mjs';

export const metadata: Metadata = { title: 'Tear down · Admin · agent-console' };

type Props = PageProps<'/admin/projects/[slug]/teardown'>;

/**
 * Tearing one project down (#373), for the owner only: what would be lost, then a checklist.
 * The owner deletes the repo, the Vercel project and the board on their sites, and the local
 * checkouts on their computers; the console removes its own `projects` row. The page checks
 * `session()` itself and reads GitHub here.
 */
export default function TeardownPage({ params, searchParams }: Props) {
    return (
        <>
            <nav aria-label="Breadcrumb" className="breadcrumb">
                <ol>
                    <li>
                        <Link href="/admin">Admin</Link>
                    </li>
                    <li>
                        <span className="crumb-sep" aria-hidden="true">
                            &gt;
                        </span>
                        <span aria-current="page">Tear down</span>
                    </li>
                </ol>
            </nav>
            <Suspense fallback={<p className="empty">Loading…</p>}>
                <Owner params={params} searchParams={searchParams} />
            </Suspense>
        </>
    );
}

function Refused({ children }: { children: ReactNode }) {
    return (
        <>
            <h1>Tear down</h1>
            <div className="card empty">{children}</div>
        </>
    );
}

async function Owner({ params, searchParams }: Props) {
    await connection();
    const who = await session();
    if (!who) return <Refused>Only the owner can see this page. Sign in first.</Refused>;

    const { slug } = await params;
    let rows: ProjectRow[];
    try {
        rows = await project_rows();
    } catch {
        return <Refused>Couldn’t read the projects from InvokeDB just now. Reload to try again.</Refused>;
    }
    const url = parse_links(await searchParams);
    const named = rows.filter(r => r.project === slug);
    // Once the row is gone, the URL still names the repo, so its links stay
    const repo = named.length ? String(named[0].repo ?? '').trim() : url.repo;
    if (!SLUG.test(slug) || !repo) {
        return (
            <Refused>
                No project <code>{slug}</code> here. If you just removed it, you’re done: <Link href="/projects/new">New project</Link>{' '}
                takes the name again.
            </Refused>
        );
    }
    if (is_protected(repo) || named.some(r => is_protected(r.repo))) {
        return (
            <Refused>
                <code>{slug}</code> is protected: it can’t be torn down here.
            </Refused>
        );
    }

    const view = await read_teardown({
        token: who.token,
        read_token: process.env.GITHUB_READ_TOKEN || '',
        repo,
        url
    });
    return (
        <>
            <h1>Tear down {slug}</h1>
            <p className="page-note">
                Delete what New project made and your own checkouts, then remove the project from
                agent-console. The console can’t delete anything on GitHub, Vercel or your computers: you do
                that there.
            </p>
            <Lost repo={repo} view={view} />
            <TeardownChecklist
                slug={slug}
                repo={repo}
                state={view.state}
                error={view.error}
                board={view.board}
                vercel={view.links.vercel}
                href={teardown_href(slug, view.links)}
                removed={!named.length}
            />
        </>
    );
}

/** What deleting it loses, as GitHub says now. */
function Lost({ repo, view }: { repo: string; view: Teardown }) {
    const { losses, losses_error, board, links } = view;
    return (
        <section className="card teardown" aria-labelledby="lost-title">
            <h2 id="lost-title">What would be lost</h2>
            {view.state === 'gone' && (
                <p>
                    <code>{repo}</code> is gone: GitHub has nothing to count.
                </p>
            )}
            {losses_error && (
                <p className="request-error">
                    Couldn’t read what’s in <code>{repo}</code>: {losses_error}.
                </p>
            )}
            <dl className="teardown-lost">
                {losses && (
                    <>
                        <dt>Repo</dt>
                        <dd>
                            <a href={`https://github.com/${repo}`}>{repo}</a>
                        </dd>
                        <dt>Commits</dt>
                        <dd className="num">
                            {losses.commits}
                            {losses.branch && <span className="muted"> on {losses.branch}</span>}
                        </dd>
                        <dt>Issues</dt>
                        <dd className="num">
                            {losses.open_issues} open, {losses.closed_issues} closed
                        </dd>
                        <dt>Pull requests</dt>
                        <dd className="num">
                            {losses.open_prs} open, {losses.closed_prs} closed
                        </dd>
                    </>
                )}
                <dt>Board</dt>
                <dd>
                    {board ? (
                        <a href={board_page_url(repo, board.number)}>
                            {board.title ?? `Project #${board.number}`}
                        </a>
                    ) : (
                        <span className="muted">none found</span>
                    )}
                </dd>
                <dt>Live site</dt>
                <dd>{links.site ? <a href={links.site}>{links.site}</a> : <span className="muted">none known</span>}</dd>
            </dl>
            <p className="muted">
                Goes by itself: the bridge on the Mac mini deletes its own clone within about{' '}
                {BRIDGE_CLONE_MINUTES} minutes of the repo being gone. Wait for that before using the name
                again: a repo made again sooner keeps the old clone.
            </p>
            <p className="muted">
                Kept: the runs, judgements and other rows already collected for this project (a new project of
                the same name starts empty: registering it moves them aside first), your chats about it on the
                Mac mini (in the chat history, not listed on a new repo’s tickets), any notes on it in{' '}
                <code>workspace</code>, and any replays of it in <code>pipeline-sandbox</code>, which hold
                copies of its code.
            </p>
        </section>
    );
}
