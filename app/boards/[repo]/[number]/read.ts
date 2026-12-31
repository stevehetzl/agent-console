// What a ticket page's layout (the header and section list) and page (the open section, #283)
// both read, once a request.
import 'server-only';
import { cache } from 'react';
import { agent_queues, board_copy, projects, type BoardItem, type LivePipeline, type Project } from '@/lib/data';
import { stuck_read } from '@/lib/github-live';
import { agent_of } from '@/lib/pipeline-stage.mjs';
import { full_url } from '@/lib/full-chat.mjs';
import { bridge_url } from '@/lib/plan-stream.mjs';
import { has_agent_queue } from '@/lib/projects.mjs';
import { request_pr } from '@/lib/request-changes.mjs';
import { session } from '@/lib/session';
import { read_stuck, stuck_target, type StuckRead } from '@/lib/stuck.mjs';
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
 * GitHub's side of a stuck ticket (#414), once a request: for the signed-in owner read fresh
 * with their token, with what they can do, so the page shows an action's result at once; for
 * anyone else cached a minute. Null when GitHub can't be read.
 */
const stuck_github = cache(async (repo: string, issue: number | null, pr: number | null) => {
    const who = await session();
    try {
        if (!who) return await stuck_read(repo, issue, pr);
        const { project } = await read_sections(repo, false);
        const ci_workflows = [agent_of(project?.ci_workflow || 'ci')];
        const has_queue = has_agent_queue(await agent_queues(), repo);
        return (await read_stuck({ token: who.token, repo, issue, pr, actions: true, ci_workflows, has_queue })) as StuckRead;
    } catch {
        return null;
    }
});

/**
 * A ticket that looks stuck in the stored copy (`stuck_target`), with what GitHub says now; null,
 * with no GitHub call, for any other.
 */
export async function read_stuck_ticket(item: BoardItem, copy: { rows: BoardItem[]; live: LivePipeline }) {
    if (!stuck_target(item, copy.rows, copy.live)) return null;
    const issue = item.kind === 'issue' ? Number(item.number) : null;
    const pr = request_pr(item, copy.live) as number | null;
    return { issue, pr, read: await stuck_github(item.repo as string, issue, pr) };
}

/**
 * The signed-in owner (or null) and, only for them when there's a bridge to chat with, its
 * address, for "Chat about this" (#226) and the ticket's chats (#229): nobody else is given it. `full`:
 * Full chat takes "Chat about this".
 */
export async function viewer() {
    const who = await session();
    const address = bridge_url(process.env.NEXT_PUBLIC_BRIDGE_URL);
    return { who, bridge: address && who ? address : null, full: !!who && !!full_url(process.env.FULL_CHAT_URL) };
}
