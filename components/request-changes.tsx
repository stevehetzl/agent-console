'use client';

// Request changes on an agent's PR (#227), on a ticket's page for the signed-in owner: a button
// that opens a box, and sending it hands the PR back to the agents through the Server Action,
// which checks everything again. A failure says which steps were done and which weren't and
// keeps the text, so sending again finishes it. The rules are lib/request-changes.mjs.
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { request_changes } from '@/app/ticket-actions';
import { Term } from '@/components/term';
import type { SendResult } from '@/lib/request-changes.mjs';

/** After a request the page is read again this often, for this long, so the stage catches up. */
const REFRESH_MS = 15_000;
const REFRESH_FOR_MS = 3 * 60_000;

export function RequestChanges({
    repo,
    ticket,
    pr,
    url,
    offer,
    reason,
    used,
    rounds,
    max
}: {
    repo: string;
    ticket: number;
    pr: number;
    /** The PR on GitHub */
    url: string;
    offer: boolean;
    reason: string | null;
    used: number;
    rounds: number;
    max: number;
}) {
    const router = useRouter();
    const [open, set_open] = useState(false);
    const [text, set_text] = useState('');
    const [result, set_result] = useState<SendResult | null>(null);
    const [pending, start] = useTransition();
    const sent = result?.ok === true;
    // A request that stopped partway stays open to be finished, whatever the page reads now
    const partway = result !== null && !result.ok && result.done.length > 0;

    useEffect(() => {
        if (!sent) return;
        const every = setInterval(() => router.refresh(), REFRESH_MS);
        const stop = setTimeout(() => clearInterval(every), REFRESH_FOR_MS);
        return () => {
            clearInterval(every);
            clearTimeout(stop);
        };
    }, [sent, router]);

    const send = () => {
        start(async () => {
            try {
                set_result(await request_changes(repo, ticket, pr, text));
            } catch {
                set_result({
                    ok: false,
                    error: 'No answer from the console, so it may or may not have been sent. Send again: your comment won’t be posted twice.',
                    done: [],
                    left: []
                });
            }
        });
    };

    const long = text.length > max;
    return (
        <div className="request-changes">
            <p className="request-line">
                {!sent && (offer || partway) && (
                    <button type="button" aria-expanded={open} onClick={() => set_open(!open)} disabled={pending}>
                        Request changes
                    </button>
                )}
                <span className="muted">
                    <a href={url} className="ticket-link num">
                        PR #{pr}
                    </a>{' '}
                    · {used} of {rounds} <Term id="revise_round">revise rounds</Term> used
                </span>
            </p>
            {!sent && !offer && !partway && <p className="muted request-reason">{reason}</p>}
            {sent && (
                <p className="request-sent" role="status">
                    Request sent: {result.done.join(', ')}. The stage follows within a minute or so.
                </p>
            )}
            {open && !sent && (offer || partway) && (
                <form
                    onSubmit={e => {
                        e.preventDefault();
                        send();
                    }}
                >
                    <textarea
                        aria-label={`What should change in PR #${pr}`}
                        placeholder="What should change? It’s posted on the PR as your comment."
                        rows={5}
                        value={text}
                        onChange={e => set_text(e.target.value)}
                        disabled={pending}
                        autoFocus
                    />
                    <p className="request-line">
                        <button type="submit" disabled={pending || !text.trim() || long}>
                            {pending ? 'Sending…' : partway ? 'Send again' : 'Send to the agents'}
                        </button>
                        <button type="button" onClick={() => set_open(false)} disabled={pending}>
                            Cancel
                        </button>
                        {long && (
                            <span className="request-error">
                                {text.length.toLocaleString('en-US')} of {max.toLocaleString('en-US')} characters
                            </span>
                        )}
                    </p>
                </form>
            )}
            {result && !result.ok && (
                <div className="request-error" role="alert">
                    <p>{result.error}</p>
                    {result.done.length > 0 && <p>Done: {result.done.join(', ')}.</p>}
                    {result.left.length > 0 && <p>Not done: {result.left.join(', ')}.</p>}
                </div>
            )}
        </div>
    );
}
