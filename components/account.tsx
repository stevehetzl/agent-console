import { connection } from 'next/server';
import { Suspense } from 'react';
import { AccountMenu } from '@/components/account-menu';
import { AgentPanel } from '@/components/agent-panel';
import { full_url } from '@/lib/full-chat.mjs';
import { bridge_url } from '@/lib/plan-stream.mjs';
import { session, sign_in_config } from '@/lib/session';

/**
 * The header's right side (#38, #71): "Sign in" for everyone; for the owner, the Chat button
 * (#63, when Full chat's or the bridge's address is set) and the login as a menu holding Sign out (Admin is
 * in the nav, `components/nav-admin.tsx`, #112). Nothing at all when sign-in isn't set up. Only the login is rendered, never the token. The browser talks
 * to the bridge on the Mac mini; this server never does.
 */
export function Account() {
    return (
        <Suspense fallback={null}>
            <CurrentAccount />
        </Suspense>
    );
}

async function CurrentAccount() {
    await connection();
    if (!sign_in_config()) return null;
    const who = await session();
    if (!who) {
        return (
            // A route handler, not a page: a plain link, so it isn't prefetched
            <a className="account" href="/auth/login">
                Sign in
            </a>
        );
    }
    const bridge = bridge_url(process.env.NEXT_PUBLIC_BRIDGE_URL);
    const full = full_url(process.env.FULL_CHAT_URL);
    return (
        <div className="account">
            {(full || bridge) && <AgentPanel bridge={bridge} full={full} />}
            <AccountMenu login={who.login} />
        </div>
    );
}
