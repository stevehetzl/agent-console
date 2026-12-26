import { connection, NextResponse } from 'next/server';
import { session } from '@/lib/session';
import { home_path } from '@/lib/sidebar.mjs';

/**
 * `/`, the console's home (#267): Chat for the signed-in owner, Evals for everyone else. Decided
 * here from `session()`, never from the sidebar's hint cookie. The redirect is temporary and
 * never stored, so no browser or CDN hands one visitor's answer to another.
 */
export async function GET(request: Request) {
    await connection(); // never prerendered: who is asking is read per request
    const res = NextResponse.redirect(new URL(home_path(await session()), request.url), 307);
    res.headers.set('Cache-Control', 'private, no-store');
    return res;
}
