'use client';

// The Chat button and its floating panel (#63; called Agent until #240): owner only (the page
// renders this only for the signed-in owner). The panel opens docked bottom-right, drags by its title bar and
// resizes from any of its four corners, the opposite one staying put (#318); its place and size
// are remembered in this browser. At 560px and narrower it's a fixed sheet along the bottom,
// with no corner handles. Every page load starts closed, and the first open shows a new
// conversation (#177; past ones are in Conversations). Closing only hides it, so the
// conversation is still there when it's opened again without a reload (moving between pages
// included).
//
// "Dock to side" in the title bar makes it a drawer (#319): full height on the right, its left
// edge the handle for its width. Above 900px wide it pushes the page over (`--drawer-w`, the
// padding of `.shell`), narrower it covers it, and on the phone's sheet there's no drawer. The
// mode and the width are remembered apart from the floating box, so "Float" puts the panel back
// where it was. Switching changes only the element's attribute and style, so the chat inside
// never remounts.
//
// On the Chat page (#225) the button and the panel are hidden (still mounted, so a reply in it
// goes on), so there aren't two chats on one page. Elsewhere the title bar links its
// conversation in Chat; while a reply streams the link waits, since leaving would stop it.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useState,
    type KeyboardEvent as ReactKeyboardEvent,
    type PointerEvent as ReactPointerEvent
} from 'react';
import { AgentChat, type BridgeStatus } from '@/components/agent-chat';
import { RobotIcon } from '@/components/robot-icon';
import {
    CORNERS,
    DRAWER_W,
    MODE_KEY,
    WIDTH_KEY,
    clamp_box,
    default_box,
    drawer_key_width,
    drawer_limits,
    drawer_squeezes,
    fit_drawer,
    parse_box,
    parse_mode,
    parse_width,
    resize_box
} from '@/lib/agent-panel.mjs';
import { chat_href } from '@/lib/chat-tabs.mjs';
import { section_of } from '@/lib/sidebar.mjs';
import { PANEL_KEY, shared_turn } from '@/lib/turn-lock.mjs';

// The panel shares the Chat page's turn (lib/turn-lock.mjs): it stays mounted on /chat, so a
// reply it's giving there holds the turn and a message sent in a Chat tab waits for it
const PANEL_LOCK = {
    claim: (start: () => void) => shared_turn.claim(PANEL_KEY, start),
    release: () => shared_turn.release(PANEL_KEY),
    drop: () => shared_turn.drop(PANEL_KEY),
    on_free: (fn: () => void) => shared_turn.on_free(fn)
};

type Box = { x: number; y: number; w: number; h: number };
type Mode = 'float' | 'drawer';
/** What the drawer's width has to fit: the window's, less what's taken beside the page */
type View = { vw: number; taken: number };
const BOX_KEY = 'agent-panel-box';
// Keys this browser no longer uses (#177): whether the panel was open, and which conversation
const STALE_KEYS = ['agent-panel-open', 'agent-conversation'];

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

function viewport_box(b: Box | null): Box {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    return b ? clamp_box(b, vw, vh) : default_box(vw, vh);
}

function measure(): View {
    const sidebar = document.querySelector<HTMLElement>('.sidebar')?.offsetWidth ?? 0;
    const scrollbar = window.innerWidth - document.documentElement.clientWidth;
    return { vw: window.innerWidth, taken: sidebar + scrollbar };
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
    const moved = (m: PointerEvent) => move(m.clientX - px, m.clientY - py);
    const up = () => {
        el.removeEventListener('pointermove', moved);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        end();
    };
    el.addEventListener('pointermove', moved);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
}

