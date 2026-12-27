'use client';

// The Chat page (#225, app/chat/page.tsx): the Agent panel's chat full size. The conversations
// opened here are tabs, each its own AgentChat (components/agent-chat.tsx, the panel's), all kept
// mounted so switching tabs never cuts a reply off; + adds a new chat, and the history button
// at the right end of the row lists the bridge's conversations, newest activity first
// (components/chat-history.tsx, #243). The tabs (lib/chat-tabs.mjs) are remembered
// in this browser, and the shown one is in the URL (`?c=<id>`), so a reload or a bookmark opens
// it. Still one reply at a time: the tabs and the Agent panel share one turn (lib/turn-lock.mjs),
// a message sent while another tab or the panel answers waits, and the answering tab is marked. Everything here talks to the
// bridge from the browser; no conversation text reaches this app's server. A ticket page's "Chat
// about this" (#226) comes as `?ticket=owner/name#123`: a new tab with the reference in its box;
// a Library document's (#228) as `?doc=<path>` (and `?repo=<name>` outside the workspace,
// #273), the box holding `<repo>/<path>`. Next keeps a left page hidden: shown again, it keeps its
// tabs, so each chat's box and screenshots are as they were (#295).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AgentChat, type BridgeStatus, type TurnLock } from '@/components/agent-chat';
import { ChatHistory, type Listed } from '@/components/chat-history';
import { parse_conversation_list } from '@/lib/agent-chat.mjs';
import {
    CHAT_TABS_KEY,
    active_tab,
    add_tab,
    chat_href,
    close_tab,
    linked_tabs,
    new_tab,
    newest_first,
    open_tab,
    parse_tabs,
    save_tabs,
    set_tab_id,
    tab_title,
    with_titles
} from '@/lib/chat-tabs.mjs';
import { PANEL_KEY, shared_turn } from '@/lib/turn-lock.mjs';

