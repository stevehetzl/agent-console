import { connection, NextResponse } from 'next/server';
import { HOME } from '@/lib/sidebar.mjs';

/**
 * `/`, the console's home (#267): Chat, for everyone since #504. The redirect is temporary and
 * never stored, so a browser doesn't hold on to it if home moves again.
 */
export async function GET(request: Request) {
    await connection(); // never prerendered: the address is the request's own
    const res = NextResponse.redirect(new URL(HOME, request.url), 307);
    res.headers.set('Cache-Control', 'private, no-store');
    return res;
}
