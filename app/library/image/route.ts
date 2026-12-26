import { connection } from 'next/server';
import { projects } from '@/lib/data';
import { image_response } from '@/lib/library.mjs';
import { can_read_library, library_bytes, library_tree } from '@/lib/library-read';
import { session } from '@/lib/session';

/**
 * `/library/image?repo=<name>&path=<path>` (#274): a picture a Library document shows, read from
 * the repo's own tree for the owner alone, never cached, and unable to run anything
 * (lib/library.mjs `image_response`, the one place for its rules).
 */
export async function GET(request: Request) {
    await connection(); // never prerendered: who is asking is read per request
    const params = new URL(request.url).searchParams;
    return image_response(
        { repo: params.get('repo'), path: params.get('path') },
        {
            signed_in: async () => Boolean(await session()),
            can_read: can_read_library,
            projects,
            tree: library_tree,
            bytes: library_bytes
        }
    );
}
