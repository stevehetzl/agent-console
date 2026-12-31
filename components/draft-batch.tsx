'use client';

// One reply's draft issues (#44, #45, #125): editable cards, each with a checkbox (leave it out)
// and two buttons, Create (without `agent`) and Create and Assign Agent (with it), and, below
// them, Create all and Create all and Assign Agent. Drafts are filed one at a time in the order shown, each in its own repo, by
// the Server Action (lib/issue-actions.ts), which checks the session and the repo itself. A
// failure shows on its card and doesn't stop the rest; a retry skips the ones created. A body's
// `#draft-N` (the Nth draft here) becomes the real `owner/name#number` once that one exists. A
// draft waits only for those on its "Blocked by" or "After" lines; any other mention of one not
// created yet becomes its title in quotes (`fill_refs`, lib/issue-create.mjs).
// Assign Agent is offered only where the draft's repo has an agent queue (#462, `queues`): Create
// all and Assign Agent files the other drafts without `agent`.
// A long body is folded to its first lines behind "More…" (#350, `DraftBody`, its rules
// lib/draft-fold.mjs), so a card never scrolls inside the conversation until it's opened.
// A created draft stays shown as created in this browser after a reload (#130): each create is
// saved in localStorage (lib/draft-created.mjs), keyed by the conversation, the draft's repo and
// its original title, with the filled body so later drafts' links still resolve. On another
// device the buttons show again, and Create returns "Already filed" for the same day.
//
// Each issue filed (or found already filed) is also sent to the bridge from the browser (#317),
// which links it to the conversation, so the ticket's Chats lists it; what this browser remembers
// goes again when the conversation is opened (`link_remembered`). Nothing waits for it, and a
// failure shows nowhere.
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { create_issue, type CreateResult } from '@/lib/issue-actions';
import { fill_refs, to_create } from '@/lib/issue-create.mjs';
import { has_agent_queue } from '@/lib/projects.mjs';
import { fold_state, scroll_to_keep } from '@/lib/draft-fold.mjs';
import {
    CREATED_KEY,
    created_refs,
    find_created,
    parse_created,
    save_created,
    send_created
} from '@/lib/draft-created.mjs';

export interface Draft {
    repo: string | null;
    title: string;
    labels: string[];
    body: string;
}

interface Created {
    repo: string;
    number: number;
    url: string;
    existing: boolean;
}

interface Card {
    title: string;
    body: string;
    include: boolean;
    created: Created | null;
    error: string | null;
}

type Saved = ReturnType<typeof parse_created>;

function load_created(): Saved {
    try {
        return parse_created(window.localStorage.getItem(CREATED_KEY));
    } catch {
        return [];
    }
}

/** Sends the bridge the tickets this browser remembers filing from a conversation (#317). */
export function link_remembered(bridge: string, conversation: string) {
    void send_created(bridge, conversation, created_refs(load_created(), conversation));
}

/** Remembers a created draft of this conversation in this browser (nothing without an id). */
function remember_created(conversation: string | null, draft: Draft, created: Created, body: string) {
    if (!conversation) return;
    try {
        const list = save_created(load_created(), conversation, draft.repo, draft.title, created, body);
        window.localStorage.setItem(CREATED_KEY, JSON.stringify(list));
    } catch {}
}

