import type { Metadata } from 'next';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { FullChat, OpenAbout } from '@/components/full-chat';
import { about_hash, full_url } from '@/lib/full-chat.mjs';
import { session } from '@/lib/session';

export const metadata: Metadata = { title: 'Chat · agent-console' };

/**
 * Chat (#225), for the owner only: Full chat (full/README.md) full size, in the one frame it shares with the Chat
 * panel. The page checks `session()` itself; anyone else gets a card and never the frame's address. What is said
 * goes between the browser and the Mac mini; this server only renders the frame.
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
    if (!full) {
        return (
            <>
                <h1>Chat</h1>
                <div className="card empty">
                    Full chat’s address isn’t set (<code>FULL_CHAT_URL</code>), so there’s no chat here. See{' '}
                    <code>full/README.md</code>.
                </div>
            </>
        );
    }
    const about = about_hash(await searchParams);
    return about ? <OpenAbout about={about} /> : <FullChat />;
}
