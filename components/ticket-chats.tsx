'use client';

// A ticket page's Chats (#229), for the owner: the conversations that mention the ticket, or
// filed it from a draft (#317). The
// section is the Chat page's tabs (components/chat-tabs.tsx, #309), starting with the newest
// chat (with none, a new one), and "Past chats" at the right end of the row lists the others. A
// new chat's first message names the ticket (#297). The tabs aren't saved or put in the URL. The
// browser reads the conversations from the bridge on the Mac mini (GET /conversations); they
// never reach this app's server. The list is read once for the page (#283), for both the section
// and its count in the section list, whichever section is open, and again as the section's tabs
// start a conversation or end a turn.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChatHistory } from '@/components/chat-history';
import { ChatTabs, make_key, useChatTabs, type Tabs } from '@/components/chat-tabs';
import { ticket_chats, ticket_tabs, with_titles } from '@/lib/chat-tabs.mjs';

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
                // A later read that fails keeps the list there is, and so the tabs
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

/**
 * The Chats section of the ticket `ticket` (`owner/name#123`), in the repo `repo`. No card round
 * it, so the chat is one box on the page's background, as on the Chat page.
 */
export function TicketChats({ bridge, repo, ticket }: { bridge: string; repo: string; ticket: string }) {
    const read = useContext(Chats);
    const chats = read?.chats;
    return (
        <section className="ticket-section ticket-chats" aria-label="Chats">
            <h2>
                Chats
                <TicketChatsCount />
            </h2>
            {!read ? (
                <p className="muted">Asking the bridge…</p>
            ) : !chats ? (
                <p className="muted">Couldn’t reach the bridge for the chats. Is this device on Tailscale?</p>
            ) : (
                <TabbedChats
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

/** The section's tabs. They start from the list as first read, and never switch by themselves. */
function TabbedChats({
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
    const tabs = useChatTabs(reload, () => ticket_tabs(chats, make_key) as Tabs);
    return (
        <ChatTabs
            tabs={tabs}
            bridge={bridge}
            list={chats}
            about={ticket}
            newWorking={[repo]}
            noMenu={chats.length ? undefined : 'This ticket has no past chats yet.'}
            menu={
                chats.length > 0 && (
                    <ChatHistory
                        label="Past chats"
                        open={tabs.menuOpen}
                        onOpen={tabs.show_menu}
                        list={with_titles(chats, tabs.named)}
                        error=""
                        listedAt={at}
                        current={tabs.shownId}
                        onChoose={tabs.open}
                    />
                )
            }
        />
    );
}
