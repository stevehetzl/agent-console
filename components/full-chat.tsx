'use client';

// Full chat (full/README.md) on the Chat page: the gate's own page, from the owner's Mac mini, in a
// frame. The console can't read it or type in it, and tells it only the theme and what "Chat about
// this" named.
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { DEFAULT_THEME, THEME_ATTR } from '@/lib/appearance.mjs';
import { full_src, shared_about } from '@/lib/full-chat.mjs';

/** The theme changes on Settings, in another tab too (ThemeSync). */
function subscribe(fn: () => void) {
    const watcher = new MutationObserver(fn);
    watcher.observe(document.documentElement, { attributeFilter: [THEME_ATTR] });
    return () => watcher.disconnect();
}
const theme = () => document.documentElement.getAttribute(THEME_ATTR) ?? DEFAULT_THEME;

export function FullChat({ url }: { url: string }) {
    const shown = useSyncExternalStore(subscribe, theme, () => null);
    const about = useSyncExternalStore(shared_about.subscribe, shared_about.read, () => null);
    const frame = useRef<HTMLIFrameElement>(null);
    const [loaded, setLoaded] = useState(false);

    // Only what's after the `#` changes, so the frame isn't loaded again, and `replace` adds no step to
    // Back. Its page takes it out of its address, so the same ticket can be named twice
    useEffect(() => {
        if (!about || !loaded || !shown) return;
        frame.current?.contentWindow?.location.replace(`${full_src(url, shown)}#${about}`);
        shared_about.put(null);
    }, [about, loaded, shown, url]);

    return (
        <div className="chat-page">
            <div className="chat-head">
                <h1>Chat</h1>
            </div>
            {shown && (
                <iframe
                    ref={frame}
                    className="full-chat"
                    title="Claude on the Mac mini"
                    src={full_src(url, shown)}
                    onLoad={() => setLoaded(true)}
                    // Chrome asks before a public page may reach the tailnet, and a frame only by this
                    allow="local-network-access; clipboard-write"
                />
            )}
        </div>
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
