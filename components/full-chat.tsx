'use client';

// Full chat (full/README.md) on the Chat page: the gate's own page, from the owner's Mac mini, in a
// frame. The console can't read it or type in it, and tells it only the theme.
import { useSyncExternalStore } from 'react';
import { DEFAULT_THEME, THEME_ATTR } from '@/lib/appearance.mjs';
import { full_src } from '@/lib/full-chat.mjs';

/** The theme changes on Settings, in another tab too (ThemeSync). */
function subscribe(fn: () => void) {
    const watcher = new MutationObserver(fn);
    watcher.observe(document.documentElement, { attributeFilter: [THEME_ATTR] });
    return () => watcher.disconnect();
}
const theme = () => document.documentElement.getAttribute(THEME_ATTR) ?? DEFAULT_THEME;

export function FullChat({ url }: { url: string }) {
    const shown = useSyncExternalStore(subscribe, theme, () => null);
    return (
        <div className="chat-page">
            <div className="chat-head">
                <h1>Chat</h1>
            </div>
            {shown && (
                <iframe
                    className="full-chat"
                    title="Claude on the Mac mini"
                    src={full_src(url, shown)}
                    // Chrome asks before a public page may reach the tailnet, and a frame only by this
                    allow="local-network-access; clipboard-write"
                />
            )}
        </div>
    );
}