export function AgentPanel({ bridge }: { bridge: string }) {
    const [open, setOpen] = useState(false);
    // The chat mounts on first open (so the bridge is only checked once it's wanted) and then
    // stays mounted while hidden, keeping the conversation
    const [started, setStarted] = useState(false);
    const [box, setBox] = useState<Box | null>(null);
    // Floating or the drawer, and the width the owner gave the drawer (#319): both read on the
    // first open
    const [mode, setMode] = useState<Mode | null>(null);
    const [wanted, setWanted] = useState<number | null>(null);
    const [view, setView] = useState<View>({ vw: 0, taken: 0 });
    const [status, setStatus] = useState<BridgeStatus>('checking');
    // The open conversation and whether Claude is answering, for the "Open in Chat" link
    const [conversation, setConversation] = useState<string | null>(null);
    const [running, setRunning] = useState(false);
    const onChat = section_of(usePathname()) === 'chat';
    const docked = mode === 'drawer';
    // The width on screen: what was asked for, as far as this window has room
    const width = fit_drawer(wanted ?? DRAWER_W, view.vw, view.taken);
    const limits = drawer_limits(view.vw, view.taken);
    const pushing = docked && open && !onChat;
    const squeezed = drawer_squeezes(width, view.vw, view.taken);

    const show = useCallback((value: boolean) => {
        setOpen(value);
        if (value) {
            setStarted(true);
            setBox(b => viewport_box(b ?? parse_box(load(BOX_KEY))));
            setMode(m => m ?? parse_mode(load(MODE_KEY)));
            setWanted(w => w ?? parse_width(load(WIDTH_KEY)));
            setView(measure());
        }
    }, []);

    function switch_mode() {
        const next: Mode = docked ? 'float' : 'drawer';
        // The window may have changed while it was docked
        if (next === 'float') setBox(b => viewport_box(b));
        else setView(measure());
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

    // Keep it on screen when the window changes size. The drawer leaves the floating box alone
    // and fits its width again, when the sidebar or the scrollbar changes too
    useEffect(() => {
        if (!docked) {
            const fit = () => setBox(b => (b ? viewport_box(b) : b));
            window.addEventListener('resize', fit);
            return () => window.removeEventListener('resize', fit);
        }
        // The same numbers keep the same state: the body also resizes as the page grows
        const fit = () => {
            const now = measure();
            setView(v => (v.vw === now.vw && v.taken === now.taken ? v : now));
        };
        window.addEventListener('resize', fit);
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

    // Moves or resizes the floating panel: it takes the box `at` gives for how far the pointer
    // has moved, and it's saved when the press ends
    function follow_box(e: ReactPointerEvent<HTMLDivElement>, from: Box, at: (dx: number, dy: number) => Box) {
        let last = from;
        follow(
            e,
            (dx, dy) => {
                last = at(dx, dy);
                setBox(last);
            },
            () => save(BOX_KEY, JSON.stringify(last))
        );
    }

    // Drag by the title bar; the drawer stays where it is
    function drag(e: ReactPointerEvent<HTMLDivElement>) {
        if (docked || e.button !== 0 || !box || (e.target as HTMLElement).closest('button, a')) return;
        follow_box(e, box, (dx, dy) => viewport_box({ ...box, x: box.x + dx, y: box.y + dy }));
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
                if (last === null && next === width) return;
                last = next;
                setWanted(next);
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
                                <span className={`agent-dot ${status}`} aria-hidden="true" />
                                {STATUS_WORDS[status]}
                            </span>
                        </span>
                        {running ? (
                            <span
                                className="agent-open-chat muted"
                                title="Leaving now would stop Claude’s reply; the link comes back when it ends"
                            >
                                Open in Chat after this reply
                            </span>
                        ) : (
                            <Link className="agent-open-chat" href={chat_href(conversation)} onClick={() => show(false)}>
                                Open in Chat
                            </Link>
                        )}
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
                    <div className="agent-body">
                        <AgentChat
                            bridge={bridge}
                            onStatus={setStatus}
                            onConversation={setConversation}
                            onRunning={setRunning}
                            lock={PANEL_LOCK}
                        />
                    </div>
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
        </>
    );
}
