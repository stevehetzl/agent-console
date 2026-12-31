'use client';

// Work's projects filter (#269, the dropdown the chat has) and search box (#234). Both are in the
// URL (`?board=2&board=5&q=`), replaced as the owner ticks or types (no history entry for each),
// and the server filters the tickets by them. The text and the open list live here, so the 15 s
// refresh keeps them and the focus. A change of projects carries what's in the box, even before
// the URL has caught up. The row ends in the page's `children` (#370: New project). The rules:
// lib/boards.mjs, lib/ticket-search.mjs.
import { useRouter } from 'next/navigation';
import { useEffect, useOptimistic, useRef, useState, useTransition, type ReactNode } from 'react';
import { ProjectsDropdown } from '@/components/projects-dropdown';
import { filter_label } from '@/lib/filter-label.mjs';
import { toggle_choice } from '@/lib/boards.mjs';
import { follow_url, is_text_field, SEARCH_MAX, search_href, search_text, work_href } from '@/lib/ticket-search.mjs';

/** How long typing pauses before the URL, and so the tickets, follow. */
const TYPING_MS = 200;

export function WorkControls({
    boards,
    ticked,
    q,
    note,
    children
}: {
    boards: { board: number; title: string }[];
    /** The boards the URL chooses; none shows them all. */
    ticked: number[];
    /** The URL's search, which the tickets on screen were filtered by. */
    q: string;
    /** How many match, or that none do; '' while not searching. */
    note: string;
    /** What follows the search box in the row. */
    children?: ReactNode;
}) {
    const router = useRouter();
    const [pending, start] = useTransition();
    const [state, set_state] = useState(() => ({ text: q, seen: q, sent: [] as string[] }));
    // Adjusted while rendering (React's "information from previous renders" pattern)
    const next = follow_url(state, q, !pending);
    if (next !== state) set_state(next);
    const input = useRef<HTMLInputElement>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    // The boxes show a tick at once; the URL has it once the page has followed
    const [chosen, set_chosen] = useOptimistic(ticked);
    const [open, set_open] = useState(false);
    const button = useRef<HTMLButtonElement | null>(null);
    // The query of the last address asked for, while the page is still on its way to it
    const asked = useRef<string | null>(null);
    useEffect(() => {
        if (!pending) asked.current = null;
    }, [pending]);

    const cancel = () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
    };
    const go = (href: string, ticks?: number[]) => {
        asked.current = new URL(href, window.location.origin).search;
        start(() => {
            if (ticks) set_chosen(ticks);
            router.replace(href, { scroll: false });
        });
    };
    const apply = (text: string) => {
        cancel();
        // Never pull the owner back from a page they've already gone to
        if (window.location.pathname !== '/boards') return;
        const wanted = search_text(text);
        if (wanted === (next.sent.at(-1) ?? next.seen)) return;
        set_state(s => ({ ...s, sent: [...s.sent, wanted] }));
        // A tick that hasn't reached the address yet is kept
        go(search_href(asked.current ?? window.location.search, wanted));
    };
    // Another choice of projects: Done's first page, the same search
    const choose = (ticks: number[]) => {
        cancel();
        const wanted = search_text(next.text);
        if (wanted !== (next.sent.at(-1) ?? next.seen)) set_state(s => ({ ...s, sent: [...s.sent, wanted] }));
        go(work_href(ticks, 1, wanted), ticks);
    };
    const type = (text: string) => {
        set_state(s => ({ ...s, text }));
        cancel();
        timer.current = setTimeout(() => apply(text), TYPING_MS);
    };

    useEffect(() => cancel, []);

    // `/` focuses the box when nothing else is being typed in
    useEffect(() => {
        const on_key = (e: KeyboardEvent) => {
            if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
            const at = e.target instanceof HTMLElement ? e.target : null;
            if (at && is_text_field(at.tagName, at.getAttribute('type'), at.isContentEditable)) return;
            e.preventDefault();
            input.current?.focus();
            input.current?.select();
        };
        document.addEventListener('keydown', on_key);
        return () => document.removeEventListener('keydown', on_key);
    }, []);

    const known = boards.map(b => b.board);
    const names = boards.filter(b => chosen.includes(b.board)).map(b => b.title);
    const full = filter_label(names, known.length, true);

    return (
        <>
            <div className="controls work-filters">
                <ProjectsDropdown
                    className="list-filter work-projects"
                    choices={boards.map(b => ({
                        key: String(b.board),
                        name: b.title,
                        title: b.title,
                        checked: chosen.includes(b.board)
                    }))}
                    full={full}
                    short={filter_label(names, known.length, false)}
                    label={full === 'All projects' ? full : `Projects: ${full}`}
                    tooltip={full}
                    open={open}
                    buttonRef={button}
                    onOpen={set_open}
                    onEscape={() => {
                        set_open(false);
                        button.current?.focus();
                    }}
                    onToggle={key => choose(toggle_choice(chosen, Number(key), known))}
                    onAll={() => choose(chosen.length === known.length ? [] : known)}
                />
                <form
                    role="search"
                    className="work-search"
                    onSubmit={e => {
                        e.preventDefault();
                        apply(next.text);
                    }}
                >
                    <input
                        ref={input}
                        type="search"
                        value={next.text}
                        maxLength={SEARCH_MAX}
                        placeholder="Title or number"
                        aria-label="Search tickets by title or number"
                        aria-keyshortcuts="/"
                        title="Press / to search, Esc to clear"
                        autoComplete="off"
                        enterKeyHint="search"
                        onChange={e => type(e.target.value)}
                        onBlur={() => {
                            // Leaving the box (for a link, say) doesn't wait out the pause
                            if (timer.current) apply(next.text);
                        }}
                        onKeyDown={e => {
                            if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
                            e.preventDefault();
                            set_state(s => ({ ...s, text: '' }));
                            apply('');
                        }}
                    />
                </form>
                {children}
            </div>
            {/* Always there, so a screen reader hears it change */}
            <p className="search-note muted" role="status">
                {note}
            </p>
        </>
    );
}
