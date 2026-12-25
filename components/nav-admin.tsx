import { connection } from 'next/server';
import { Suspense } from 'react';
import { ForgetOwner, OwnerLink } from '@/components/nav';
import { SESSION_SECONDS } from '@/lib/auth.mjs';
import { session, sign_in_config } from '@/lib/session';
import { SECTIONS } from '@/lib/sidebar.mjs';

/**
 * The nav's owner slots (#112, #225, #228), one per owner-only section, so each sits in its own
 * place among the public ones (#240): its link for the signed-in owner, nothing for anyone else
 * or when sign-in isn't set up. Only links go to the client, never the session. /chat, /library
 * and /admin check `session()` themselves; this only hides the links.
 */
export function owner_slots() {
    return Object.fromEntries(
        SECTIONS.filter(s => s.owner).map(s => [s.key, <NavOwner key={s.key} section={s.key} />])
    );
}

/**
 * Until the server has answered, a blank row holds the link's place, shown only where the
 * browser has the owner's hint (globals.css), so the other links don't move.
 */
function NavOwner({ section }: { section: string }) {
    return (
        <Suspense fallback={<span className="side-link side-reserve" aria-hidden="true" />}>
            <CurrentNavOwner section={section} />
        </Suspense>
    );
}

async function CurrentNavOwner({ section }: { section: string }) {
    await connection();
    const owner = sign_in_config() ? await session() : null;
    return owner ? <OwnerLink section={section} hint_seconds={SESSION_SECONDS} /> : <ForgetOwner />;
}
