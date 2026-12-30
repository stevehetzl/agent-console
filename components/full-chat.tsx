'use client';

// Full chat (full/README.md) on the Chat page: the gate's own page, from the owner's Mac mini, in a
// frame. The console can't read it or type in it, and tells it only the theme.
import { useSyncExternalStore } from 'react';
import { THEME_ATTR } from '@/lib/appearance.mjs';
import { full_src } from '@/lib/full-chat.mjs';

const DARK = '(prefers-color-scheme: dark)';

function subscribe(fn: () => void) {
    const system = window.matchMedia(DARK);
    system.addEventListener('change', fn);
    return () => system.removeEventListener('change', fn);
}
function theme(): 'dark' | 'light' {
    const chosen = document.documentElement.getAttribute(THEME_ATTR);
    if (chosen === 'light' || chosen === 'dark') return chosen;
    return window.matchMedia(DARK).matches ? 'dark' : 'light';
}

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
