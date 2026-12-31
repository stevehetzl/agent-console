'use client';

// The Chat button and its floating panel (#63; called Agent until #240): owner only (the page
// renders this only for the signed-in owner). The panel opens docked bottom-right, drags by its title bar and
// resizes from any of its four corners, the opposite one staying put (#318). The place and size
// the owner chose are remembered in this browser (#323): only their own drag or resize changes
// them. A smaller window fits the panel on screen only, and a larger one gives them back. At
// 560px and narrower it's a fixed sheet along the bottom, with no corner handles and no drag.
//
// Its chats are tabs (#320, components/chat-tabs.tsx), with the history button for past ones at
// the right end of the row, and they are the Chat page's too (#401): one set of tabs, mounted
// here once, in an element of their own that shows in the panel's body, or in the Chat page's
// slot while that page is showing (lib/chat-place.mjs). Moving it remounts no chat, so a reply
// goes on and unsent text, attachments and waiting messages stay. The chats mount on the panel's
// first open, or on /chat. The open tabs are remembered for this browser tab (sessionStorage
// `chat-tabs`, lib/chat-tabs.mjs; #419): a reload has them again, and a new one starts with a new
// chat. Every page load starts with the panel closed (#177), and closing it only hides it. While
// the Chat page shows, the shown tab is in its address (`?c=<id>`); no other page's address is
// ever changed.
//
// "Dock to side" in the title bar makes it a drawer (#319): full height on the right, its left
// edge the handle for its width. Above 900px wide it pushes the page over (`--drawer-w`, the
// padding of `.shell`), narrower it covers it, and on the phone's sheet there's no drawer. The
// mode and the width are remembered apart from the floating box, so "Float" puts the panel back
// where it was. Switching changes only the element's attribute and style, so the chats inside
// never remount.
//
// "Chat about this" on a ticket's page or in the Library (#348, components/chat-about-link.tsx)
// opens the panel as it was last used, on a new chat with the reference in its box. The request
// (lib/panel-requests.mjs) waits for the tabs to be there; `about_tab` in lib/chat-tabs.mjs
// says which tab it gets.
//
// With Full chat (`full`, full/README.md) the panel holds its frame instead, which moves to the Chat page and
// back the same way (components/full-chat.tsx). The old chats then show only on /chat?c=… and ?new=1.
//
// Beside the button is how many chats run on the mini, with a tab or not: it opens the panel on the frame's own
// list of them. For that the frame loads with the page, out of sight, in a browser that has had Full chat open.
//
// On the Chat page (#225) the button and the panel's frame are hidden, and are as they were when
// the page is left. Elsewhere the title bar links the shown tab's conversation in Chat.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useState,
    useSyncExternalStore,
    type KeyboardEvent as ReactKeyboardEvent,
    type PointerEvent as ReactPointerEvent
} from 'react';
import { createPortal } from 'react-dom';
import { type BridgeStatus } from '@/components/agent-chat';
import { ChatTabs, make_key, useChatTabs, type Tabs } from '@/components/chat-tabs';
import { ConversationHistory, useConversationList } from '@/components/conversation-history';
import { FullFrame, type Counts } from '@/components/full-chat';
import { RobotIcon } from '@/components/robot-icon';
import {
    CORNERS,
    DRAWER_W,
    MODE_KEY,
    SHEET_MAX,
    WIDTH_KEY,
    chosen_box,
    clamp_box,
    drawer_key_width,
    drawer_limits,
    drawer_squeezes,
    fit_drawer,
    parse_box,
    parse_mode,
    parse_width,
    resize_box,
    shown_box
} from '@/lib/agent-panel.mjs';
import { shared_chats, shared_frame } from '@/lib/chat-place.mjs';
import { RUNNING, about_hash, shared_about } from '@/lib/full-chat.mjs';
import {
    CHAT_TABS_KEY,
    MIRRORED,
    about_tab,
    chat_href,
    linked_tabs,
    mirror_href,
    parse_tabs,
    save_tabs,
    type about_of_href
} from '@/lib/chat-tabs.mjs';
import { shared_panel } from '@/lib/panel-requests.mjs';
import { section_of } from '@/lib/sidebar.mjs';
import { panel_key } from '@/lib/chat-turns.mjs';

