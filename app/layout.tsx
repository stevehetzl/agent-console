import type { Metadata } from 'next';
import { Account } from '@/components/account';
import { Nav } from '@/components/nav';
import { NavAdmin } from '@/components/nav-admin';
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
        // The inline script marks <html> collapsed before hydration (#223), hence the warning's off
        <html lang="en" suppressHydrationWarning>
            <head>
                <script dangerouslySetInnerHTML={{ __html: sidebar_script() }} />
            </head>
            <body>
                <Shell nav={<Nav admin={<NavAdmin />} />} account={<Account />}>
                    {children}
                </Shell>
            </body>
        </html>
    );
}
