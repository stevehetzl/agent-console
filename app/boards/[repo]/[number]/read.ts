// What a ticket page's layout (the header and section list) and page (the open section, #283)
// both read, once a request.
import 'server-only';
import { cache } from 'react';
import { board_copy, type BoardItem } from '@/lib/data';
import { bridge_url } from '@/lib/plan-stream.mjs';
import { session } from '@/lib/session';
import { find_ticket } from '@/lib/ticket.mjs';

const copy_read = cache(board_copy);

/**
 * The ticket the address names, with the boards' stored copy it came from; `item` is null for
 * anything not in it (a 404). Null when the copy couldn't be read.
 */
export async function read_ticket(repo: string, number: string) {
    let copy: Awaited<ReturnType<typeof board_copy>>;
    try {
        copy = await copy_read();
    } catch {
        return null;
    }
    return { copy, item: find_ticket(copy.rows, repo, number) as BoardItem | null };
}

/**
 * The signed-in owner (or null) and, only for them when there's a bridge to chat with, its
 * address, for "Chat about this" (#226) and the ticket's chats (#229): nobody else is given it.
 */
export async function viewer() {
    const who = await session();
    const address = bridge_url(process.env.NEXT_PUBLIC_BRIDGE_URL);
    return { who, bridge: address && who ? address : null };
}
