'use client';

// A ticket page's Chats (#229), for the owner: the conversations that mention the ticket. The
// section shows the newest one itself (#292), the Chat panel's chat (components/agent-chat.tsx),
// with a dropdown for the others. A new chat starts here too (#297): the empty one when there's
// none yet, else "New chat" or /new, its first message naming the ticket. The browser reads them
// from the bridge on the Mac mini (GET /conversations); they never reach this app's server. The
// list is read once for the page (#283), for both the section and its count in the section list,
// whichever section is open, and again as the section's chat starts and ends a turn.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AgentChat, type TurnLock, type Unsent } from '@/components/agent-chat';
import { conversation_when } from '@/lib/agent-chat.mjs';
import { chat_href, shown_chat, ticket_chats, ticket_picker } from '@/lib/chat-tabs.mjs';
import { TICKET_KEY, shared_turn } from '@/lib/turn-lock.mjs';

interface Read {
    ticket: string;
    /** When it was read: its "5 min ago" counts from then */
    at: number;
    /** Null when the bridge couldn't be read */
    chats: ReturnType<typeof ticket_chats> | null;
}

/** Null until the bridge has answered, and always for a viewer without one. */
const Chats = createContext<(Read & { reload: () => void }) | null>(null);

/** Reads the ticket's chats for what's inside; without a bridge it asks nothing. */
export function TicketChatsRead({
    bridge,
    ticket,
    children
}: {
    bridge: string | null;
    ticket: string;
    children: ReactNode;
}) {
    const [read, setRead] = useState<Read | null>(null);
    // Only the newest read counts: an earlier one answering late changes nothing
    const latest = useRef(0);

    const reload = useCallback(() => {
        if (!bridge) return;
        const mine = ++latest.current;
        const c = new AbortController();
        const timer = setTimeout(() => c.abort(), 8000);
        fetch(`${bridge}/conversations`, { signal: c.signal })
            .then(async r => {
                if (!r.ok) throw new Error(`the bridge answered ${r.status}`);
                const chats = ticket_chats(await r.json(), ticket);
                if (mine === latest.current) setRead({ ticket, at: Date.now(), chats });
            })
            .catch(() => {
                if (mine !== latest.current) return;
                // A later read that fails keeps the list there is, and so the chat shown
                setRead(was => (was?.ticket === ticket && was.chats ? was : { ticket, at: Date.now(), chats: null }));
            })
            .finally(() => clearTimeout(timer));
    }, [bridge, ticket]);

    useEffect(() => reload(), [reload]);

    const value = useMemo(() => (read?.ticket === ticket ? { ...read, reload } : null), [read, ticket, reload]);
    return <Chats.Provider value={value}>{children}</Chats.Provider>;
}

/** ` (n)` once the bridge has answered; nothing before that, or when it can't be reached. */
export function TicketChatsCount() {
    const chats = useContext(Chats)?.chats;
    return chats ? ` (${chats.length})` : null;
}

/** The Chats section of the ticket `ticket` (`owner/name#123`), in the repo `repo`. */
export function TicketChats({ bridge, repo, ticket }: { bridge: string; repo: string; ticket: string }) {
    const read = useContext(Chats);
    const chats = read?.chats;
    return (
        <section className="card ticket-section" aria-label="Chats">
            <h2>
                Chats
                <TicketChatsCount />
            </h2>
            {!read ? (
                <p className="muted">Asking the bridge…</p>
            ) : !chats ? (
                <p className="muted">Couldn’t reach the bridge for the chats. Is this device on Tailscale?</p>
            ) : (
                <ShownChat
                    chats={chats}
                    at={read.at}
                    reload={read.reload}
                    bridge={bridge}
                    repo={repo}
                    ticket={ticket}
                />
            )}
        </section>
    );
}

// The turn it shares with the Chat panel and the Chat page's tabs (lib/turn-lock.mjs)
const TICKET_LOCK: TurnLock = {
    claim: start => shared_turn.claim(TICKET_KEY, start),
    release: () => shared_turn.release(TICKET_KEY),
    drop: () => shared_turn.drop(TICKET_KEY),
    on_free: fn => shared_turn.on_free(fn)
};

