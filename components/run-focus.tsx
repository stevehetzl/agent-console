'use client';

// The Runs page at phone width (#233), or on a page the Chat drawer narrows (#319), where a run
// opens in place of the list: the link that was focused is then hidden, so choosing a run moves
// focus to the run's heading (and scrolls it into view), and going back moves it to the run's
// row in the list again. Wider, both stay on screen and focus is left alone.
import { useEffect, useRef } from 'react';

/** The width below which the list and the run take turns; globals.css uses the same. */
const NARROW = '(max-width: 900px)';
/** The drawer's mark on a page it narrows, where they take turns too. */
const SQUEEZED = 'data-drawer-narrow';

export function RunFocus({ run }: { run: string }) {
    const last = useRef(run);
    useEffect(() => {
        const before = last.current;
        last.current = run;
        if (before === run) return;
        const turns = window.matchMedia(NARROW).matches || document.documentElement.hasAttribute(SQUEEZED);
        if (!turns) return;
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
