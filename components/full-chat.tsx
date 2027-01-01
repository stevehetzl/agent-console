'use client';

// Full chat (full/README.md): the gate's own page, from the owner's Mac mini, in a frame. The console
// can't read it or type in it, and tells it only the theme, the size and what "Chat about this" named.
// All the frame says back is how many chats run, how many wait and whether its side pane is open; the list of what runs (FullRunning) is a
// small frame of its own, which says how tall it is and that a chat was picked, not which. There is
// one frame, the Chat panel's (components/agent-panel.tsx), and it moves into the Chat page while that
// shows (lib/chat-place.mjs), so both have the same tabs, the same chat and the same unsent text. A ticket's
// Chats has a frame of its own, with only the chats about that ticket, so the panel works beside it.
import { useRouter } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { DEFAULT_SIZE, DEFAULT_THEME, SIZE_ATTR, THEME_ATTR } from '@/lib/appearance.mjs';
import { shared_frame } from '@/lib/chat-place.mjs';
import { full_src, is_there, read_counts, read_pane, read_running, shared_about } from '@/lib/full-chat.mjs';

/** The theme and the size change on Settings, in another tab too (ThemeSync). */
function subscribe(fn: () => void) {
    const watcher = new MutationObserver(fn);
    watcher.observe(document.documentElement, { attributeFilter: [THEME_ATTR, SIZE_ATTR] });
    return () => watcher.disconnect();
}
const theme = () => document.documentElement.getAttribute(THEME_ATTR) ?? DEFAULT_THEME;
const size_now = () => document.documentElement.getAttribute(SIZE_ATTR) ?? DEFAULT_SIZE;

// Chrome asks before a public page may reach the tailnet, and a frame only by this
const ALLOW = 'local-network-access; clipboard-write';

export type Counts = ReturnType<typeof read_counts>;

/** `onCounts`: how many chats run on the mini, null while that isn't known. */
export function FullFrame({ url, onCounts }: { url: string; onCounts: (counts: Counts) => void }) {
    const shown = useSyncExternalStore(subscribe, theme, () => null);
    const size = useSyncExternalStore(subscribe, size_now, () => DEFAULT_SIZE);
    const src = shown ? full_src(url, shown, undefined, '', size) : undefined;
    const about =useSyncExternalStore(shared_about.subscribe, shared_about.read, () => null);
    const { on_page: onPage, loads, moves } = useSyncExternalStore(shared_frame.subscribe, shared_frame.read, shared_frame.initial);
    const frame = useRef<HTMLIFrameElement>(null);
    // Which of the frame's loads is done: after some moves it loads again
    const [done, setDone] = useState(-1);
    const loaded = done === loads;
    const [pane, setPane] = useState(false);

    useEffect(() => {
        const heard = (e: MessageEvent) => {
            if (e.origin !== url || e.source !== frame.current?.contentWindow) return;
            const open = read_pane(e.data);
            if (open === null) onCounts(read_counts(e.data));
            else setPane(open);
        };
        window.addEventListener('message', heard);
        return () => window.removeEventListener('message', heard);
    }, [url, onCounts]);

    // On the Chat page an open pane gets the window's whole width (app/globals.css). Only a style changes, so the
    // frame isn't loaded again
    useLayoutEffect(() => {
        if (!pane || !onPage) return;
        const root = document.documentElement;
        root.toggleAttribute('data-chat-pane', true);
        return () => root.removeAttribute('data-chat-pane');
    }, [pane, onPage]);

    // Only what's after the `#` changes, so the frame isn't loaded again, and `replace` adds no step to
    // Back. Its page takes it out of its address, so the same ticket can be named twice. Only once it's
    // where that is to show (`is_there`)
    useEffect(() => {
        if (!about || !loaded || !src) return;
        if (!is_there(about, onPage ? 'page' : 'panel')) return;
        frame.current?.contentWindow?.location.replace(`${src}#${about.hash}`);
        shared_about.put(null);
    }, [about, onPage, moves, loaded, src]);

    return (
        src && (
            <iframe
                ref={frame}
                className="full-chat"
                title="Claude on the Mac mini"
                src={src}
                onLoad={() => {
                    setDone(shared_frame.read().loads);
                    // A new page starts with it closed
                    setPane(false);
                }}
                allow={ALLOW}
            />
        )
    );
}

/** Settings' Chat pane: a page of the gate's own in a frame, as the console can't set anything on the mini. */
export function FullSettings({ url }: { url: string }) {
    const shown = useSyncExternalStore(subscribe, theme, () => null);
    return (
        shown && (
            <iframe
                className="settings-frame"
                title="Chat settings on the Mac mini"
                src={full_src(url, shown, undefined, 'settings')}
                allow="local-network-access"
            />
        )
    );
}

/** The list of what runs, for the dropdown of the header's count (components/agent-running.tsx). */
export function FullRunning({ url, onSaid }: { url: string; onSaid: (said: 'open' | 'close' | 'left') => void }) {
    const shown = useSyncExternalStore(subscribe, theme, () => null);
    const frame = useRef<HTMLIFrameElement>(null);
    const [height, setHeight] = useState<number>();

    useEffect(() => {
        const heard = (e: MessageEvent) => {
            if (e.origin !== url || e.source !== frame.current?.contentWindow) return;
            const said = read_running(e.data);
            if (typeof said === 'number') setHeight(said);
            else if (said) onSaid(said);
        };
        window.addEventListener('message', heard);
        return () => window.removeEventListener('message', heard);
    }, [url, onSaid]);

    return (
        shown && (
            <iframe
                ref={frame}
                title="Running on the Mac mini"
                src={full_src(url, shown, undefined, 'running')}
                allow="local-network-access"
                style={{ height }}
            />
        )
    );
}

/** The Chat page: the frame's place while it shows. */
export function FullChat() {
    const slot = useRef<HTMLDivElement | null>(null);
    // Next keeps a left page, hidden: a layout effect's cleanup gives the frame back before that
    useLayoutEffect(() => (slot.current ? shared_frame.visit(slot.current) : undefined), []);
    return (
        <div className="chat-page">
            <div className="chat-head">
                <h1>Chat</h1>
            </div>
            <div className="chat-slot" ref={slot} />
        </div>
    );
}

/** A ticket's Chats section: a frame of its own, with only the chats about `ticket` (`owner/name#12`). */
export function FullTicketChats({ url, ticket }: { url: string; ticket: string }) {
    const shown = useSyncExternalStore(subscribe, theme, () => null);
    const size = useSyncExternalStore(subscribe, size_now, () => DEFAULT_SIZE);
    return (
        <section className="ticket-section ticket-chats" aria-label="Chats">
            <h2 className="section-title">Chats</h2>
            <div className="chat-slot">
                {shown && (
                    <iframe className="full-chat" title={`Chats about ${ticket}`} src={full_src(url, shown, ticket, '', size)} allow={ALLOW} />
                )}
            </div>
        </section>
    );
}

/** An address that names a ticket or a document: hands it over and goes on to the one Chat page. */
export function OpenAbout({ about }: { about: string }) {
    const router = useRouter();
    useEffect(() => {
        shared_about.put({ hash: about, at: 'page' });
        router.replace('/chat');
    }, [about, router]);
    return <p className="empty">Loading…</p>;
}