// The panel's tabs record their turns beside a ticket's (lib/chat-turns.mjs), under keys that say
// they're the panel's
const panel_tab_key = () => panel_key(make_key());
const saved_tabs = () => parse_tabs(load_tabs(), panel_tab_key) as Tabs;

/** What "Chat about this" named (#348) */
type About = ReturnType<typeof about_of_href>;
type Box = { x: number; y: number; w: number; h: number };
type Mode = 'float' | 'drawer';
/** What the panel has to fit: the window, and for the drawer's width what's taken beside the page */
type View = { vw: number; vh: number; taken: number };
const BOX_KEY = 'agent-panel-box';
/** Set once Full chat was open in this browser. */
const FULL_KEY = 'full-chat-used';
// localStorage keys no longer used: whether the panel was open and which conversation (#177),
// and the open tabs, now in sessionStorage (#419)
const STALE_KEYS = ['agent-panel-open', 'agent-conversation', CHAT_TABS_KEY];

/** The title bar's line under "Chat": where Claude runs, and whether the bridge answers. */
const STATUS_WORDS: Record<BridgeStatus, string> = {
    checking: 'Connecting to the Mac mini…',
    online: 'Claude on the Mac mini',
    offline: 'Mac mini unreachable',
    refused: 'Not allowed from this device'
};

// Browser storage can be missing or refuse (private windows): the panel works without it
function load(key: string): string | null {
    try {
        return window.localStorage.getItem(key);
    } catch {
        return null;
    }
}
function save(key: string, value: string) {
    try {
        window.localStorage.setItem(key, value);
    } catch {}
}
// The open tabs alone last only as long as the browser tab (#419)
function load_tabs(): string | null {
    try {
        return window.sessionStorage.getItem(CHAT_TABS_KEY);
    } catch {
        return null;
    }
}
function store_tabs(value: string) {
    try {
        window.sessionStorage.setItem(CHAT_TABS_KEY, value);
    } catch {}
}

function measure(): View {
    const sidebar = document.querySelector<HTMLElement>('.sidebar')?.offsetWidth ?? 0;
    const scrollbar = window.innerWidth - document.documentElement.clientWidth;
    return { vw: window.innerWidth, vh: window.innerHeight, taken: sidebar + scrollbar };
}

/**
 * Follows a press on a handle: `move` gets how far the pointer has moved, and `end` runs when
 * the press ends.
 */
function follow(e: ReactPointerEvent<HTMLDivElement>, move: (dx: number, dy: number) => void, end: () => void) {
    // Also keeps the drag from selecting text
    e.preventDefault();
    const px = e.clientX;
    const py = e.clientY;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    // Over Full chat's frame the browser may stop telling, capture or not (app/globals.css)
    document.documentElement.toggleAttribute('data-dragging', true);
    const moved = (m: PointerEvent) => move(m.clientX - px, m.clientY - py);
    const up = () => {
        el.removeEventListener('pointermove', moved);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        document.documentElement.removeAttribute('data-dragging');
        end();
    };
    el.addEventListener('pointermove', moved);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
}

/** The element the chats are rendered into, to be moved between the panel and the Chat page. */
function chats_element() {
    if (typeof document === 'undefined') return null;
    const el = document.createElement('div');
    el.className = 'chat-host';
    return el;
}

/**
 * The one set of chat tabs, the panel's and the Chat page's (#401). Mounted on the panel's first
 * open or on /chat and kept from then on, so the bridge is only asked once a chat is wanted.
 */
