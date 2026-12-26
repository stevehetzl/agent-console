// What a ticket page's layout (the header and section list) and page (the open section, #283)
// both read, once a request.
import 'server-only';
import { cache } from 'react';
import { board_copy, projects, type BoardItem, type Project } from '@/lib/data';
import { bridge_url } from '@/lib/plan-stream.mjs';
import { session } from '@/lib/session';
import { find_ticket, project_of_repo, ticket_sections } from '@/lib/ticket.mjs';

const copy_read = cache(board_copy);
const projects_read = cache(projects);

/**
 * A ticket's project (null when its repo isn't one, or the projects can't be read) and the
 * sections this viewer has on it: one rule for the layout's list and the page's open section,
 * so the two agree.
 */
export async function read_sections(repo: string, chats: boolean) {
    let project: Project | null = null;
    let unreadable = false;
    try {
        project = project_of_repo(await projects_read(), repo) as Project | null;
    } catch {
        unreadable = true;
    }
    return { project, sections: ticket_sections({ project: !!project, unreadable, chats }) };
}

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
