'use client';

// A ticket page's Chats (#229), for the owner: the conversations that mention the ticket. The
// section shows the newest one itself (#292), the Chat panel's chat (components/agent-chat.tsx),
// with a dropdown for the others. The browser reads them from the bridge on the Mac mini
// (GET /conversations); they never reach this app's server. The list is read once for the page
// (#283), for both the section and its count in the section list, whichever section is open.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AgentChat, type TurnLock } from '@/components/agent-chat';
import { conversation_when } from '@/lib/agent-chat.mjs';
import { chat_href, shown_chat, ticket_chats } from '@/lib/chat-tabs.mjs';
import { TICKET_KEY, shared_turn } from '@/lib/turn-lock.mjs';

interface Read {
    ticket: string;
    /** When it was read: its "5 min ago" counts from then */
    at: number;
    /** Null when the bridge couldn't be read */
    chats: ReturnType<typeof ticket_chats> | null;
}

/** Null until the bridge has answered, and always for a viewer without one. */
const Chats = createContext<Read | null>(null);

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

    useEffect(() => {
        if (!bridge) return;
        let live = true;
        const c = new AbortController();
        const timer = setTimeout(() => c.abort(), 8000);
        fetch(`${bridge}/conversations`, { signal: c.signal })
            .then(async r => {
                if (!r.ok) throw new Error(`the bridge answered ${r.status}`);
                const chats = ticket_chats(await r.json(), ticket);
                if (live) setRead({ ticket, at: Date.now(), chats });
            })
            .catch(() => {
                if (live) setRead({ ticket, at: Date.now(), chats: null });
            })
            .finally(() => clearTimeout(timer));
        return () => {
            live = false;
            clearTimeout(timer);
            c.abort();
        };
    }, [bridge, ticket]);

    return <Chats.Provider value={read?.ticket === ticket ? read : null}>{children}</Chats.Provider>;
}

/** ` (n)` once the bridge has answered; nothing before that, or when it can't be reached. */
export function TicketChatsCount() {
    const chats = useContext(Chats)?.chats;
    return chats ? ` (${chats.length})` : null;
}

/** The Chats section. `about` is this ticket's "Chat about this", where /new goes. */
export function TicketChats({ bridge, about }: { bridge: string; about: string }) {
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
            ) : !chats.length ? (
                <p className="muted">No chat mentions this ticket yet.</p>
            ) : (
                <ShownChat chats={chats} at={read.at} bridge={bridge} about={about} />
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

/** One of the ticket's chats (of at least one), live, and how to pick another. */
function ShownChat({
    chats,
    at,
    bridge,
    about
}: {
    chats: NonNullable<Read['chats']>;
    at: number;
    bridge: string;
    about: string;
}) {
    const router = useRouter();
    const [chosen, setChosen] = useState<string | null>(null);
    const [running, setRunning] = useState(false);
    const picker = useRef<HTMLSelectElement | null>(null);
    const chat = shown_chat(chats, chosen) as (typeof chats)[number];
    // Kept once shown, so a list read again with a newer chat doesn't switch it
    if (chat.id !== chosen) setChosen(chat.id);
    const facts = (c: (typeof chats)[number]) =>
        `${conversation_when(c.updated_at, at)} · ${c.messages} message${c.messages === 1 ? '' : 's'}`;

    function choose(id: string) {
        // Not answering (the dropdown is disabled then), so anything it has there is waiting
        const waiting = shared_turn.busy().includes(TICKET_KEY);
        if (waiting && !window.confirm('This chat has a message waiting to send. Switch and drop it?')) return;
        setChosen(id);
    }

    return (
        <>
            <div className="ticket-convo-head">
                {chats.length > 1 ? (
                    <label className="ticket-convo-pick">
                        Chat
                        <select ref={picker} value={chat.id} disabled={running} onChange={e => choose(e.target.value)}>
                            {chats.map(c => (
                                <option key={c.id} value={c.id}>
                                    {c.title} · {facts(c)}
                                </option>
                            ))}
                        </select>
                    </label>
                ) : (
                    <p className="ticket-convo-title">
                        {chat.title} <span className="muted">{facts(chat)}</span>
                    </p>
                )}
                {running ? (
                    <span
                        className="agent-open-chat muted"
                        title="Leaving now would stop Claude’s reply; the link comes back when it ends"
                    >
                        Open in Chat after this reply
                    </span>
                ) : (
                    <Link className="agent-open-chat" href={chat_href(chat.id)}>
                        Open in Chat
                    </Link>
                )}
            </div>
            <div className="ticket-convo agent-body">
                {/* Its own for each chat; ticket links open a new tab, so they don't stop a reply */}
                <AgentChat
                    key={chat.id}
                    bridge={bridge}
                    initial={chat.id}
                    lock={TICKET_LOCK}
                    onRunning={setRunning}
                    onNew={() => router.push(about)}
                    onResume={() => (picker.current ? picker.current.focus() : router.push('/chat'))}
                    ticketsInNewTab
                />
            </div>
        </>
    );
}
