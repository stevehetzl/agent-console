'use client';

// What the signed-in owner can do about a stuck ticket (#414), under why it is: reply and retry,
// "I'll do it myself" and "Chat about this". The Server Action checks everything again; the rules
// are lib/stuck.mjs. It stays mounted once an action is done, even when the page it re-reads has
// nothing left to say, so the answer stays on screen.
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition, type ReactNode } from 'react';
import { unstick } from '@/app/ticket-actions';
import { kept_answer, type Plan, type SendResult } from '@/lib/stuck.mjs';

/** After an action the page is read again this often, for this long, so the stage catches up. */
const REFRESH_MS = 15_000;
const REFRESH_FOR_MS = 3 * 60_000;

export function StuckActions({
    repo,
    ticket,
    number,
    state,
    plan,
    chat,
    max,
    children
}: {
    repo: string;
    ticket: number;
    /** The stuck issue or PR; null when nothing is stuck any more */
    number: number | null;
    /** Which stuck state this is (`stuck_state`) */
    state: string | null;
    plan: Plan | null;
    /** "Chat about this", with the explanation */
    chat: ReactNode;
    /** The longest reply */
    max: number;
    /** Why it's stuck */
    children: ReactNode;
}) {
    const router = useRouter();
    const [text, set_text] = useState('');
    const [stored, set_answer] = useState<{ result: SendResult; state: string | null } | null>(null);
    const [pending, start] = useTransition();
    // An answer about an earlier stuck state goes: this component stays mounted on a page left
    const answer = kept_answer(stored, state);
    if (answer !== stored) set_answer(answer);
    const result = answer?.result ?? null;
    const sent = result?.ok === true;

    useEffect(() => {
        if (!sent) return;
        const every = setInterval(() => router.refresh(), REFRESH_MS);
        const stop = setTimeout(() => clearInterval(every), REFRESH_FOR_MS);
        return () => {
            clearInterval(every);
            clearTimeout(stop);
        };
    }, [sent, router]);

    const send = (action: 'retry' | 'mine') => {
        if (number === null) return;
        start(async () => {
            try {
                // Only what's in a box that's shown
                const reply = action === 'retry' && plan?.retry?.reads ? text : '';
                const result = await unstick(repo, ticket, number, action, reply);
                set_answer({ result, state });
                // Sent: a later stuck state starts with an empty box
                if (result.ok) set_text('');
                // What GitHub says now: the panel and the header
                router.refresh();
            } catch {
                set_answer({
                    result: {
                        ok: false,
                        error: 'No answer from the console, so it may or may not have happened. Reload to see; a comment won’t be posted twice.',
                        done: [],
                        left: []
                    },
                    state
                });
            }
        });
    };

    // Nothing stuck and nothing done here: no panel
    if (!children && !result) return null;
    const retry = plan?.retry ?? null;
    const long = !!retry?.reads && text.length > max;
    return (
        <section className="card ticket-section stuck" aria-label="Why it’s waiting">
            {children}
            {sent && (
                <p className="request-sent" role="status">
                    Done: {result.done.join(', ')}. The stage follows within a minute or so.
                </p>
            )}
            {!sent && number !== null && (
                <form
                    className="stuck-form"
                    onSubmit={e => {
                        e.preventDefault();
                        send('retry');
                    }}
                >
                    {retry?.reads && (
                        <textarea
                            aria-label={`Your reply on #${number}`}
                            placeholder="Your reply, posted as your comment before the retry. Leave empty to only retry."
                            rows={4}
                            value={text}
                            onChange={e => set_text(e.target.value)}
                            disabled={pending}
                        />
                    )}
                    {retry && <p className="muted stuck-says">{retry.says}</p>}
                    {plan?.reason && <p className="muted stuck-says">No retry here: {plan.reason}</p>}
                    <p className="request-line">
                        {retry && (
                            <button type="submit" disabled={pending || long}>
                                {pending ? 'Working…' : retry.reads && text.trim() ? 'Reply and retry' : 'Retry'}
                            </button>
                        )}
                        {plan?.mine && (
                            <button type="button" onClick={() => send('mine')} disabled={pending}>
                                I’ll do it myself
                            </button>
                        )}
                        {chat}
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
        </section>
    );
}
