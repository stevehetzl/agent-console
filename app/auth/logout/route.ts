import { NextResponse } from 'next/server';
import { SESSION_COOKIE } from '@/lib/auth.mjs';
import { OWNER_COOKIE } from '@/lib/sidebar.mjs';

/** Sign out (#38): clear the session cookie and go home. */
export async function POST(request: Request) {
    const res = NextResponse.redirect(new URL('/', request.url), 303);
    res.cookies.delete({ name: SESSION_COOKIE, path: '/' });
    res.cookies.delete({ name: OWNER_COOKIE, path: '/' }); // the sidebar's hint (#240)
    return res;
}
