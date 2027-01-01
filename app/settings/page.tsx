import type { Metadata } from 'next';
import Link from 'next/link';
import { SizeChoice, ThemeChoice } from '@/components/theme';

export const metadata: Metadata = { title: 'Settings · agent-console' };

/**
 * Settings (#384): a list of panes beside the open one, laid out like a ticket page's sections.
 * Public and static: every choice belongs to the browser, so there's no sign-in, read or write.
 * The one pane is Appearance; another setting of how the console looks goes there too.
 */
export default function SettingsPage() {
    return (
        <>
            <h1>Settings</h1>
            <p className="page-note">Kept in this browser, and applied at once.</p>
            <div className="ticket-box">
                <div className="ticket-body">
                    <nav className="ticket-nav" aria-label="Settings panes">
                        <Link href="/settings" aria-current="page">
                            Appearance
                        </Link>
                    </nav>
                    <section className="card" aria-labelledby="appearance">
                        <h2 id="appearance" className="section-title">
                            Appearance
                        </h2>
                        <ThemeChoice />
                        <SizeChoice />
                    </section>
                </div>
            </div>
        </>
    );
}
