import Link from 'next/link';
import { connection } from 'next/server';
import { Suspense, type ReactNode } from 'react';
import { full_url } from '@/lib/full-chat.mjs';
import { session } from '@/lib/session';

/**
 * Settings (#384): a list of panes beside the open one, laid out like a ticket page's sections.
 * `note` says where the pane's choices are kept. Chat (#489) is listed for the owner alone; its
 * page checks that itself.
 */
export function SettingsPanes({ open, note, children }: { open: 'appearance' | 'chat'; note: string; children: ReactNode }) {
    return (
        <>
            <h1>Settings</h1>
            <p className="page-note">{note}</p>
            <div className="ticket-box">
                <div className="ticket-body">
                    <nav className="ticket-nav" aria-label="Settings panes">
                        <Link href="/settings" aria-current={open === 'appearance' ? 'page' : undefined}>
                            Appearance
                        </Link>
                        <Suspense fallback={null}>
                            <ChatLink open={open === 'chat'} />
                        </Suspense>
                    </nav>
                    {children}
                </div>
            </div>
        </>
    );
}

async function ChatLink({ open }: { open: boolean }) {
    await connection();
    if (!full_url(process.env.FULL_CHAT_URL) || !(await session())) return null;
    return (
        <Link href="/settings/chat" aria-current={open ? 'page' : undefined}>
            Chat
        </Link>
    );
}