export function DraftBatch({
    bridge,
    drafts,
    queues,
    conversationId
}: {
    bridge: string;
    drafts: Draft[];
    /** The repos with an agent queue; null when unknown (every repo then counts as having one) */
    queues: Set<string> | null;
    conversationId: string | null;
}) {
    const [cards, setCards] = useState<Card[]>(() => {
        const saved = conversationId ? load_created() : [];
        return drafts.map(d => {
            const s = find_created(saved, conversationId, d.repo, d.title);
            return {
                title: d.title,
                body: s ? s.body : d.body,
                include: true,
                created: s ? { repo: s.repo, number: s.number, url: s.url, existing: s.existing } : null,
                error: null
            };
        });
    });
    const [busy, setBusy] = useState<number | null>(null);
    // Whether the run in progress adds `agent`, so only the clicked button says "Creating…"
    const [busyAgent, setBusyAgent] = useState(false);
    const can_assign = (i: number) => has_agent_queue(queues, drafts[i].repo);

    const set = (i: number, patch: Partial<Card>) =>
        setCards(all => all.map((c, j) => (j === i ? { ...c, ...patch } : c)));

    // Files the cards at `which`, in order, with the latest state (`list`) so a later draft's
    // links see the numbers of those created just before it
    async function run(which: number[], all_agent: boolean) {
        if (busy !== null) return;
        setBusyAgent(all_agent);
        const list = cards.map(c => ({ ...c }));
        for (const i of which) {
            const c = list[i];
            setBusy(i);
            const filled = fill_refs(list, i);
            const body = filled.body ?? c.body;
            let result: CreateResult;
            if (!filled.ok) {
                result = { ok: false, error: filled.error ?? 'Not allowed.' };
            } else {
                try {
                    result = await create_issue({
                        repo: drafts[i].repo,
                        title: c.title,
                        body,
                        labels: drafts[i].labels,
                        agent: all_agent && can_assign(i)
                    });
                } catch {
                    result = { ok: false, error: 'Couldn’t reach the console. Try again.' };
                }
            }
            let patch: Partial<Card>;
            if (result.ok) {
                const created = { repo: result.repo, number: result.number, url: result.url, existing: result.existing };
                remember_created(conversationId, drafts[i], created, body);
                void send_created(bridge, conversationId, [`${created.repo}#${created.number}`]);
                patch = { created, body, error: null };
            } else {
                patch = { error: result.error };
            }
            Object.assign(c, patch);
            set(i, patch);
        }
        setBusy(null);
    }

    const pending = to_create(cards);
    const done = cards.filter(c => c.created).length;

    return (
        <div className="plan-drafts">
            {drafts.map((d, i) => (
                <DraftCard
                    key={i}
                    n={i + 1}
                    draft={d}
                    card={cards[i]}
                    busy={busy === i}
                    assign={can_assign(i)}
                    locked={busy !== null}
                    multi={drafts.length > 1}
                    onChange={patch => set(i, patch)}
                    busyAgent={busyAgent}
                    onCreate={agent => run([i], agent)}
                />
            ))}
            {drafts.length > 1 && (
                <div className="draft-batch-bar">
                    <button
                        type="button"
                        onClick={() => run(pending, false)}
                        disabled={busy !== null || !pending.length}
                    >
                        Create all
                    </button>
                    {drafts.some((_, i) => can_assign(i)) && (
                        <button
                            type="button"
                            onClick={() => run(pending, true)}
                            disabled={busy !== null || !pending.some(can_assign)}
                        >
                            Create all and Assign Agent
                        </button>
                    )}
                    <span className="muted">
                        {done ? `${done} of ${drafts.length} created` : `${pending.length} of ${drafts.length} checked`}
                    </span>
                </div>
            )}
        </div>
    );
}

