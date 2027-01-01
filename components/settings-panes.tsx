import Link from 'next/link';
import type { ReactNode } from 'react';

/**
 * Settings (#384): a list of panes beside the open one, laid out like a ticket page's sections.
 * `note` says where the pane's choices are kept. Chat (#489) is listed for everyone (#504);
 * its page shows a visitor the setting, off.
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
                        <Link href="/settings/chat" aria-current={open === 'chat' ? 'page' : undefined}>
                            Chat
                        </Link>
                    </nav>
                    {children}
                </div>
            </div>
        </>
    );
}