/** The section's chat, live: one of the ticket's or a new one, and how to pick another. */
function ShownChat({
    chats,
    at,
    reload,
    bridge,
    repo,
    ticket
}: {
    chats: NonNullable<Read['chats']>;
    at: number;
    reload: () => void;
    bridge: string;
    repo: string;
    ticket: string;
}) {
    const router = useRouter();
    // The newest at first (with none, a new chat), then what's chosen here: a list read again
    // never switches it. `key` and `initial` stay as a new chat gets its conversation's `id`
    const [shown, setShown] = useState(() => {
        const id: string | null = shown_chat(chats, null)?.id ?? null;
        return { key: 0, initial: id, id, focus: false };
    });
    const shownId = useRef(shown.id);
    const unsent = useRef<Unsent>(null);
    const [running, setRunning] = useState(false);
    const answering = useRef(false);
    const picker = useRef<HTMLSelectElement | null>(null);
    const { chat, value, options, pick } = ticket_picker(chats, shown.id);
    const facts = (c: (typeof chats)[number]) =>
        `${conversation_when(c.updated_at, at)} · ${c.messages} message${c.messages === 1 ? '' : 's'}`;

    const on_conversation = useCallback(
        (id: string | null) => {
            if (id === shownId.current) return;
            shownId.current = id;
            setShown(s => ({ ...s, id }));
            // A new conversation is saved as its first turn starts: list and count it
            if (id) reload();
        },
        [reload]
    );
    const on_running = useCallback(
        (now: boolean) => {
            // A turn ended: the conversation's title, time and count changed
            if (answering.current && !now) reload();
            answering.current = now;
            setRunning(now);
        },
        [reload]
    );
    const on_unsent = useCallback((what: Unsent) => {
        unsent.current = what;
    }, []);

    /** Shows another chat (null: a new one), asking first if something would be dropped. */
    function show(id: string | null, focus: boolean, lost: Unsent) {
        const what = lost === 'waiting' ? 'a message waiting to send' : lost ? 'a message you haven’t sent' : null;
        if (what && !window.confirm(`This chat has ${what}. Switch and drop it?`)) return;
        unsent.current = null;
        shownId.current = id;
        setShown(s => ({ key: s.key + 1, initial: id, id, focus }));
    }
    // /new: the box held only the command, but a message can be waiting or screenshots attached
    function start_new(lost?: Unsent) {
        if (answering.current) return 'Claude is still answering here. Start a new chat when the reply ends.';
        show(null, true, lost ?? null);
    }
    // /resume: to the dropdown, or to Chat when there's no other chat to pick
    function resume(lost?: Unsent) {
        if (answering.current) return 'Claude is still answering here. Pick another chat when the reply ends.';
        if (picker.current) return picker.current.focus();
        const ask = 'This chat has a message waiting to send. Leave and drop it?';
        if (lost === 'waiting' && !window.confirm(ask)) return;
        router.push('/chat');
    }

    return (
        <>
            {(pick || shown.id) && (
                <div className="ticket-convo-head">
                    {pick ? (
                        <label className="ticket-convo-pick">
                            Chat
                            <select
                                ref={picker}
                                value={value}
                                disabled={running}
                                // With one chat the dropdown goes once it's picked, so the box
                                // takes the focus
                                onChange={e => show(e.target.value, chats.length === 1, unsent.current)}
                            >
                                {options.map(c => (
                                    <option key={c?.id ?? ''} value={c?.id ?? ''}>
                                        {c ? `${c.title} · ${facts(c)}` : 'New chat'}
                                    </option>
                                ))}
                            </select>
                        </label>
                    ) : (
                        <p className="ticket-convo-title">
                            {chat ? (
                                <>
                                    {chat.title} <span className="muted">{facts(chat)}</span>
                                </>
                            ) : (
                                'New chat'
                            )}
                        </p>
                    )}
                    {shown.id && (
                        <span className="ticket-convo-actions">
                            <button type="button" disabled={running} onClick={() => show(null, true, unsent.current)}>
                                New chat
                            </button>
                            {running ? (
                                <span
                                    className="agent-open-chat muted"
                                    title="Leaving now would stop Claude’s reply; the link comes back when it ends"
                                >
                                    Open in Chat after this reply
                                </span>
                            ) : (
                                <Link className="agent-open-chat" href={chat_href(shown.id)}>
                                    Open in Chat
                                </Link>
                            )}
                        </span>
                    )}
                </div>
            )}
            <div className="ticket-convo agent-body">
                {/* Its own for each chat; ticket links open a new tab, so they don't stop a reply */}
                <AgentChat
                    key={shown.key}
                    bridge={bridge}
                    initial={shown.initial}
                    about={ticket}
                    working={shown.initial ? undefined : [repo]}
                    focus={shown.focus}
                    lock={TICKET_LOCK}
                    onConversation={on_conversation}
                    onRunning={on_running}
                    onUnsent={on_unsent}
                    onTitle={reload}
                    onNew={start_new}
                    onResume={resume}
                    ticketsInNewTab
                />
            </div>
        </>
    );
}