function DraftCard({
    n,
    draft,
    card,
    busy,
    assign,
    busyAgent,
    locked,
    multi,
    onChange,
    onCreate
}: {
    n: number;
    draft: Draft;
    card: Card;
    busy: boolean;
    /** Whether "Create and Assign Agent" is offered */
    assign: boolean;
    busyAgent: boolean;
    locked: boolean;
    multi: boolean;
    onChange: (patch: Partial<Card>) => void;
    onCreate: (agent: boolean) => void;
}) {
    const [editing, setEditing] = useState(false);
    // Kept here, not in the body, so Edit and Done leave the card folded or open as it was
    const [open, setOpen] = useState(false);
    const created = card.created;
    return (
        <article className={`card draft${multi && !card.include && !created ? ' left-out' : ''}`}>
            <div className="draft-head">
                {multi && !created && (
                    <label className="draft-check">
                        <input
                            type="checkbox"
                            checked={card.include}
                            disabled={locked}
                            onChange={e => onChange({ include: e.target.checked })}
                        />
                        <span className="muted">#draft-{n}</span>
                    </label>
                )}
                <span className="muted num">{draft.repo || 'repo not given'}</span>
                {draft.labels.map(l => (
                    <span key={l} className="label">
                        {l}
                    </span>
                ))}
                {!created && (
                    <button
                        type="button"
                        className="link-button"
                        onClick={() => setEditing(!editing)}
                        disabled={locked}
                    >
                        {editing ? 'Done' : 'Edit'}
                    </button>
                )}
            </div>
            {editing && !created ? (
                <>
                    <input
                        className="draft-title-input"
                        value={card.title}
                        onChange={e => onChange({ title: e.target.value })}
                        aria-label="Title"
                    />
                    <textarea
                        className="draft-body-input"
                        value={card.body}
                        onChange={e => onChange({ body: e.target.value })}
                        rows={10}
                        aria-label="Body"
                    />
                </>
            ) : (
                <>
                    <h3 className="draft-title">{card.title}</h3>
                    <DraftBody title={card.title} body={card.body} open={open} onToggle={() => setOpen(!open)} />
                </>
            )}
            <div className="draft-actions">
                {created ? (
                    <a href={created.url} target="_blank" rel="noreferrer">
                        {created.existing ? 'Already filed' : 'Created'}: {created.repo}#{created.number}
                    </a>
                ) : (
                    <>
                        <button type="button" onClick={() => onCreate(false)} disabled={locked || !draft.repo}>
                            {busy && !busyAgent ? 'Creating…' : 'Create'}
                        </button>
                        {assign && (
                            <button type="button" onClick={() => onCreate(true)} disabled={locked || !draft.repo}>
                                {busy && busyAgent ? 'Creating…' : 'Create and Assign Agent'}
                            </button>
                        )}
                    </>
                )}
            </div>
            {card.error && !created && <p className="plan-error">{card.error}</p>}
        </article>
    );
}

/**
 * A card's body (#350): folded to its first lines, with "More…" under it when there's more;
 * open, the whole of it, scrolling only past the conversation's visible height. Whether it fits
 * goes by the card's width, so it's measured again as the box changes size, a hidden one once
 * it shows.
 */
function DraftBody({
    title,
    body,
    open,
    onToggle
}: {
    title: string;
    body: string;
    open: boolean;
    onToggle: () => void;
}) {
    const id = useId();
    const text = useRef<HTMLPreElement>(null);
    const button = useRef<HTMLButtonElement>(null);
    // Set by "Less", so the card is brought back into view once it has folded
    const folding = useRef(false);
    // Cut until measured: the chat scrolls to its newest message before the button could be
    // added, while one taken away leaves it at the bottom
    const [fold, setFold] = useState({ cut: true, scrolls: false });

    useLayoutEffect(() => {
        const el = text.current;
        if (!el) return;
        const measure = () => {
            // A hidden box (another tab's) has nothing to measure
            if (!el.getClientRects().length) return;
            const next = fold_state({
                open,
                scroll_height: el.scrollHeight,
                client_height: el.clientHeight,
                line_height: parseFloat(getComputedStyle(el).lineHeight)
            });
            setFold(f => (f.cut === next.cut && f.scrolls === next.scrolls ? f : next));
        };
        // Folded, it shows its first lines, however far it was scrolled while open
        if (!open) el.scrollTop = 0;
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, [open, body]);

    useLayoutEffect(() => {
        if (open || !folding.current) return;
        folding.current = false;
        const card = button.current?.closest('.draft');
        // Only the conversation scrolls: not the page or the panel round it
        const view = button.current?.closest('.plan-turns');
        if (!button.current || !card || !view) return;
        view.scrollTop += scroll_to_keep(
            view.getBoundingClientRect(),
            card.getBoundingClientRect(),
            button.current.getBoundingClientRect()
        );
    }, [open]);

    return (
        <>
            <pre
                ref={text}
                id={id}
                className="draft-body"
                data-open={open || undefined}
                // An open body that scrolls takes the keyboard's focus, to scroll it
                tabIndex={fold.scrolls ? 0 : undefined}
                role={fold.scrolls ? 'group' : undefined}
                aria-label={fold.scrolls ? `Body of ${title}` : undefined}
            >
                {body}
            </pre>
            {fold.cut && (
                <button
                    ref={button}
                    type="button"
                    className="link-button draft-more"
                    aria-expanded={open}
                    aria-controls={id}
                    onClick={() => {
                        folding.current = open;
                        onToggle();
                    }}
                >
                    {open ? 'Less' : 'More…'}
                </button>
            )}
        </>
    );
}
