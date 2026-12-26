'use client';

// A ticket page's Chats (#229), for the owner: the conversations that mention the ticket, newest
// first, each opening in Chat. The browser reads them from the bridge on the Mac mini
// (GET /conversations); they never reach this app's server. They're read once for the page
// (#283), for both the section and its count in the section list, whichever section is open.
import Link from 'next/link';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { conversation_when } from '@/lib/agent-chat.mjs';
import { chat_href, ticket_chats } from '@/lib/chat-tabs.mjs';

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

export function TicketChats() {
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
                <ul className="ticket-chats">
                    {chats.map(chat => (
                        <li key={chat.id}>
                            <Link href={chat_href(chat.id)}>{chat.title}</Link>
                            <span className="muted">
                                {conversation_when(chat.updated_at, read.at)} · {chat.messages} message
                                {chat.messages === 1 ? '' : 's'}
                            </span>
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}
