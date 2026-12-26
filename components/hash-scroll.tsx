'use client';

// `#section` in a Library document (#274). The document streams in after the browser and Next
// have looked for the heading, and an id may also be taken by the console's own page or by a
// document kept hidden from an earlier visit: so this scrolls to the one in its own document,
// once it's here and whenever the address's `#` changes.
import { useEffect, useRef } from 'react';

export function HashScroll({ doc }: { doc: string }) {
    const here = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        const go = () => {
            let id = window.location.hash.slice(1);
            try {
                id = decodeURIComponent(id);
            } catch {
                // Not encoded after all: as written
            }
            if (id) here.current?.closest('article')?.querySelector(`[id="${CSS.escape(id)}"]`)?.scrollIntoView();
        };
        go();
        window.addEventListener('hashchange', go);
        return () => window.removeEventListener('hashchange', go);
    }, [doc]);
    return <span ref={here} hidden />;
}
