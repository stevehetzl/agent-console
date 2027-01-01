import { connection } from 'next/server';
import { Suspense } from 'react';
import { session } from '@/lib/session';

/**
 * The lock at the end of a `locked` section's row (#504), for anyone but the signed-in owner. It
 * streams in after the row and takes no room from it, so nothing moves. It guards nothing: /chat
 * and /library check `session()` themselves.
 */
export function NavLock() {
    return (
        <Suspense fallback={null}>
            <Lock />
        </Suspense>
    );
}

async function Lock() {
    await connection();
    if (await session()) return null;
    return (
        <svg
            className="side-lock"
            width="12"
            height="12"
            viewBox="0 0 12 12"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            role="img"
            aria-label="(owner only)"
        >
            <rect x="2" y="5.5" width="8" height="5" rx="1" />
            <path d="M4 5.5V3.7a2 2 0 0 1 4 0v1.8" />
        </svg>
    );
}
