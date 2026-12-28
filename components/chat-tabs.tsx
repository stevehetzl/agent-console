'use client';

// The chat's tabs (#225, #309): the Chat panel's and the Chat page's, which are one set (#401,
// components/agent-panel.tsx), and a ticket's Chats section's (components/ticket-chats.tsx).
// Each tab is its own AgentChat (components/agent-chat.tsx), all kept mounted so switching tabs
// never cuts a reply off; + adds a new chat. Several tabs can answer at once (#400), each marked;
// the turns of every tab are recorded in one place (lib/chat-turns.mjs). What's each set's own:
// where its tabs come from and whether they're remembered, their keys, where ticket links open,
// and the menu of past chats at the right end of the row. The rules are lib/chat-tabs.mjs's.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AgentChat, type BridgeStatus, type ChatTurn } from '@/components/agent-chat';
import {
    active_tab,
    add_tab,
    beside_tab,
    close_tab,
    new_tab,
    open_tab,
    set_tab_id,
    tab_title,
    tab_working
} from '@/lib/chat-tabs.mjs';
import { shared_turns } from '@/lib/chat-turns.mjs';

export interface Tab {
    key: string;
    id: string | null;
    /** "Chat about this" (#226, #228): the box's first text */
    draft?: string;
    /** And the files attached as it starts (#414) */
    files?: { name: string; media_type: string; data: string }[];
    /** The projects a new chat starts with: its ticket's, or copied by /clear, + or /new (#411) */
    working?: string[];
    /** Added by + (#287) or /clear (#367): its box takes the focus */
    focus?: boolean;
    /** Counts up when "Chat about this" shows this chat again (#348): its box takes the focus */
    refocus?: number;
}
export interface Tabs {
    tabs: Tab[];
    active: string;
}
export const make_key = () => Math.random().toString(36).slice(2, 10);

/**
 * A set of tabs and what's done with them. `onChanged`: the conversations changed (a new one, a
 * turn that ended) or their menu opened, so the list is read again. `initial` gives the tabs to
 * start with. `keys` names each new tab, in the shared record of turns too (the panel's say
 * they're the panel's).
 */
export function useChatTabs(onChanged: () => void, initial: () => Tabs, keys: () => string = make_key) {
    const [state, setState] = useState<Tabs | null>(initial);
    // The titles Claude wrote for new conversations, as their events arrived (#270)
    const [named, setNamed] = useState<Record<string, string>>({});
    const on_title = useCallback((id: string, title: string) => setNamed(n => ({ ...n, [id]: title })), []);
    // The tabs Claude is answering in (the panel's too), and the menu of past chats open
    const [answering, setAnswering] = useState<string[]>([]);
    const [menuOpen, setMenuOpen] = useState(false);
    // The tabs whose chat holds something (text, screenshots, messages), as each chat says
    const filled = useRef(new Set<string>());
    const set_filled = useCallback((key: string, has: boolean) => {
        if (has) filled.current.add(key);
        else filled.current.delete(key);
    }, []);
    // The projects ticked in each tab's chat, as each chat says: + and /new copy the shown one's
    const ticked = useRef(new Map<string, string[]>());
    const set_ticked = useCallback((key: string, repos: string[]) => {
        ticked.current.set(key, repos);
    }, []);
    // The tabs a conversation opened from elsewhere never takes (#295, #298): answering or with a
    // message waiting to send, or holding something
    const kept = useCallback(() => [...shared_turns.busy(), ...filled.current], []);

    // The turns of the panel's tabs and a ticket's, in the browser tab's one record
    // (lib/chat-turns.mjs)
    useEffect(() => {
        const frame = requestAnimationFrame(() => setAnswering(shared_turns.answering()));
        const stop = shared_turns.subscribe(setAnswering);
        // A turn ended: its conversation's title and time changed
        const stop_ended = shared_turns.on_end(onChanged);
        return () => {
            cancelAnimationFrame(frame);
            stop();
            stop_ended();
        };
    }, [onChanged]);

    const set_id = useCallback(
        (key: string, id: string | null) => {
            setState(s => (s ? (set_tab_id(s, key, id) as Tabs) : s));
            // A new conversation shows in the list
            if (id) onChanged();
        },
        [onChanged]
    );

    // A past conversation chosen from the menu
    function open(id: string) {
        const keep = kept();
        setState(s => (s ? (open_tab(s, id, keys, keep) as Tabs) : s));
    }
    // The + button: always another new chat, ready to type in
    function add() {
        setState(s => {
            if (!s) return s;
            const next = add_tab(s, keys, ticked.current.get(s.active)) as Tabs;
            return { ...next, tabs: next.tabs.map(t => (t.key === next.active ? { ...t, focus: true } : t)) };
        });
        setMenuOpen(false);
    }
    // /new in a chat: an idle empty chat is reused
    const start_new = useCallback(() => {
        const busy = shared_turns.busy();
        setState(s => (s ? (new_tab(s, keys, busy, ticked.current.get(s.active)) as Tabs) : s));
        setMenuOpen(false);
    }, [keys]);
    // /clear in a chat that is answering or waiting (#367): a new chat beside it
    const clear_busy = useCallback(
        (key: string, working: string[]) => {
            setState(s => (s ? (beside_tab(s, key, working, keys) as Tabs) : s));
            setMenuOpen(false);
        },
        [keys]
    );
    function close(key: string) {
        const message = shared_turns.answering().includes(key)
            ? 'Claude is still answering in this tab. Close it and stop the reply? The conversation stays.'
            : shared_turns.busy().includes(key)
              ? 'This tab has a message waiting to send. Close it and drop the message?'
              : null;
        if (message && !window.confirm(message)) return;
        shared_turns.drop(key);
        filled.current.delete(key);
        ticked.current.delete(key);
        setState(s => (s ? (close_tab(s, key, keys) as Tabs) : s));
    }
    // Opening the menu reads the list again, so its times and counts are current
    const show_menu = useCallback(
        (open: boolean) => {
            setMenuOpen(open);
            if (open) onChanged();
        },
        [onChanged]
    );

    return {
        state,
        setState,
        /** The shown tab's conversation */
        shownId: state ? (active_tab(state).id as string | null) : null,
        named,
        on_title,
        answering,
        menuOpen,
        show_menu,
        set_filled,
        set_ticked,
        set_id,
        kept,
        open,
        add,
        start_new,
        clear_busy,
        close
    };
}

