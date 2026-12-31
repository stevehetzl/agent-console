'use server';

// The chat's tickets (#226): the Server Actions behind the Agent panel's and the Chat page's `#`
// picker, projects dropdown (#243) and ticket links. Both check the session themselves and read only
// InvokeDB's stored copy of the boards and the projects with the read-only key (never GitHub, never a write).
// The rules are lib/agent-chat.mjs's.
import { chat_repo_list, chat_ticket_list, chat_ticket_pages } from '@/lib/agent-chat.mjs';
import { agent_queues, board_copy_rows } from '@/lib/data';
import { session } from '@/lib/session';

export interface ChatTicket {
    repo: string;
    number: number;
    title: string;
    board: string;
    kind: string;
    open: boolean;
}

/** `queues`: the repos with an agent queue (#462, `agent_queues`) */
export type ChatRepos =
    | { ok: true; repos: string[]; pages: Record<string, string>; queues: string[] | null }
    | { ok: false; error: string };
export type ChatTickets = { ok: true; tickets: ChatTicket[] } | { ok: false; error: string };

const OWNER_ONLY = 'Only the owner can see the tickets here.';
const UNREAD = 'Couldn’t read the boards just now.';

/** The repos on Work (the projects dropdown's choices) and which references have a ticket page. */
export async function chat_repos(): Promise<ChatRepos> {
    if (!(await session())) return { ok: false, error: OWNER_ONLY };
    try {
        const [rows, queues] = await Promise.all([board_copy_rows(), agent_queues()]);
        return { ok: true, repos: chat_repo_list(rows), pages: chat_ticket_pages(rows), queues: queues && [...queues] };
    } catch {
        return { ok: false, error: UNREAD };
    }
}

/** The tickets the `#` menu offers: open ones, then the recently finished, never the sandbox's. */
export async function chat_tickets(): Promise<ChatTickets> {
    if (!(await session())) return { ok: false, error: OWNER_ONLY };
    try {
        return { ok: true, tickets: chat_ticket_list(await board_copy_rows()) as ChatTicket[] };
    } catch {
        return { ok: false, error: UNREAD };
    }
}
