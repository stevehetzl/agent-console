'use client';

// Past conversations (#243), at the right end of a tab row (components/chat-tabs.tsx): a button,
// a clock on the Chat page and "Past chats" on a ticket's (#309), opening the conversations (as
// given, newest activity first) as a menu under it. ↑ / ↓, Home and End move, Enter picks; it
// closes on a choice, Esc or a click outside.
import { useEffect, useId, useRef, type KeyboardEvent } from 'react';
import { useDismiss } from '@/components/use-dismiss';
import { conversation_when } from '@/lib/agent-chat.mjs';

export interface Listed {
    id: string;
    title: string;
    updated_at: string;
    messages: number;
}

export function ChatHistory({
    open,
    onOpen,
    list,
    error,
    listedAt,
    current,
    onChoose,
    label
}: {
    open: boolean;
    onOpen: (open: boolean) => void;
    /** Null until read */
    list: Listed[] | null;
    error: string;
    /** When the list was read: its "5 min ago" counts from then */
    listedAt: number;
    /** The shown tab's conversation */
    current: string | null;
    onChoose: (id: string) => void;
    /** The button's words and the menu's name; without one, a clock */
    label?: string;
}) {
    const name = label ?? 'Past conversations';
    const id = useId();
    const button = useRef<HTMLButtonElement | null>(null);
    const menu = useRef<HTMLDivElement | null>(null);

    const items = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
    const back = () => {
        onOpen(false);
        button.current?.focus();
    };
    useDismiss(open, [button, menu], () => onOpen(false), back);

    // Opens on the shown conversation, else the newest (once the list is there)
    const read = list !== null;
    useEffect(() => {
        if (!open || !read) return;
        const all = items();
        (all.find(i => i.getAttribute('aria-current')) ?? all[0])?.focus();
    }, [open, read]);

    function on_key(e: KeyboardEvent) {
        const all = items();
        const at = all.indexOf(document.activeElement as HTMLButtonElement);
        let to: number;
        if (e.key === 'ArrowDown') to = (at + 1) % all.length;
        else if (e.key === 'ArrowUp') to = (at <= 0 ? all.length : at) - 1;
        else if (e.key === 'Home') to = 0;
        else if (e.key === 'End') to = all.length - 1;
        else return;
        e.preventDefault();
        all[to]?.focus();
    }

    return (
        <>
            <button
                ref={button}
                type="button"
                className={`chat-history-button${label ? ' words' : ''}`}
                aria-label={name}
                title={name}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-controls={open ? id : undefined}
                onClick={() => onOpen(!open)}
            >
                {label ? (
                    <>
                        {label}
                        <span aria-hidden="true">▾</span>
                    </>
                ) : (
                    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
                        <path
                            d="M2.8 5.5A5.7 5.7 0 1 1 2.3 8M2.5 2.5v3.2h3.2M8 5v3.2l2.2 1.3"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                        />
                    </svg>
                )}
            </button>
            {open && (
                <div ref={menu} className="chat-history agent-list" onKeyDown={on_key}>
                    {error && <p className="plan-error">{error}</p>}
                    {!list && !error && <p className="empty">Loading…</p>}
                    {list && !list.length && <p className="empty">No conversations yet.</p>}
                    <ul id={id} role="menu" aria-label={name}>
                        {(list ?? []).map(c => (
                            <li key={c.id} role="none">
                                <button
                                    type="button"
                                    role="menuitem"
                                    className={`agent-list-item${c.id === current ? ' current' : ''}`}
                                    aria-current={c.id === current ? 'true' : undefined}
                                    onClick={() => {
                                        onChoose(c.id);
                                        back();
                                    }}
                                >
                                    <span className="agent-list-name">{c.title}</span>
                                    <span className="agent-list-meta">
                                        {conversation_when(c.updated_at, listedAt)} · {c.messages} message
                                        {c.messages === 1 ? '' : 's'}
                                    </span>
                                </button>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </>
    );
}