/** The box of tabs: their row, then the shown tab's chat. */
export function ChatTabs({
    tabs,
    bridge,
    list,
    menu,
    noMenu,
    about,
    newWorking,
    onStatus,
    ticketsInNewTab = true,
    moved = 0,
    visits = 0
}: {
    tabs: ReturnType<typeof useChatTabs>;
    bridge: string;
    /** The conversations the tabs take their titles from */
    list: { id: string; title: string }[] | null;
    /** The past chats, at the right end of the row */
    menu: ReactNode;
    /** What `/resume` says when there's no menu to open */
    noMenu?: string;
    /** The ticket (`owner/name#123`) a new chat here is about (#297) */
    about?: string;
    /** The projects a new chat starts with */
    newWorking?: string[];
    onStatus?: (s: BridgeStatus) => void;
    /**
     * Ticket links open in a new browser tab: on a page, leaving it would cut a streaming reply
     * off (#225) or take the chat out of sight. The panel stays across pages, so there they open
     * in place
     */
    ticketsInNewTab?: boolean;
    /** Counts up when the chats show again after being moved (#401), which lost their scroll */
    moved?: number;
    /** Counts the showings of the Chat page (#401): each chat reads its conversation again */
    visits?: number;
}) {
    const { state, setState, named, answering, show_menu } = tabs;
    const panels = useRef<HTMLDivElement | null>(null);

    // A tab shown again, or the chats after a move (#401), opens on its newest message (it may
    // have streamed while hidden)
    const activeKey = state?.active;
    useEffect(() => {
        const turns = panels.current?.querySelector<HTMLElement>(`[data-tab="${activeKey}"] .plan-turns`);
        if (turns) turns.scrollTop = turns.scrollHeight;
        // Its whole tab too (name and ×), when so many are open that the row scrolls. Only then:
        // on a ticket's page the row can be below the window, which mustn't move by itself
        const tab = document.getElementById(`chat-tab-${activeKey}`)?.parentElement;
        const row = tab?.parentElement;
        if (row && row.scrollWidth > row.clientWidth) tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }, [activeKey, moved]);

    // /resume in a chat
    const resume = useCallback(() => {
        if (noMenu) return noMenu;
        show_menu(true);
    }, [noMenu, show_menu]);

    return (
        <section className="chat-main">
            {state && (
                <>
                    <div className="chat-tab-row">
                        <div className="chat-tabs" role="tablist" aria-label="Open conversations">
                            {state.tabs.map(t => {
                                const shown = t.key === state.active;
                                const title = tab_title(t, list, named);
                                return (
                                    <div key={t.key} className={`chat-tab${shown ? ' current' : ''}`}>
                                        <button
                                            type="button"
                                            role="tab"
                                            id={`chat-tab-${t.key}`}
                                            aria-selected={shown}
                                            aria-controls={`chat-panel-${t.key}`}
                                            className="chat-tab-name"
                                            title={title}
                                            onClick={() => setState(s => (s ? { ...s, active: t.key } : s))}
                                        >
                                            {answering.includes(t.key) && (
                                                <span className="chat-tab-busy" role="img" aria-label="Answering" title="Claude is answering here" />
                                            )}
                                            {title}
                                        </button>
                                        <button
                                            type="button"
                                            className="chat-tab-close"
                                            aria-label={`Close ${title}`}
                                            title="Close the tab (the conversation stays)"
                                            onClick={() => tabs.close(t.key)}
                                        >
                                            ×
                                        </button>
                                    </div>
                                );
                            })}
                        </div>
                        <button type="button" className="chat-tab-new" aria-label="New chat" title="New chat" onClick={tabs.add}>
                            +
                        </button>
                        {menu}
                    </div>
                    <div className="chat-panels" ref={panels}>
                        {state.tabs.map(t => (
                            <ChatTab
                                key={t.key}
                                tab={t}
                                shown={t.key === state.active}
                                bridge={bridge}
                                setId={tabs.set_id}
                                setFilled={tabs.set_filled}
                                setTicked={tabs.set_ticked}
                                onTitle={tabs.on_title}
                                onStatus={onStatus}
                                onNew={tabs.start_new}
                                onClearBusy={tabs.clear_busy}
                                onResume={resume}
                                about={about}
                                newWorking={newWorking}
                                ticketsInNewTab={ticketsInNewTab}
                                visits={visits}
                            />
                        ))}
                    </div>
                </>
            )}
        </section>
    );
}

