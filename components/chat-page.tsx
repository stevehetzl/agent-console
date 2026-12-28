'use client';

// The Chat page (#225, app/chat/page.tsx): the Chat panel's chats full size. They are the panel's
// own (#401): one set of tabs, rendered once by the panel (components/agent-panel.tsx), whose
// element moves into this page's slot while it shows and back when it's left (lib/chat-place.mjs),
// so no chat is remounted: a reply goes on, and unsent text, screenshots, files and a waiting
// message stay. Here are only the heading, whether the bridge answers, and the slot.
//
// What the address names is handed to the tabs each time the page shows: `?c=<id>` opens a
// conversation; a ticket page's "Chat about this" (#226) comes as `?ticket=owner/name#123`, a new
// tab with the reference in its box; a Library document's (#228) as `?doc=<path>` (and
// `?repo=<name>` outside the workspace, #273), the box holding `<repo>/<path>`. A plain click on
// either opens the Chat panel instead (#348), so these are for a new browser tab and the like.
// Each is used once: the tabs write the shown conversation back into the address, and coming
// Back to such an address changes nothing (`named_of_visit` in lib/chat-tabs.mjs).
// Next keeps a left page hidden, so the chats leave in the slot's layout effect cleanup.
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { type BridgeStatus } from '@/components/agent-chat';
import { shared_chats } from '@/lib/chat-place.mjs';
import { named_of_visit } from '@/lib/chat-tabs.mjs';

const STATUS_WORDS: Record<BridgeStatus, string> = {
    checking: 'Connecting to the Mac mini…',
    online: 'Claude on the Mac mini',
    offline: 'Mac mini unreachable',
    refused: 'Not allowed from this device'
};

export function ChatPage() {
    const { status } = useSyncExternalStore(shared_chats.subscribe, shared_chats.read, shared_chats.initial);
    const slot = useRef<HTMLDivElement | null>(null);

    // A layout effect: the address is read before anything rewrites it, and the chats are moved
    // out before the page is hidden
    useLayoutEffect(() => {
        if (!slot.current) return;
        const named = named_of_visit(window.location.search, window.history.state, shared_chats.read().visits > 0);
        return shared_chats.visit(slot.current, named);
    }, []);

    return (
        <div className="chat-page">
            <div className="chat-head">
                <h1>Chat</h1>
                <span className="agent-sub">
                    <span className={`agent-dot ${status}`} aria-hidden="true" />
                    {STATUS_WORDS[status]}
                </span>
            </div>
            <div className="chat-slot" ref={slot} />
        </div>
    );
}
