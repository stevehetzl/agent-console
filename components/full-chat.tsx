'use client';

// Full chat (full/README.md): the gate's own page, from the owner's Mac mini, in a frame. The console
// can't read it or type in it, and tells it only the theme, what "Chat about this" named and to show what runs.
// All the frame says back is how many chats run and how many wait. There is
// one frame, the Chat panel's (components/agent-panel.tsx), and it moves into the Chat page while that
// shows, or a ticket's Chats (lib/chat-place.mjs), so all have the same tabs, the same chat and the same unsent text.
import { useRouter } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { DEFAULT_THEME, THEME_ATTR } from '@/lib/appearance.mjs';
import { shared_frame } from '@/lib/chat-place.mjs';
import { RUNNING, full_src, read_counts, shared_about } from '@/lib/full-chat.mjs';

/** The theme changes on Settings, in another tab too (ThemeSync). */
function subscribe(fn: () => void) {
    const watcher = new MutationObserver(fn);
    watcher.observe(document.documentElement, { attributeFilter: [THEME_ATTR] });
    return () => watcher.disconnect();
}
const theme = () => document.documentElement.getAttribute(THEME_ATTR) ?? DEFAULT_THEME;

export type Counts = ReturnType<typeof read_counts>;

/** `onCounts`: how many chats run on the mini, null while that isn't known. */
export function FullFrame({ url, onCounts }: { url: string; onCounts: (counts: Counts) => void }) {
    const shown = useSyncExternalStore(subscribe, theme, () => null);
    const about = useSyncExternalStore(shared_about.subscribe, shared_about.read, () => null);
    const { on_page: onPage, loads, moves } = useSyncExternalStore(shared_frame.subscribe, shared_frame.read, shared_frame.initial);
    const frame = useRef<HTMLIFrameElement>(null);
    // Which of the frame's loads is done: after some moves it loads again
    const [done, setDone] = useState(-1);
    const loaded = done === loads;

    useEffect(() => {
        const heard = (e: MessageEvent) => {
            if (e.origin === url && e.source === frame.current?.contentWindow) onCounts(read_counts(e.data));
        };
        window.addEventListener('message', heard);
        return () => window.removeEventListener('message', heard);
    }, [url, onCounts]);

    // Only what's after the `#` changes, so the frame isn't loaded again, and `replace` adds no step to
    // Back. Its page takes it out of its address, so the same ticket can be named twice. Only once it's
    // on the page that named it: in Safari the move there loads it again
    useEffect(() => {
        if (!about || !loaded || !shown || (!onPage && about !== RUNNING)) return;
        // What a link named waits for the Chat page itself (its address comes first); a ticket's Chats names its own
        if (about !== RUNNING && !about.includes('chats=') && !frame.current?.closest('.chat-page')) return;
        frame.current?.contentWindow?.location.replace(`${full_src(url, shown)}#${about}`);
        shared_about.put(null);
    }, [about, onPage, moves, loaded, shown, url]);

    return (
        shown && (
            <iframe
                ref={frame}
                className="full-chat"
                title="Claude on the Mac mini"
                src={full_src(url, shown)}
                onLoad={() => setDone(shared_frame.read().loads)}
                // Chrome asks before a public page may reach the tailnet, and a frame only by this
                allow="local-network-access; clipboard-write"
            />
        )
    );
}

/** The Chat page: the frame's place while it shows. */
export function FullChat() {
    const slot = useRef<HTMLDivElement | null>(null);
    // Next keeps a left page, hidden: a layout effect's cleanup gives the frame back before that
    useLayoutEffect(() => (slot.current ? shared_frame.visit(slot.current, null) : undefined), []);
    return (
        <div className="chat-page">
            <div className="chat-head">
                <h1>Chat</h1>
            </div>
            <div className="chat-slot" ref={slot} />
        </div>
    );
}

/** A ticket's Chats section: the same frame, on the newest chat about `ticket` (`owner/name#12`) or a new one. */
export function FullTicketChats({ ticket }: { ticket: string }) {
    const slot = useRef<HTMLDivElement | null>(null);
    useLayoutEffect(() => {
        if (!slot.current) return;
        const about = new URLSearchParams({ ticket, chats: '1' }).toString();
        shared_about.put(about);
        const leave = shared_frame.visit(slot.current, null);
        return () => {
            // Left before the frame was told: the Chat page mustn't open it later
            if (shared_about.read() === about) shared_about.put(null);
            leave();
        };
    }, [ticket]);
    return (
        <section className="ticket-section ticket-chats" aria-label="Chats">
            <h2>Chats</h2>
            <div className="chat-slot" ref={slot} />
        </section>
    );
}

/** An address that names a ticket or a document: hands it over and goes on to the one Chat page. */
export function OpenAbout({ about }: { about: string }) {
    const router = useRouter();
    useEffect(() => {
        shared_about.put(about);
        router.replace('/chat');
    }, [about, router]);
    return <p className="empty">Loading…</p>;
}
