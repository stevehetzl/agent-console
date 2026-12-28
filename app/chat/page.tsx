import type { Metadata } from 'next';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { ChatPage } from '@/components/chat-page';
import { bridge_url } from '@/lib/plan-stream.mjs';
import { session } from '@/lib/session';

export const metadata: Metadata = { title: 'Chat · agent-console' };

/**
 * Chat (#225): the Chat panel's chats full size, for the owner only. The page checks `session()`
 * itself; anyone else gets a card and never the bridge's address. The chats are the panel's own
 * (#401, components/chat-page.tsx gives them their place), and the conversations go between
 * the browser and the bridge on the Mac mini; this server only renders the frame.
 */
export default function Chat() {
    return (
        <Suspense fallback={<p className="empty">Loading…</p>}>
            <Owner />
        </Suspense>
    );
}

async function Owner() {
    await connection();
    const who = await session();
    if (!who) {
        return (
            <>
                <h1>Chat</h1>
                <div className="card empty">Only the owner can see this page. Sign in first.</div>
            </>
        );
    }
    const bridge = bridge_url(process.env.NEXT_PUBLIC_BRIDGE_URL);
    if (!bridge) {
        return (
            <>
                <h1>Chat</h1>
                <div className="card empty">
                    The bridge’s address isn’t set (<code>NEXT_PUBLIC_BRIDGE_URL</code>), so there’s no chat
                    here. See <code>bridge/README.md</code>.
                </div>
            </>
        );
    }
    return <ChatPage />;
}
