'use client';

// What the chats on a page share of Work (#226): the repos (read once when a chat first shows)
// and the tickets for the `#` menu (read when a menu first opens, again after TICKETS_FRESH_MS),
// so the Chat page's tabs and the Agent panel ask the server once between them. Both come from
// lib/chat-actions.ts, which checks the owner's session.
import { chat_repos, chat_tickets, type ChatRepos, type ChatTickets } from '@/lib/chat-actions';

const TICKETS_FRESH_MS = 2 * 60_000;

let repos: Promise<ChatRepos> | null = null;
let tickets: { at: number; read: Promise<ChatTickets> } | null = null;

const failed = (err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) });

export function load_repos(): Promise<ChatRepos> {
    if (!repos) {
        repos = chat_repos().catch(failed);
        // A failed read is tried again next time
        void repos.then(r => {
            if (!r.ok) repos = null;
        });
    }
    return repos;
}

export function load_tickets(): Promise<ChatTickets> {
    const now = Date.now();
    if (!tickets || now - tickets.at > TICKETS_FRESH_MS) {
        const read = chat_tickets().catch(failed);
        tickets = { at: now, read };
        void read.then(r => {
            if (!r.ok && tickets?.read === read) tickets = null;
        });
    }
    return tickets.read;
}
