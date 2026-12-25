import { connection } from 'next/server';
import { Suspense } from 'react';
import { OwnerLinks } from '@/components/nav';
import { session, sign_in_config } from '@/lib/session';

/**
 * The nav's owner slot (#112, #225, #228): the Chat, Library and Admin links for the signed-in
 * owner, nothing for anyone else or when sign-in isn't set up. Only links go to the client,
 * never the session. /chat, /library and /admin check `session()` themselves; this only hides
 * the links.
 */
export function NavAdmin() {
    return (
        <Suspense fallback={null}>
            <CurrentNavAdmin />
        </Suspense>
    );
}

async function CurrentNavAdmin() {
    await connection();
    if (!sign_in_config()) return null;
    return (await session()) ? <OwnerLinks /> : null;
}