interface Tab {
    key: string;
    id: string | null;
    /** "Chat about this" (#226, #228): the box's first text and the projects chosen */
    draft?: string;
    working?: string[];
    /** Added by + (#287): its box takes the focus */
    focus?: boolean;
}
interface Tabs {
    tabs: Tab[];
    active: string;
}
const make_key = () => Math.random().toString(36).slice(2, 10);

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
    // Read from this browser and the URL after hydration
    const [state, setState] = useState<Tabs | null>(null);
    const [list, setList] = useState<Listed[] | null>(null);
    // When the list was read: its "5 min ago" counts from then
    const [listedAt, setListedAt] = useState(0);
    const [listError, setListError] = useState('');
    // The titles Claude wrote for new conversations, as their events arrived (#270)
    const [named, setNamed] = useState<Record<string, string>>({});
    const on_title = useCallback((id: string, title: string) => setNamed(n => ({ ...n, [id]: title })), []);
    const [status, setStatus] = useState<BridgeStatus>('checking');
    // The tab whose turn it is (Claude answering there), and the history menu open
    const [answering, setAnswering] = useState<string | null>(null);
    const [historyOpen, setHistoryOpen] = useState(false);
    const panels = useRef<HTMLDivElement | null>(null);
    // The tabs whose chat holds something (text, screenshots, messages), as each chat says
    const filled = useRef(new Set<string>());
    const set_filled = useCallback((key: string, has: boolean) => {
        if (has) filled.current.add(key);
        else filled.current.delete(key);
    }, []);
    // The tabs a conversation opened from elsewhere never takes (#295, #298): answering or with a
    // message waiting for the turn, or holding something
    const kept = useCallback(() => [...shared_turn.busy(), ...filled.current], []);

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
    }, [load_list, kept]);

    // Remember the tabs, and keep the shown conversation in the URL
    const shownId = state ? active_tab(state).id : null;
    useEffect(() => {
        if (state) save(save_tabs(state));
    }, [state]);
    useEffect(() => {
        if (!state) return;
        const href = chat_href(shownId);
        if (window.location.pathname + window.location.search !== href) window.history.replaceState(null, '', href);
    }, [state, shownId]);

    // A tab shown again opens on its newest message (it may have streamed while hidden)
    const activeKey = state?.active;
    useEffect(() => {
        const turns = panels.current?.querySelector<HTMLElement>(`[data-tab="${activeKey}"] .plan-turns`);
        if (turns) turns.scrollTop = turns.scrollHeight;
        // Its whole tab too (name and ×), when so many are open that the row scrolls
        const tab = document.getElementById(`chat-tab-${activeKey}`)?.parentElement;
        tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }, [activeKey]);

    // One turn at a time across the tabs and the Agent panel (hidden here but still mounted, so
    // a reply it started goes on): the browser tab's one lock, lib/turn-lock.mjs
    useEffect(() => {
        let last = shared_turn.holder();
        const frame = requestAnimationFrame(() => setAnswering(shared_turn.holder()));
        const stop = shared_turn.subscribe(holder => {
            setAnswering(holder);
            // A turn ended: its conversation's title and time changed
            if (last !== null && holder === null) void load_list();
            last = holder;
        });
        return () => {
            cancelAnimationFrame(frame);
            stop();
        };
    }, [load_list]);
    const claim = useCallback((key: string, start: () => void) => shared_turn.claim(key, start), []);
    const release = useCallback((key: string) => shared_turn.release(key), []);

    const set_id = useCallback(
        (key: string, id: string | null) => {
            setState(s => (s ? (set_tab_id(s, key, id) as Tabs) : s));
            // A new conversation shows in the list
            if (id) void load_list();
        },
        [load_list]
    );

    // A conversation chosen from the history
    function open(id: string) {
        const keep = kept();
        setState(s => (s ? (open_tab(s, id, make_key, keep) as Tabs) : s));
    }
    // The + button: always another new chat, ready to type in
    function add() {
        setState(s => {
            if (!s) return s;
            const next = add_tab(s, make_key) as Tabs;
            return { ...next, tabs: next.tabs.map(t => (t.key === next.active ? { ...t, focus: true } : t)) };
        });
        setHistoryOpen(false);
    }
    // /new in a chat: an idle empty chat is reused
    const start_new = useCallback(() => {
        const busy = shared_turn.busy();
        setState(s => (s ? (new_tab(s, make_key, busy) as Tabs) : s));
        setHistoryOpen(false);
    }, []);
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
        setState(s => (s ? (close_tab(s, key, make_key) as Tabs) : s));
    }
    // Opening it reads the list again, so its times and counts are current
    const show_history = useCallback(
        (open: boolean) => {
            setHistoryOpen(open);
            if (open) void load_list();
        },
        [load_list]
    );
    // /resume in a chat
    const resume = useCallback(() => show_history(true), [show_history]);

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
            <section className="chat-main">
                {answering === PANEL_KEY && (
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
                                                onClick={() => close(t.key)}
                                            >
                                                ×
                                            </button>
                                        </div>
                                    );
                                })}
                            </div>
                            <button type="button" className="chat-tab-new" aria-label="New chat" title="New chat" onClick={add}>
                                +
                            </button>
                            <ChatHistory
                                open={historyOpen}
                                onOpen={show_history}
                                list={sorted}
                                error={listError}
                                listedAt={listedAt}
                                current={shownId}
                                onChoose={open}
                            />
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
                                    setId={set_id}
                                    setFilled={set_filled}
                                    onTitle={on_title}
                                    onStatus={setStatus}
                                    onNew={start_new}
                                    onResume={resume}
                                />
                            ))}
                        </div>
                    </>
                )}
            </section>
        </div>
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
    onResume
}: {
    tab: Tab;
    shown: boolean;
    bridge: string;
    claim: (key: string, start: () => void) => boolean;
    release: (key: string) => void;
    setId: (key: string, id: string | null) => void;
    setFilled: (key: string, has: boolean) => void;
    onTitle: (id: string, title: string) => void;
    onStatus: (s: BridgeStatus) => void;
    onNew: () => void;
    onResume: () => void;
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
    const onFilled = useCallback((has: boolean) => setFilled(key, has), [setFilled, key]);
    // The conversation to open is the tab's when it was opened; later ids come from the chat
    const [initial] = useState(tab.id);
    const [draft] = useState(tab.draft);
    const [working] = useState(tab.working);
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
            {/* Leaving /chat would cut a streaming reply off (#225), so ticket links open a new tab */}
            <AgentChat
                bridge={bridge}
                initial={initial}
                lock={lock}
                onConversation={onConversation}
                onFilled={onFilled}
                onTitle={onTitle}
                onStatus={shown ? onStatus : undefined}
                onNew={onNew}
                onResume={onResume}
                draft={draft}
                working={working}
                focus={focus}
                shown={shown}
                ticketsInNewTab
            />
        </div>
    );
}
