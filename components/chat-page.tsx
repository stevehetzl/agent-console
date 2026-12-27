'use client';

// The Chat page (#225, app/chat/page.tsx): the Chat panel's chat full size. The conversations
// opened here are tabs (components/chat-tabs.tsx, shared with a ticket's page, #309), and the
// history button at the right end of the row lists the bridge's conversations, newest activity
// first (components/chat-history.tsx, #243). The tabs (lib/chat-tabs.mjs) are remembered
// in this browser, and the shown one is in the URL (`?c=<id>`), so a reload or a bookmark opens
// it. Everything here talks to the bridge from the browser; no conversation text reaches this
// app's server. A ticket page's "Chat about this" (#226) comes as `?ticket=owner/name#123`: a new
// tab with the reference in its box; a Library document's (#228) as `?doc=<path>` (and
// `?repo=<name>` outside the workspace, #273), the box holding `<repo>/<path>`. Next keeps a left
// page hidden: shown again, it keeps its tabs, so each chat's box and screenshots are as they
// were (#295).
import { useCallback, useEffect, useState } from 'react';
import { type BridgeStatus } from '@/components/agent-chat';
import { ChatHistory, type Listed } from '@/components/chat-history';
import { ChatTabs, make_key, useChatTabs, type Tabs } from '@/components/chat-tabs';
import { parse_conversation_list } from '@/lib/agent-chat.mjs';
import {
    CHAT_TABS_KEY,
    chat_href,
    linked_tabs,
    newest_first,
    parse_tabs,
    save_tabs,
    with_titles
} from '@/lib/chat-tabs.mjs';

const STATUS_WORDS: Record<BridgeStatus, string> = {
    checking: 'Connecting to the Mac mini…',
    online: 'Claude on the Mac mini',
    offline: 'Mac mini unreachable',
    refused: 'Not allowed from this device'
};

// Browser storage can be missing or refuse (private windows): the tabs then last until a reload
function load(): string | null {
    try {
        return window.localStorage.getItem(CHAT_TABS_KEY);
    } catch {
        return null;
    }
}
function save(value: string) {
    try {
        window.localStorage.setItem(CHAT_TABS_KEY, value);
    } catch {}
}

export function ChatPage({ bridge }: { bridge: string }) {
    const [list, setList] = useState<Listed[] | null>(null);
    // When the list was read: its "5 min ago" counts from then
    const [listedAt, setListedAt] = useState(0);
    const [listError, setListError] = useState('');
    const [status, setStatus] = useState<BridgeStatus>('checking');

    const load_list = useCallback(async () => {
        try {
            const r = await fetch(`${bridge}/conversations`);
            if (!r.ok) throw new Error(`the bridge answered ${r.status}`);
            setList(parse_conversation_list(await r.json()) as Listed[]);
            setListedAt(Date.now());
            setListError('');
        } catch (err) {
            setListError(
                err instanceof TypeError
                    ? 'Couldn’t reach the bridge for the conversations.'
                    : err instanceof Error
                      ? err.message
                      : String(err)
            );
        }
    }, [bridge]);

    // The tabs are read from this browser and the URL after hydration
    const tabs = useChatTabs(load_list);
    const { state, setState, shownId, named, kept } = tabs;

    useEffect(() => {
        // Read now, not in the frame: coming back to a preserved page (cacheComponents), the
        // effect below runs before the frame and rewrites the URL to the old tab's
        const params = new URLSearchParams(window.location.search);
        // "Chat about this" (#226 `?ticket=`, #228 `?doc=`) opens a new chat with the reference
        // in its box
        const named = {
            c: params.get('c'),
            ticket: params.get('ticket'),
            doc: params.get('doc'),
            repo: params.get('repo')
        };
        const frame = requestAnimationFrame(() => {
            const saved = load();
            const keep = kept();
            // Shown again (#295), the page has its tabs: reading the saved ones would start every
            // chat afresh
            setState(s => linked_tabs(s ?? (parse_tabs(saved, make_key) as Tabs), named, make_key, keep) as Tabs);
            void load_list();
        });
        return () => cancelAnimationFrame(frame);
    }, [load_list, kept, setState]);

    // Remember the tabs, and keep the shown conversation in the URL
    useEffect(() => {
        if (state) save(save_tabs(state));
    }, [state]);
    useEffect(() => {
        if (!state) return;
        const href = chat_href(shownId);
        if (window.location.pathname + window.location.search !== href) window.history.replaceState(null, '', href);
    }, [state, shownId]);

    const sorted = list ? (newest_first(with_titles(list, named)) as Listed[]) : null;
    return (
        <div className="chat-page">
            <div className="chat-head">
                <h1>Chat</h1>
                <span className="agent-sub">
                    <span className={`agent-dot ${status}`} aria-hidden="true" />
                    {STATUS_WORDS[status]}
                </span>
            </div>
            <ChatTabs
                tabs={tabs}
                bridge={bridge}
                list={list}
                onStatus={setStatus}
                menu={
                    <ChatHistory
                        open={tabs.menuOpen}
                        onOpen={tabs.show_menu}
                        list={sorted}
                        error={listError}
                        listedAt={listedAt}
                        current={shownId}
                        onChoose={tabs.open}
                    />
                }
            />
        </div>
    );
}
