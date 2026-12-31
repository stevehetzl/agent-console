'use client';

// A time in the reader's own time zone. The server can't know the zone, so its HTML says it in
// UTC, and the browser puts its own in when it hydrates.
import { useSyncExternalStore } from 'react';
import { zoned_time } from '@/lib/dates.mjs';

const subscribe = () => () => {};

export function LocalTime({ at }: { at: string }) {
    const shown = useSyncExternalStore(
        subscribe,
        () => zoned_time(at),
        () => zoned_time(at, 'UTC')
    );
    return <time dateTime={at}>{shown}</time>;
}
