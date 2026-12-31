'use client';

// The Chat button and its floating panel (#63; called Agent until #240): owner only (the page
// renders this only for the signed-in owner). The panel opens docked bottom-right, drags by its title bar and
// resizes from any of its four corners, the opposite one staying put (#318). The place and size
// the owner chose are remembered in this browser (#323): only their own drag or resize changes
// them. A smaller window fits the panel on screen only, and a larger one gives them back. At
// 560px and narrower it's a fixed sheet along the bottom, with no corner handles and no drag.
//
// It holds Full chat's frame (full/README.md, components/full-chat.tsx), rendered here once, in an element of
// its own that shows in the panel's body, or in the slot of the Chat page or a ticket's Chats while that is
// showing (lib/chat-place.mjs). Moving it remounts nothing. Every page load starts with the panel closed (#177),
// and closing it only hides it.
//
// "Dock to side" in the title bar makes it a drawer (#319): full height on the right, its left
// edge the handle for its width. Above 900px wide it pushes the page over (`--drawer-w`, the
// padding of `.shell`), narrower it covers it, and on the phone's sheet there's no drawer. The
// mode and the width are remembered apart from the floating box, so "Float" puts the panel back
// where it was. Switching changes only the element's attribute and style, so the frame never remounts.
//
// "Chat about this" on a ticket's page or in the Library opens it (#348, lib/panel-requests.mjs).
//
// Beside the button is how many chats run on the mini, with a tab or not: it opens the panel on the frame's own
// list of them. For that the frame loads with the page, out of sight, in a browser that has had Full chat open.
//
// On the Chat page (#225) the button and the panel are hidden, and are as they were when the page is left.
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
import { shared_frame } from '@/lib/chat-place.mjs';
import { RUNNING, about_hash, shared_about } from '@/lib/full-chat.mjs';
import { type about_of_href } from '@/lib/chat-links.mjs';
import { shared_panel } from '@/lib/panel-requests.mjs';
import { section_of } from '@/lib/sidebar.mjs';

/** What "Chat about this" named (#348) */
type About = ReturnType<typeof about_of_href>;
type Box = { x: number; y: number; w: number; h: number };
type Mode = 'float' | 'drawer';
/** What the panel has to fit: the window, and for the drawer's width what's taken beside the page */
type View = { vw: number; vh: number; taken: number };
const BOX_KEY = 'agent-panel-box';
/** Set once Full chat was open in this browser. */
const FULL_KEY = 'full-chat-used';
// localStorage keys no longer used: whether the panel was open and which conversation (#177), and what the
// read-only chat that Full chat replaced (#481) kept
const STALE_KEYS = ['agent-panel-open', 'agent-conversation', 'chat-tabs', 'chat-working', 'agent-history', 'agent-created'];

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

/** The element the frame is rendered into, to be moved between the panel and a page. */
function frame_element() {
    if (typeof document === 'undefined') return null;
    const el = document.createElement('div');
    el.className = 'chat-host';
    return el;
}

/** `full`: Full chat's address, whose frame the panel holds. */
export function AgentPanel({ full }: { full: string }) {
    const { on_page: onPage } = useSyncExternalStore(shared_frame.subscribe, shared_frame.read, shared_frame.initial);
    // The frame's element, made once
    const [host] = useState(frame_element);
    useLayoutEffect(() => (host ? shared_frame.hold(host) : undefined), [host]);
    const home = useCallback((el: HTMLDivElement | null) => (el ? shared_frame.settle(el) : undefined), []);
    const [open, setOpen] = useState(false);
    // The frame mounts on first open or on a page that shows it, and then stays mounted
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
    // Full chat's frame is also away in a ticket's Chats
    const onChat = section_of(usePathname()) === 'chat' || onPage;
    const [counts, setCounts] = useState<Counts>(null);
    const docked = mode === 'drawer';
    // The floating box on screen; the window is measured when the panel is first opened
    const box = view.vw ? shown_box(chosen, view.vw, view.vh) : null;
    // The width on screen: what was asked for, as far as this window has room
    const width = fit_drawer(wanted ?? DRAWER_W, view.vw, view.taken);
    const limits = drawer_limits(view.vw, view.taken);
    const pushing = docked && open && !onChat;
    const squeezed = drawer_squeezes(width, view.vw, view.taken);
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
        if (started) return save(FULL_KEY, '1');
        if (!load(FULL_KEY)) return;
        const soon = setTimeout(() => setStarted(true));
        return () => clearTimeout(soon);
    }, [started]);

    // Takes the buttons' requests (#348). A panel already open stays where and as it is
    useEffect(
        () =>
            shared_panel.listen((asked: About) => {
                const hash = about_hash(asked);
                if (hash) shared_about.put({ hash, at: 'here' });
                // In a ticket's Chats the frame is in sight already, and takes it there
                if (!shared_frame.read().on_page) show(true);
            }),
        [show]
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
                            <span className="agent-sub">Claude on the Mac mini</span>
                        </span>
                        <Link className="agent-open-chat" href="/chat">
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
                    {/* The frame's element goes here, unless a page has it */}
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
            {started && host && createPortal(<FullFrame url={full} onCounts={setCounts} />, host)}
        </>
    );
}
