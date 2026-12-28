import type { Metadata } from 'next';
import { Account } from '@/components/account';
import { Nav } from '@/components/nav';
import { owner_slots } from '@/components/nav-admin';
import { Shell } from '@/components/sidebar';
import { ThemeSync } from '@/components/theme';
import { DEFAULT_THEME, size_script, theme_script } from '@/lib/appearance.mjs';
import { sidebar_script } from '@/lib/sidebar.mjs';
import './globals.css';

export const metadata: Metadata = {
    title: 'agent-console',
    description:
        'Tracing and evaluation of the AI agents that build InvokeDB, with the data stored in InvokeDB.'
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
    return (
        // The inline scripts mark <html> before hydration (collapsed, #223; the owner's hint,
        // #240; a saved theme, #384, and size, #385), hence the warning's off
        <html lang="en" data-theme={DEFAULT_THEME} suppressHydrationWarning>
            <head>
                <script dangerouslySetInnerHTML={{ __html: sidebar_script() }} />
                <script dangerouslySetInnerHTML={{ __html: theme_script() }} />
                <script dangerouslySetInnerHTML={{ __html: size_script() }} />
            </head>
            <body>
                <ThemeSync />
                <Shell nav={<Nav owner={owner_slots()} />} account={<Account />}>
                    {children}
                </Shell>
            </body>
        </html>
    );
}