/** One tab's chat: mounted while the tab is open, hidden when another shows. */
function ChatTab({
    tab,
    shown,
    bridge,
    setId,
    setFilled,
    setTicked,
    onTitle,
    onStatus,
    onNew,
    onClearBusy,
    onResume,
    about,
    newWorking,
    ticketsInNewTab,
    visits
}: {
    tab: Tab;
    shown: boolean;
    bridge: string;
    setId: (key: string, id: string | null) => void;
    setFilled: (key: string, has: boolean) => void;
    setTicked: (key: string, repos: string[]) => void;
    onTitle: (id: string, title: string) => void;
    onStatus?: (s: BridgeStatus) => void;
    onNew: () => void;
    onClearBusy: (key: string, working: string[]) => void;
    onResume: () => string | void;
    about?: string;
    newWorking?: string[];
    ticketsInNewTab: boolean;
    visits: number;
}) {
    const { key } = tab;
    const turn = useMemo<ChatTurn>(
        () => ({
            start: () => shared_turns.start(key),
            end: () => shared_turns.end(key),
            refused: () => shared_turns.refused(key),
            wait: (free, send) => shared_turns.wait(key, free, send),
            drop: () => shared_turns.drop(key),
            on_end: fn => shared_turns.on_end(fn)
        }),
        [key]
    );
    const onConversation = useCallback((id: string | null) => setId(key, id), [setId, key]);
    const clear_busy = useCallback((repos: string[]) => onClearBusy(key, repos), [onClearBusy, key]);
    const onFilled = useCallback((has: boolean) => setFilled(key, has), [setFilled, key]);
    const onTicked = useCallback((repos: string[]) => setTicked(key, repos), [setTicked, key]);
    // The conversation to open is the tab's when it was opened; later ids come from the chat
    const [initial] = useState(tab.id);
    const [draft] = useState(tab.draft);
    const [files] = useState(tab.files);
    const [working] = useState(() => tab_working(tab, newWorking));
    const [focus] = useState(tab.focus);
    return (
        <div
            className="chat-panel agent-body"
            role="tabpanel"
            id={`chat-panel-${key}`}
            aria-labelledby={`chat-tab-${key}`}
            data-tab={key}
            hidden={!shown}
        >
            <AgentChat
                bridge={bridge}
                initial={initial}
                turn={turn}
                onConversation={onConversation}
                onFilled={onFilled}
                onTicked={onTicked}
                onTitle={onTitle}
                onStatus={shown ? onStatus : undefined}
                onNew={onNew}
                onClearBusy={clear_busy}
                onResume={onResume}
                about={about}
                draft={draft}
                files={files}
                working={working}
                focus={focus}
                focusAgain={tab.refocus}
                shown={shown}
                ticketsInNewTab={ticketsInNewTab}
                visits={visits}
            />
        </div>
    );
}
