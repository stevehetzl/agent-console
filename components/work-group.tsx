'use client';

// One of Work's groups (#132): a <details> whose open/closed state is remembered in this
// browser (lib/work-groups.mjs). The server renders it at its default (`default_open`: Done
// closed and the others open, #144; Done open on one of its later pages, so a pager link lands
// on it open); the saved state is applied on mount, and since the state lives here, the 15 s
// refresh (router.refresh()) and Done's pager links (client navigations) keep it. A search
// (#234) shows its matches open without touching any of that.
import { useEffect, useState, type ReactNode } from 'react';
import { follow_search, GROUPS_KEY, group_open, parse_groups, save_group } from '@/lib/work-groups.mjs';

// Browser storage can be missing or refuse (private windows): every group then stays at its default
function load(): string | null {
    try {
        return window.localStorage.getItem(GROUPS_KEY);
    } catch {
        return null;
    }
}
function save(value: string) {
    try {
        window.localStorage.setItem(GROUPS_KEY, value);
    } catch {}
}

export function WorkGroup({
    group,
    default_open,
    search = '',
    hidden = false,
    summary,
    children
}: {
    group: string;
    default_open: boolean;
    /** While searching (#234) the group is open, whatever was saved, and nothing is saved. */
    search?: string;
    /** A group with no match is hidden, not removed, so it keeps its state. */
    hidden?: boolean;
    summary: ReactNode;
    children: ReactNode;
}) {
    const [open, setOpen] = useState(default_open);
    // Closed by the owner during this search; a change of the search forgets it
    const [shut, set_shut] = useState({ search, closed: false });
    // Adjusted while rendering (React's "information from previous renders" pattern)
    const current = follow_search(shut, search);
    if (current !== shut) set_shut(current);
    const shown = search ? !current.closed : open;
    // The default it mounted with: a later navigation (Newer back to Done's first page) doesn't
    // close it
    const [fallback] = useState(default_open);

    // After hydration (the server can't know), apply what this browser saved
    useEffect(() => {
        const frame = requestAnimationFrame(() =>
            setOpen(group_open(parse_groups(load()), group, fallback))
        );
        return () => cancelAnimationFrame(frame);
    }, [group, fallback]);

    return (
        <details
            id={group === 'done' ? 'done' : undefined}
            className="card work-group"
            data-group={group}
            open={shown}
            hidden={hidden}
            onToggle={e => {
                const now = e.currentTarget.open;
                if (now === shown) return;
                if (search) {
                    set_shut({ search, closed: !now });
                    return;
                }
                setOpen(now);
                save(save_group(load(), group, now));
            }}
        >
            <summary>{summary}</summary>
            {children}
        </details>
    );
}
