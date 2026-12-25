'use client';

// Work's board filter and search box (#234). The search is in the URL (`?q=`), replaced as the
// owner types (no history entry per letter), and the server filters the tickets by it. The text
// lives here, so the 15 s refresh keeps it and the focus. The board links are here too: they
// carry what's in the box, even before the URL has caught up. Its rules: lib/ticket-search.mjs.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { follow_url, is_text_field, SEARCH_MAX, search_href, search_text, work_href } from '@/lib/ticket-search.mjs';

/** How long typing pauses before the URL, and so the tickets, follow. */
const TYPING_MS = 200;

export function WorkControls({
    boards,
    board,
    q,
    note
}: {
    boards: { board: number; title: string }[];
    board: number | null;
    /** The URL's search, which the tickets on screen were filtered by. */
    q: string;
    /** How many match, or that none do; '' while not searching. */
    note: string;
}) {
    const router = useRouter();
    const [pending, start] = useTransition();
    const [state, set_state] = useState(() => ({ text: q, seen: q, sent: [] as string[] }));
    // Adjusted while rendering (React's "information from previous renders" pattern)
    const next = follow_url(state, q, !pending);
    if (next !== state) set_state(next);
    const input = useRef<HTMLInputElement>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const cancel = () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
    };
    const apply = (text: string) => {
        cancel();
        // Never pull the owner back from a page they've already gone to
        if (window.location.pathname !== '/boards') return;
        const wanted = search_text(text);
        if (wanted === (next.sent.at(-1) ?? next.seen)) return;
        set_state(s => ({ ...s, sent: [...s.sent, wanted] }));
        start(() => router.replace(search_href(window.location.search, wanted), { scroll: false }));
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

    const board_link = (n: number | null, title: string) => (
        <Link key={n ?? 'all'} href={work_href(n, 1, next.text)} onClick={cancel} aria-current={board === n ? 'true' : undefined}>
            {title}
        </Link>
    );

    return (
        <>
            <div className="controls">
                <nav className="seg wrap" aria-label="Boards">
                    {board_link(null, 'All')}
                    {boards.map(b => board_link(b.board, b.title))}
                </nav>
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
            </div>
            {/* Always there, so a screen reader hears it change */}
            <p className="search-note muted" role="status">
                {note}
            </p>
        </>
    );
}
