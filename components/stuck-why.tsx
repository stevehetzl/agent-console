// Why a ticket is stuck (#414), at the top of its page's Ticket section: what each label asks,
// the agents' latest explanation with who wrote it and when, and the run. Public: only a public
// repo's comments are ever read (lib/stuck.mjs `read_stuck`). The comments are untrusted text,
// rendered by the same Markdown renderer as the body, never as HTML.
import Link from 'next/link';
import { Markdown } from '@/components/markdown';
import { relative_time } from '@/lib/boards.mjs';
import { repo_url, when } from '@/lib/format';
import { PANEL_LABELS, STUCK_LABEL, without_markers, type StuckRead } from '@/lib/stuck.mjs';

/** The run of a stuck try: its trace on this console once it's stored, else GitHub. */
export interface RunLink {
    href: string;
    trace: boolean;
}

/** What a label asks for, in a sentence. */
function asks(label: string, kind: 'issue' | 'pr') {
    if (label === 'needs-owner') return 'asks the owner to look it over, then merge, decide or close it.';
    if (label === 'you') return 'marks it as the owner’s own work: the agents skip it.';
    return kind === 'issue'
        ? 'means the agents gave up on it: the queue skips it until the label comes off.'
        : 'means the agents gave up on it: Revise and Resolve leave it alone while it has the label.';
}

export function StuckWhy({
    read,
    repo,
    ticket,
    github,
    run,
    now
}: {
    /** Null when GitHub couldn't be read */
    read: StuckRead | null;
    repo: string;
    /** The page's issue or PR number */
    ticket: number;
    /** The ticket on GitHub */
    github: string;
    run: RunLink | null;
    now: number;
}) {
    if (!read || !read.public) {
        return (
            <>
                <h2>Why it’s waiting</h2>
                <p className="muted">
                    {read
                        ? 'This repo isn’t public, so why it waits isn’t shown here.'
                        : 'Couldn’t read why from GitHub just now.'}{' '}
                    <a href={github}>Read it on GitHub</a>.
                </p>
            </>
        );
    }
    const { target, explanation, note } = read;
    if (!target) return null;
    const url = `${repo_url(repo)}/${target.kind === 'pr' ? 'pull' : 'issues'}/${target.number}`;
    const run_link = run && (run.trace ? <Link href={run.href}>the run</Link> : <a href={run.href}>the run</a>);
    return (
        <>
            <h2>{target.labels.includes(STUCK_LABEL) ? 'Why it’s stuck' : 'Why it waits on the owner'}</h2>
            {target.number !== ticket && (
                <p>
                    It’s about{' '}
                    <a href={url} className="ticket-link num">
                        PR #{target.number}
                    </a>
                    .
                </p>
            )}
            {target.labels
                .filter(l => PANEL_LABELS.includes(l))
                .map(l => (
                    <p key={l} className="stuck-asks">
                        <code>{l}</code> {asks(l, target.kind)}
                    </p>
                ))}
            {explanation ? (
                <>
                    <p className="stuck-meta muted">
                        {explanation.by === 'claude' ? 'The agent (Claude)' : 'The pipeline'}
                        {explanation.at && (
                            <>
                                {' · '}
                                <time dateTime={explanation.at}>{when(explanation.at)} UTC</time> (
                                {relative_time(explanation.at, now)})
                            </>
                        )}
                        {' · '}
                        <a href={explanation.url ?? url}>the comment</a>
                        {run_link && <> · {run_link}</>}
                    </p>
                    <div className="stuck-text">
                        <Markdown text={without_markers(explanation.body)} />
                    </div>
                    {note && (
                        <details className="stuck-note">
                            <summary>The pipeline’s note</summary>
                            <Markdown text={without_markers(note)} />
                        </details>
                    )}
                </>
            ) : (
                <p className="muted">
                    The agents left no explanation. <a href={url}>See it on GitHub</a>
                    {run_link && <> · {run_link}</>}.
                </p>
            )}
        </>
    );
}
