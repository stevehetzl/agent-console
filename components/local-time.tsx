'use client';

// Times in the reader's own time zone (#471): every time a page shows goes through here. The
// server can't know the zone, so its HTML says it in UTC, and the browser puts its own in when
// it hydrates. `at` is an InvokeDB date cell, an ISO string or milliseconds.
import { useSyncExternalStore, type ReactNode } from 'react';
import { parse_db_date, recent_age, relative_time, zoned_time } from '@/lib/dates.mjs';

type At = string | number | null | undefined;

const subscribe = () => () => {};

/** The zone to say times in: UTC on the server, undefined (the browser's own) in the browser. */
export function useZone(): string | undefined {
    return useSyncExternalStore(
        subscribe,
        () => undefined,
        () => 'UTC'
    );
}

function iso_of(at: At): string | undefined {
    const ms = typeof at === 'number' ? at : parse_db_date(at);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

/**
 * 'Dec 31, 08:49 EST'. `short` leaves the zone's name to the hover, for a table's column; with
 * `now`, a time in another year says its year.
 */
export function LocalTime({ at, now, short = false }: { at: At; now?: number; short?: boolean }) {
    const zone = useZone();
    const iso = iso_of(at);
    if (!iso) return '–';
    return (
        <time dateTime={iso} title={short ? zoned_time(iso, zone, { now }) : undefined}>
            {zoned_time(iso, zone, { now, name: !short })}
        </time>
    );
}

/** '5 min ago', 'yesterday' or 'Nov 24', with the exact time on hover. */
export function RelativeTime({ at, now }: { at: At; now: number }) {
    const zone = useZone();
    const iso = iso_of(at);
    if (!iso) return '–';
    return (
        <time dateTime={iso} title={zoned_time(iso, zone, { now })}>
            {relative_time(iso, now, zone)}
        </time>
    );
}

/** ' (2 h ago)' after an exact time while it's recent, else nothing. */
export function RecentAge({ at, now }: { at: At; now: number }) {
    const age = recent_age(at, now, useZone());
    return age ? ` (${age})` : null;
}

/** A link to a run on GitHub that says on hover when it started: a `title` can't hold a component. */
export function RunLink({ at, href, className, children }: { at: At; href: string; className?: string; children: ReactNode }) {
    const zone = useZone();
    const started = iso_of(at) ? `, started ${zoned_time(at, zone)}` : '';
    return (
        <a href={href} className={className} title={`The run on GitHub${started}`}>
            {children}
        </a>
    );
}