function SharedChats({
    bridge,
    about,
    onAboutTaken,
    onShown,
    moved
}: {
    bridge: string;
    /** A "Chat about this" still to be given its tab */
    about: About | null;
    /** It has its tab: it's used once */
    onAboutTaken: () => void;
    /** The shown tab's conversation */
    onShown: (id: string | null) => void;
    /** Counts up when the chats show again somewhere they were moved to */
    moved: number;
}) {
    const { on_page: onPage, arrival, visits } = useSyncExternalStore(
        shared_chats.subscribe,
        shared_chats.read,
        shared_chats.initial
    );
    const conversations = useConversationList(bridge);
    const { list, load_list } = conversations;
    const tabs = useChatTabs(load_list, saved_tabs, panel_tab_key);
    const { state, shownId, setState, kept } = tabs;

    // After the chats have said what they hold (their effects run first), on the first open too
    useEffect(() => {
        if (!about) return;
        const keep = kept();
        setState(s => (s ? (about_tab(s, about, panel_tab_key, keep) as Tabs) : s));
        onAboutTaken();
    }, [about, kept, setState, onAboutTaken]);

    // What the Chat page's address named: a conversation, a ticket or a document
    useEffect(() => {
        if (!arrival || shared_chats.read().arrival !== arrival) return;
        const keep = kept();
        setState(s => (s ? (linked_tabs(s, arrival, panel_tab_key, keep) as Tabs) : s));
        shared_chats.arrived(arrival);
    }, [arrival, kept, setState]);

    // The list is read as the chats start, and again each time the Chat page shows
    useEffect(() => {
        void load_list();
    }, [load_list, visits]);
    useEffect(() => onShown(shownId), [shownId, onShown]);

    // Remember the tabs, wherever they were changed
    useEffect(() => {
        if (state) store_tabs(save_tabs(state));
    }, [state]);
    // And on the Chat page only, keep the shown conversation in the URL (once what it named has
    // been taken)
    useEffect(() => {
        if (!state || !onPage || arrival) return;
        const href = mirror_href(window.location, shownId, window.history.state);
        if (href !== null) window.history.replaceState({ [MIRRORED]: true }, '', href);
    }, [state, shownId, onPage, arrival]);

    return (
        <ChatTabs
            tabs={tabs}
            bridge={bridge}
            list={list}
            onStatus={shared_chats.say}
            menu={<ConversationHistory tabs={tabs} conversations={conversations} />}
            // The panel stays across pages, so a ticket link can open in place; on the Chat page,
            // leaving would take the chat out of sight
            ticketsInNewTab={onPage}
            moved={moved}
            visits={visits}
        />
    );
}

const nothing = () => {};

/** The old chats while Full chat has the panel: out of sight, but for an address that names one. */
function OldChats({ bridge }: { bridge: string }) {
    const { on_page: onPage, moves } = useSyncExternalStore(
        shared_chats.subscribe,
        shared_chats.read,
        shared_chats.initial
    );
    const [host] = useState(chats_element);
    useLayoutEffect(() => (host ? shared_chats.hold(host) : undefined), [host]);
    const home = useCallback((el: HTMLDivElement | null) => (el ? shared_chats.settle(el) : undefined), []);
    const [started, setStarted] = useState(false);
    if (onPage && !started) setStarted(true);
    const [moved, setMoved] = useState(0);
    if (onPage && moved !== moves) setMoved(moves);
    return (
        <>
            <div ref={home} hidden />
            {started &&
                host &&
                createPortal(
                    <SharedChats bridge={bridge} about={null} onAboutTaken={nothing} onShown={nothing} moved={moved} />,
                    host
                )}
        </>
    );
}

