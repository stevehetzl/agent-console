import type { Metadata } from 'next';
import { SettingsPanes } from '@/components/settings-panes';
import { SizeChoice, ThemeChoice } from '@/components/theme';

export const metadata: Metadata = { title: 'Settings · agent-console' };

/**
 * Settings' first pane, Appearance. Public and static: every choice belongs to the browser, so it
 * has no sign-in, read or write. Another setting of how the console looks goes here too.
 */
export default function SettingsPage() {
    return (
        <SettingsPanes open="appearance" note="Kept in this browser, and applied at once.">
            <section className="card" aria-labelledby="appearance">
                <h2 id="appearance" className="section-title">
                    Appearance
                </h2>
                <ThemeChoice />
                <SizeChoice />
            </section>
        </SettingsPanes>
    );
}
