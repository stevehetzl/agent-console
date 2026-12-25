'use server';

// The chat's tickets (#226): the Server Actions behind the Agent panel's and the Chat page's `#`
// picker, "Working with" row and ticket links. Both check the session themselves and read only
// InvokeDB's stored copy of the boards with the read-only key (never GitHub, never a write).
// The rules are lib/agent-chat.mjs's.
import { chat_repo_list, chat_ticket_list } from '@/lib/agent-chat.mjs';
import { board_copy_rows } from '@/lib/data';
import { session } from '@/lib/session';

export interface ChatTicket {
    repo: string;
    number: number;
    title: string;
    board: string;
    kind: string;
    open: boolean;
}

export type ChatRepos = { ok: true; repos: string[] } | { ok: false; error: string };
export type ChatTickets = { ok: true; tickets: ChatTicket[] } | { ok: false; error: string };

const OWNER_ONLY = 'Only the owner can see the tickets here.';
const UNREAD = 'Couldn’t read the boards just now.';

/** The repos on Work (the "Working with" choices, and which references link to a ticket page). */
export async function chat_repos(): Promise<ChatRepos> {
    if (!(await session())) return { ok: false, error: OWNER_ONLY };
    try {
        return { ok: true, repos: chat_repo_list(await board_copy_rows()) };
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
