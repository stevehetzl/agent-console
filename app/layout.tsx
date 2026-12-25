import type { Metadata } from 'next';
import { Account } from '@/components/account';
import { Nav } from '@/components/nav';
import { owner_slots } from '@/components/nav-admin';
import { Shell } from '@/components/sidebar';
import { sidebar_script } from '@/lib/sidebar.mjs';
import './globals.css';

export const metadata: Metadata = {
    title: 'agent-console',
    description:
        'Tracing and evaluation of the AI agents that build InvokeDB, with the data stored in InvokeDB.'
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
    return (
        // The inline script marks <html> before hydration (collapsed, #223; the owner's hint,
        // #240), hence the warning's off
        <html lang="en" suppressHydrationWarning>
            <head>
                <script dangerouslySetInnerHTML={{ __html: sidebar_script() }} />
            </head>
            <body>
                <Shell nav={<Nav owner={owner_slots()} />} account={<Account />}>
                    {children}
                </Shell>
            </body>
        </html>
    );
}
