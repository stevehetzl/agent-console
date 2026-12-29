'use client';

// What the signed-in owner can do about a ticket, under why it waits: reply and retry, "I'll do
// it myself" and "Chat about this" (#414), and give an issue of theirs to an agent (#420). The
// Server Action checks everything again; the rules are lib/stuck.mjs. It stays mounted once an
// action is done, even when the page it re-reads has nothing left to say, so the answer stays on
// screen.
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { unstick } from '@/app/ticket-actions';
import { kept_answer, PANEL_ID, type Give, type Plan, type SendResult } from '@/lib/stuck.mjs';

/** After an action the page is read again this often, for this long, so the stage catches up. */
const REFRESH_MS = 15_000;
const REFRESH_FOR_MS = 3 * 60_000;

type Action = 'retry' | 'mine' | 'give';
/** An action's answer, with the state it was sent in (`kept_answer`). */
interface Answer {
    result: SendResult;
    action: Action;
    state: string | null;
}

export function StuckActions({
    repo,
    ticket,
    number,
    state,
    plan,
    give,
    chat,
    max,
    with_agents,
    children
}: {
    repo: string;
    ticket: number;
    /** The issue or PR the panel is about; null when there's nothing to act on */
    number: number | null;
    /** Which stuck state this is (`stuck_state`) */
    state: string | null;
    plan: Plan | null;
    /** "Give it to an agent", on an issue labelled `you` */
    give: Give | null;
    /** "Chat about this", with the explanation */
    chat: ReactNode;
    /** The longest reply */
    max: number;
    /** An issue the agents have, with nothing stuck: only "I'll do it myself" */
    with_agents: boolean;
    /** Why it waits */
    children: ReactNode;
}) {
    const router = useRouter();
    const [text, set_text] = useState('');
    const [note, set_note] = useState('');
    const [stored, set_answer] = useState<Answer | null>(null);
    const [pending, start] = useTransition();
    const panel = useRef<HTMLElement>(null);
    // An answer about an earlier state goes: this component stays mounted on a page left
    const give_state = give ? 'you' : null;
    const answer = kept_answer(stored, stored?.action === 'give' ? give_state : state);
    if (answer !== stored) set_answer(answer);
    const result = answer?.result ?? null;
    const sent = result?.ok === true;
    const done_by = sent ? answer?.action : null;

    // A link to the panel ("+ agent" on an issue of the owner's) may arrive before it's there
    useEffect(() => {
        if (window.location.hash === `#${PANEL_ID}`) panel.current?.scrollIntoView();
    }, []);

    useEffect(() => {
        if (!sent) return;
        const every = setInterval(() => router.refresh(), REFRESH_MS);
        const stop = setTimeout(() => clearInterval(every), REFRESH_FOR_MS);
        return () => {
            clearInterval(every);
            clearTimeout(stop);
        };
    }, [sent, router]);

    const send = (action: Action) => {
        if (number === null) return;
        const sent_in = action === 'give' ? give_state : state;
        start(async () => {
            try {
                // Only what's in a box that's shown
                const reply = action === 'give' ? note : action === 'retry' && plan?.retry?.reads ? text : '';
                const result = await unstick(repo, ticket, number, action, reply, action === 'give' ? give?.seen : '');
                set_answer({ result, action, state: sent_in });
                // Sent: a later state starts with empty boxes
                if (result.ok) {
                    set_text('');
                    set_note('');
                }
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
                    action,
                    state: sent_in
                });
            }
        });
    };

    // Nothing to say and nothing done here: no panel
    if (!children && !with_agents && !result) return null;
    const retry = plan?.retry ?? null;
    const long = !!retry?.reads && text.length > max;
    const long_note = note.length > max;
    // Where "Give it to an agent" is offered, why there's no retry goes without saying. Where it
    // isn't (an open PR, say), the plan's reason still says what to do
    const reason = give && !give.reason ? null : (plan?.reason ?? null);
    const acting = number !== null && done_by !== 'retry' && done_by !== 'mine';
    const over = (length: number) => (
        <span className="request-error">
            {length.toLocaleString('en-US')} of {max.toLocaleString('en-US')} characters
        </span>
    );
    return (
        <section
            ref={panel}
            id={PANEL_ID}
            className="card ticket-section stuck"
            aria-label={with_agents ? 'With the agents' : 'Why it’s waiting'}
        >
            {children}
            {/* Gone once taken back: the stored copy it came from is still behind */}
            {with_agents && done_by !== 'mine' && (
                <p>
                    It’s labelled <code>agent</code>: the agents’ to do.
                </p>
            )}
            {result?.ok && (
                <p className="request-sent" role="status">
                    Done: {result.done.join(', ')}. {result.next} The stage follows within a minute or so.
                </p>
            )}
            {give && number !== null && done_by !== 'give' && (
                <form
                    className="stuck-form"
                    onSubmit={e => {
                        e.preventDefault();
                        send('give');
                    }}
                >
                    <h3>Give it to an agent</h3>
                    {give.reason ? (
                        <p className="muted stuck-says">Not from here: {give.reason}</p>
                    ) : (
                        <>
                            {give.lines.length > 0 && (
                                <>
                                    <p>This comes out of the issue’s text:</p>
                                    {give.lines.map((line, i) => (
                                        <blockquote key={i} className="stuck-line">
                                            {line}
                                        </blockquote>
                                    ))}
                                    <p>An agent works on GitHub, without your Mac, browser or accounts.</p>
                                </>
                            )}
                            <textarea
                                aria-label={`A note for the agent on #${number}`}
                                placeholder="A note for the agent, such as what to leave out or do another way. Optional; posted as your comment."
                                rows={3}
                                value={note}
                                onChange={e => set_note(e.target.value)}
                                disabled={pending}
                            />
                            <p className="muted stuck-says">{give.says}</p>
                            <p className="request-line">
                                <button type="submit" disabled={pending || long_note}>
                                    {pending ? 'Working…' : 'Give it to an agent'}
                                </button>
                                {long_note && over(note.length)}
                            </p>
                        </>
                    )}
                </form>
            )}
            {acting && (retry || reason || plan?.mine || chat) && (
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
                    {reason && <p className="muted stuck-says">No retry here: {reason}</p>}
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
                        {long && over(text.length)}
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
