'use client';

// The history button of every past conversation (#243): the Chat panel's and page's (#320, one
// set of tabs, #401). The browser reads the bridge's list (GET /conversations) and the menu
// (components/chat-history.tsx) shows it newest activity first; a choice opens its tab. A
// ticket's Chats lists only its own (components/ticket-chats.tsx).
import { useCallback, useState } from 'react';
import { ChatHistory, type Listed } from '@/components/chat-history';
import type { useChatTabs } from '@/components/chat-tabs';
import { parse_conversation_list } from '@/lib/agent-chat.mjs';
import { newest_first, with_titles } from '@/lib/chat-tabs.mjs';

/** The bridge's conversations: null until `load_list` has read them. */
export function useConversationList(bridge: string) {
    const [list, setList] = useState<Listed[] | null>(null);
    // When the list was read: its "5 min ago" counts from then
    const [listedAt, setListedAt] = useState(0);
    const [error, setError] = useState('');

    const load_list = useCallback(async () => {
        try {
            const r = await fetch(`${bridge}/conversations`);
            if (!r.ok) throw new Error(`the bridge answered ${r.status}`);
            setList(parse_conversation_list(await r.json()) as Listed[]);
            setListedAt(Date.now());
            setError('');
        } catch (err) {
            setError(
                err instanceof TypeError
                    ? 'Couldn’t reach the bridge for the conversations.'
                    : err instanceof Error
                      ? err.message
                      : String(err)
            );
        }
    }, [bridge]);

    return { list, listedAt, error, load_list };
}

export function ConversationHistory({
    tabs,
    conversations
}: {
    tabs: ReturnType<typeof useChatTabs>;
    conversations: ReturnType<typeof useConversationList>;
}) {
    const { list, listedAt, error } = conversations;
    return (
        <ChatHistory
            open={tabs.menuOpen}
            onOpen={tabs.show_menu}
            list={list ? (newest_first(with_titles(list, tabs.named)) as Listed[]) : null}
            error={error}
            listedAt={listedAt}
            current={tabs.shownId}
            onChoose={tabs.open}
        />
    );
}
