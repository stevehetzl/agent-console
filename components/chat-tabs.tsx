'use client';

// The chat's tabs (#225, #309): the Chat panel's and the Chat page's, which are one set (#401,
// components/agent-panel.tsx), and a ticket's Chats section's (components/ticket-chats.tsx).
// Each tab is its own AgentChat (components/agent-chat.tsx), all kept mounted so switching tabs
// never cuts a reply off; + adds a new chat. Still one reply at a time: every tab shares one turn
// (lib/turn-lock.mjs), a message sent while another chat answers waits, and the answering tab is
// marked. What's each set's own: where its tabs come from and whether they're remembered, their
// keys, where ticket links open, and the menu of past chats at the right end of the row. The rules
// are lib/chat-tabs.mjs's.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AgentChat, type BridgeStatus, type TurnLock } from '@/components/agent-chat';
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
import { is_panel_key, shared_turn } from '@/lib/turn-lock.mjs';

export interface Tab {
    key: string;
    id: string | null;
    /** "Chat about this" (#226, #228): the box's first text and the projects chosen */
    draft?: string;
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
 * start with. `keys` names each new tab, in the shared turn too (the panel's say they're the
 * panel's).
 */
export function useChatTabs(onChanged: () => void, initial: () => Tabs, keys: () => string = make_key) {
    const [state, setState] = useState<Tabs | null>(initial);
    // The titles Claude wrote for new conversations, as their events arrived (#270)
    const [named, setNamed] = useState<Record<string, string>>({});
    const on_title = useCallback((id: string, title: string) => setNamed(n => ({ ...n, [id]: title })), []);
    // The tab whose turn it is (Claude answering there), and the menu of past chats open
    const [answering, setAnswering] = useState<string | null>(null);
    const [menuOpen, setMenuOpen] = useState(false);
    // The tabs whose chat holds something (text, screenshots, messages), as each chat says
    const filled = useRef(new Set<string>());
    const set_filled = useCallback((key: string, has: boolean) => {
        if (has) filled.current.add(key);
        else filled.current.delete(key);
    }, []);
    // The tabs a conversation opened from elsewhere never takes (#295, #298): answering or with a
    // message waiting for the turn, or holding something
    const kept = useCallback(() => [...shared_turn.busy(), ...filled.current], []);

    // One turn at a time across the panel's tabs and a ticket's: the browser tab's one lock,
    // lib/turn-lock.mjs
    useEffect(() => {
        let last = shared_turn.holder();
        const frame = requestAnimationFrame(() => setAnswering(shared_turn.holder()));
        const stop = shared_turn.subscribe(holder => {
            setAnswering(holder);
            // A turn ended: its conversation's title and time changed
            if (last !== null && holder === null) onChanged();
            last = holder;
        });
        return () => {
            cancelAnimationFrame(frame);
            stop();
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
            const next = add_tab(s, keys) as Tabs;
            return { ...next, tabs: next.tabs.map(t => (t.key === next.active ? { ...t, focus: true } : t)) };
        });
        setMenuOpen(false);
    }
    // /new in a chat: an idle empty chat is reused
    const start_new = useCallback(() => {
        const busy = shared_turn.busy();
        setState(s => (s ? (new_tab(s, keys, busy) as Tabs) : s));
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
        const answering = key === shared_turn.holder();
        const message =
            answering
                ? 'Claude is still answering in this tab. Close it and stop the reply? The conversation stays.'
                : shared_turn.busy().includes(key)
                  ? 'This tab has a message waiting to send. Close it and drop the message?'
                  : null;
        if (message && !window.confirm(message)) return;
        shared_turn.drop(key);
        filled.current.delete(key);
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
    const claim = useCallback((key: string, start: () => void) => shared_turn.claim(key, start), []);
    const release = useCallback((key: string) => shared_turn.release(key), []);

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
            {/* Only on a ticket's page: the panel's own tab is marked */}
            {is_panel_key(answering) && !is_panel_key(state?.active) && (
                <p className="agent-note-line" role="status">
                    Claude is answering in the Chat panel; a message sent here waits for that reply to end.
                </p>
            )}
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
                                            {answering === t.key && (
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
                                claim={claim}
                                release={release}
                                setId={tabs.set_id}
                                setFilled={tabs.set_filled}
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
    claim,
    release,
    setId,
    setFilled,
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
    claim: (key: string, start: () => void) => boolean;
    release: (key: string) => void;
    setId: (key: string, id: string | null) => void;
    setFilled: (key: string, has: boolean) => void;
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
    const lock = useMemo<TurnLock>(
        () => ({
            claim: start => claim(key, start),
            release: () => release(key),
            drop: () => shared_turn.drop(key),
            on_free: fn => shared_turn.on_free(fn)
        }),
        [claim, release, key]
    );
    const onConversation = useCallback((id: string | null) => setId(key, id), [setId, key]);
    const clear_busy = useCallback((repos: string[]) => onClearBusy(key, repos), [onClearBusy, key]);
    const onFilled = useCallback((has: boolean) => setFilled(key, has), [setFilled, key]);
    // The conversation to open is the tab's when it was opened; later ids come from the chat
    const [initial] = useState(tab.id);
    const [draft] = useState(tab.draft);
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
                lock={lock}
                onConversation={onConversation}
                onFilled={onFilled}
                onTitle={onTitle}
                onStatus={shown ? onStatus : undefined}
                onNew={onNew}
                onClearBusy={clear_busy}
                onResume={onResume}
                about={about}
                draft={draft}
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