/** `full`: Full chat's address, whose frame the panel then holds. One of the two is set. */
export function AgentPanel({ bridge, full }: { bridge: string | null; full: string | null }) {
    const place = full ? shared_frame : shared_chats;
    const { on_page: onPage, status, moves } = useSyncExternalStore(place.subscribe, place.read, place.initial);
    // The chats' element, made once
    const [host] = useState(chats_element);
    useLayoutEffect(() => (host ? place.hold(host) : undefined), [host, place]);
    const home = useCallback((el: HTMLDivElement | null) => (el ? place.settle(el) : undefined), [place]);
    const [open, setOpen] = useState(false);
    // The chats mount on first open, or on the Chat page (so the bridge is only checked once a
    // chat is wanted), and then stay mounted, keeping their tabs
    const [started, setStarted] = useState(false);
    if (onPage && !started) setStarted(true);
    // The floating box the owner chose, null until they drag or resize it. It's the one saved;
    // what's on screen is this fitted to the window
    const [chosen, setChosen] = useState<Box | null>(null);
    // Floating or the drawer, and the width the owner gave the drawer (#319): both read on the
    // first open
    const [mode, setMode] = useState<Mode | null>(null);
    const [wanted, setWanted] = useState<number | null>(null);
    const [view, setView] = useState<View>({ vw: 0, vh: 0, taken: 0 });
    // The shown tab's conversation, for "Open in Chat"
    const [conversation, setConversation] = useState<string | null>(null);
    // A "Chat about this" (#348) until the tabs have taken it
    const [about, setAbout] = useState<About | null>(null);
    const about_taken = useCallback(() => setAbout(null), []);
    // Full chat's frame is also away in a ticket's Chats
    const onChat = section_of(usePathname()) === 'chat' || (!!full && onPage);
    const [counts, setCounts] = useState<Counts>(null);
    const docked = mode === 'drawer';
    // The floating box on screen; the window is measured when the panel is first opened
    const box = view.vw ? shown_box(chosen, view.vw, view.vh) : null;
    // The width on screen: what was asked for, as far as this window has room
    const width = fit_drawer(wanted ?? DRAWER_W, view.vw, view.taken);
    const limits = drawer_limits(view.vw, view.taken);
    const pushing = docked && open && !onChat;
    const squeezed = drawer_squeezes(width, view.vw, view.taken);
    // Moving the chats loses their scroll position: each time they're in sight again after a move,
    // they're told, and show their newest message
    const [moved, setMoved] = useState(0);
    if ((onPage || (open && !onChat)) && moved !== moves) setMoved(moves);

    const show = useCallback((value: boolean) => {
        setOpen(value);
        if (value) {
            setStarted(true);
            setChosen(b => b ?? parse_box(load(BOX_KEY)));
            setMode(m => m ?? parse_mode(load(MODE_KEY)));
            setWanted(w => w ?? parse_width(load(WIDTH_KEY)));
            setView(measure());
        }
    }, []);

    // A browser that never had Full chat open may not reach the mini, and Chrome would ask about it
    useEffect(() => {
        if (!full) return;
        if (started) return save(FULL_KEY, '1');
        if (!load(FULL_KEY)) return;
        const soon = setTimeout(() => setStarted(true));
        return () => clearTimeout(soon);
    }, [full, started]);

    // Takes the buttons' requests (#348). A panel already open stays where and as it is
    useEffect(
        () =>
            shared_panel.listen((asked: About) => {
                if (!full) {
                    show(true);
                    return setAbout(asked);
                }
                const hash = about_hash(asked);
                if (hash) shared_about.put({ hash, at: 'here' });
                // In a ticket's Chats the frame is in sight already, and takes it there
                if (!shared_frame.read().on_page) show(true);
            }),
        [show, full]
    );

    function switch_mode() {
        const next: Mode = docked ? 'float' : 'drawer';
        // The sidebar may have changed since the last measure
        setView(measure());
        setMode(next);
        save(MODE_KEY, next);
    }

    // Clear what earlier versions remembered, so stale values don't hang around
    useEffect(() => {
        for (const key of STALE_KEYS) {
            try {
                window.localStorage.removeItem(key);
            } catch {}
        }
    }, []);

    // Keep it on screen when the window changes size: only what's shown is fitted, never the
    // chosen box or width. The drawer fits its width again when the sidebar or the scrollbar
    // changes too
    useEffect(() => {
        // The same numbers keep the same state: the body also resizes as the page grows
        const fit = () => {
            const now = measure();
            setView(v => (v.vw === now.vw && v.vh === now.vh && v.taken === now.taken ? v : now));
        };
        window.addEventListener('resize', fit);
        if (!docked) return () => window.removeEventListener('resize', fit);
        const seen = new ResizeObserver(fit);
        const sidebar = document.querySelector('.sidebar');
        if (sidebar) seen.observe(sidebar);
        seen.observe(document.body);
        return () => {
            window.removeEventListener('resize', fit);
            seen.disconnect();
        };
    }, [docked]);

    // The page makes room for an open drawer (app/globals.css: only above 900px)
    useLayoutEffect(() => {
        if (!pushing) return;
        const root = document.documentElement;
        root.style.setProperty('--drawer-w', `${width}px`);
        root.toggleAttribute('data-drawer-narrow', squeezed);
        return () => {
            root.style.removeProperty('--drawer-w');
            root.removeAttribute('data-drawer-narrow');
        };
    }, [pushing, width, squeezed]);

    // Moves or resizes the floating panel: it goes where `at` says for how far the pointer has
    // moved from `from`, the box on screen at the press. What that changed is the owner's choice,
    // saved when the press ends; a press that changed nothing saves nothing
    function follow_box(e: ReactPointerEvent<HTMLDivElement>, from: Box, at: (dx: number, dy: number) => Box) {
        let last = chosen;
        follow(
            e,
            (dx, dy) => {
                last = chosen_box(chosen, from, at(dx, dy));
                setChosen(last);
            },
            () => {
                if (last !== chosen) save(BOX_KEY, JSON.stringify(last));
            }
        );
    }

    // Drag by the title bar; the drawer and the phone's sheet stay where they are
    function drag(e: ReactPointerEvent<HTMLDivElement>) {
        if (docked || view.vw <= SHEET_MAX) return;
        if (e.button !== 0 || !box || (e.target as HTMLElement).closest('button, a')) return;
        follow_box(e, box, (dx, dy) =>
            clamp_box({ ...box, x: box.x + dx, y: box.y + dy }, window.innerWidth, window.innerHeight)
        );
    }

    // Resize from a corner
    function resize(e: ReactPointerEvent<HTMLDivElement>, corner: (typeof CORNERS)[number]) {
        if (e.button !== 0 || !box) return;
        follow_box(e, box, (dx, dy) => resize_box(box, corner, dx, dy, window.innerWidth, window.innerHeight));
    }

    // The drawer's left edge, by pointer. Until the edge moves nothing changes, so a width the
    // window has fitted narrower doesn't replace the chosen one
    function widen(e: ReactPointerEvent<HTMLDivElement>) {
        if (e.button !== 0) return;
        let last: number | null = null;
        follow(
            e,
            dx => {
                const now = measure();
                const next = fit_drawer(width - dx, now.vw, now.taken);
                setView(now);
                // Back where it started, the chosen width stands
                last = next === width ? null : next;
                setWanted(last ?? wanted);
            },
            () => {
                if (last !== null) save(WIDTH_KEY, String(last));
            }
        );
    }

    // And by the left and right arrow keys
    function nudge(e: ReactKeyboardEvent<HTMLDivElement>) {
        const next = drawer_key_width(e.key, width, view.vw, view.taken);
        if (next === null) return;
        e.preventDefault();
        // At a limit: the edge stays, and so does the chosen width
        if (next === width) return;
        setWanted(next);
        save(WIDTH_KEY, String(next));
    }

    return (
        <>
            {!!counts?.running && (
                <button
                    type="button"
                    className={counts.waiting ? 'agent-button agent-running waiting' : 'agent-button agent-running'}
                    title={counts.waiting ? `${counts.waiting} waiting for you` : 'Running on the Mac mini'}
                    aria-label={`${counts.running} running on the Mac mini${counts.waiting ? `, ${counts.waiting} waiting for you` : ''}`}
                    hidden={onChat}
                    onClick={() => {
                        show(true);
                        shared_about.put({ hash: RUNNING, at: 'here' });
                    }}
                >
                    <span className="agent-running-dot" aria-hidden="true" />
                    {counts.running}
                </button>
            )}
            <button
                type="button"
                className="agent-button"
                aria-expanded={open}
                aria-controls="agent-panel"
                hidden={onChat}
                onClick={() => show(!open)}
            >
                <RobotIcon className="agent-icon" />
                <span className="agent-label">Chat</span>
            </button>
            {started && (
                <div
                    id="agent-panel"
                    className="agent-panel"
                    role="dialog"
                    aria-label="Chat"
                    hidden={!open || onChat}
                    data-docked={docked ? '' : undefined}
                    style={
                        docked ? { width } : box ? { left: box.x, top: box.y, width: box.w, height: box.h } : undefined
                    }
                >
                    {docked && (
                        <div
                            className="agent-edge"
                            role="separator"
                            aria-orientation="vertical"
                            aria-label="Chat drawer width"
                            aria-valuenow={width}
                            aria-valuemin={limits.min}
                            aria-valuemax={limits.max}
                            aria-valuetext={`${width} pixels`}
                            tabIndex={0}
                            onPointerDown={widen}
                            onKeyDown={nudge}
                        />
                    )}
                    <div className="agent-bar" onPointerDown={drag}>
                        <span className="agent-badge">
                            <RobotIcon className="agent-icon" />
                        </span>
                        <span className="agent-heading">
                            <span className="agent-title">Chat</span>
                            <span className="agent-sub">
                                {/* The frame says itself whether the mini answers */}
                                {!full && <span className={`agent-dot ${status}`} aria-hidden="true" />}
                                {full ? 'Claude on the Mac mini' : STATUS_WORDS[status]}
                            </span>
                        </span>
                        <Link className="agent-open-chat" href={full ? '/chat' : chat_href(conversation)}>
                            Open in Chat
                        </Link>
                        <button
                            type="button"
                            className="agent-dock"
                            aria-label={docked ? 'Float' : 'Dock to side'}
                            title={docked ? 'Float' : 'Dock to side'}
                            onClick={switch_mode}
                        >
                            {/* A window with a side drawer, or with a floating panel */}
                            <svg
                                viewBox="0 0 16 16"
                                width="14"
                                height="14"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.4"
                                strokeLinejoin="round"
                                aria-hidden="true"
                            >
                                <path d={docked ? 'M2 3h12v10H2zM8 7.5h4V11H8z' : 'M2 3h12v10H2zM10 3v10'} />
                            </svg>
                        </button>
                        <button type="button" className="agent-close" aria-label="Close" onClick={() => show(false)}>
                            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                                <path
                                    d="M4 4l8 8M12 4l-8 8"
                                    stroke="currentColor"
                                    strokeWidth="1.7"
                                    strokeLinecap="round"
                                />
                            </svg>
                        </button>
                    </div>
                    {/* The chats' element goes here, unless the Chat page has it */}
                    <div className="agent-body" ref={home} />
                    {!docked &&
                        CORNERS.map(corner => (
                            <div
                                key={corner}
                                className="agent-corner"
                                data-corner={corner}
                                aria-hidden="true"
                                onPointerDown={e => resize(e, corner)}
                            />
                        ))}
                </div>
            )}
            {started &&
                host &&
                createPortal(
                    full ? (
                        <FullFrame url={full} onCounts={setCounts} />
                    ) : (
                        bridge && (
                            <SharedChats
                                bridge={bridge}
                                about={about}
                                onAboutTaken={about_taken}
                                onShown={setConversation}
                                moved={moved}
                            />
                        )
                    ),
                    host
                )}
            {full && bridge && <OldChats bridge={bridge} />}
        </>
    );
}
