import type { Metadata } from 'next';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { ChatPage } from '@/components/chat-page';
import { FullChat, OpenAbout } from '@/components/full-chat';
import { about_hash, full_url, names_old_chat } from '@/lib/full-chat.mjs';
import { bridge_url } from '@/lib/plan-stream.mjs';
import { session } from '@/lib/session';

export const metadata: Metadata = { title: 'Chat · agent-console' };

/**
 * Chat (#225): the Chat panel's chats full size, for the owner only. The page checks `session()`
 * itself; anyone else gets a card and never the bridge's address. The chats are the panel's own
 * (#401, components/chat-page.tsx gives them their place), and the conversations go between
 * the browser and the bridge on the Mac mini; this server only renders the frame.
 *
 * With `FULL_CHAT_URL` set, the page and the panel are Full chat (full/README.md) instead, one frame that
 * moves between them. Only an address that names one of the old chat's things still shows the old chat.
 */
type Props = PageProps<'/chat'>;

export default function Chat({ searchParams }: Props) {
    return (
        <Suspense fallback={<p className="empty">Loading…</p>}>
            <Owner searchParams={searchParams} />
        </Suspense>
    );
}

async function Owner({ searchParams }: Pick<Props, 'searchParams'>) {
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
    const full = full_url(process.env.FULL_CHAT_URL);
    const query = await searchParams;
    if (full && !names_old_chat(query)) {
        const about = about_hash(query);
        return about ? <OpenAbout about={about} /> : <FullChat />;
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
