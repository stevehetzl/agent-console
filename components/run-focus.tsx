'use client';

// The Runs page at phone width (#233), where a run opens in place of the list: the link that was
// focused is then hidden, so choosing a run moves focus to the run's heading (and scrolls it
// into view), and going back moves it to the run's row in the list again. Wider, both stay on
// screen and focus is left alone.
import { useEffect, useRef } from 'react';

/** The width below which the list and the run take turns; globals.css uses the same. */
const NARROW = '(max-width: 900px)';

export function RunFocus({ run }: { run: string }) {
    const last = useRef(run);
    useEffect(() => {
        const before = last.current;
        last.current = run;
        if (before === run || !window.matchMedia(NARROW).matches) return;
        const target = run
            ? document.getElementById('run-heading')
            : document.querySelector<HTMLElement>(`[data-run="${CSS.escape(before)}"]`);
        target?.focus({ preventScroll: true });
        // The whole panel for a run, so "← All runs" above its heading is in view too
        const shown = run ? (target?.closest('.runs-detail') ?? target) : target;
        shown?.scrollIntoView({ block: run ? 'start' : 'center' });
    }, [run]);
    return null;
}
