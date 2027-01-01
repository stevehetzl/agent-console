'use client';

// The page's scrollbar beside the Chat drawer (#511). The window scrolls the page, so its own
// scrollbar is at the window's right edge, past the drawer and next to the chat's. While the
// drawer pushes the page over, that one is hidden and this one stands at the drawer's left edge:
// a strip as tall as the window, holding an empty box as tall as the page, so the browser draws
// its usual scrollbar. Each follows the other. The window still does the scrolling, so links, Back
// and sticky parts work as ever.
//
// It's as wide as the scrollbar in it: nothing when the page fits, when scrollbars lie over the
// page (the Mac's default without a mouse), or when the drawer covers the page (app/globals.css).
// Then the window's own is left alone.
import { useLayoutEffect, useRef } from 'react';

/** On <html> while the window's own scrollbar is hidden */
const ATTR = 'data-page-bar';
/** The room `.shell` keeps for this one */
const WIDTH = '--page-bar-w';

export function PageScrollbar() {
    const bar = useRef<HTMLDivElement>(null);
    const page = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
        const el = bar.current;
        const inner = page.current;
        if (!el || !inner) return;
        const root = document.documentElement;
        // Where each was last put by the other: its scroll event then says nothing new, and
        // answering it would pull back a thumb that has moved on
        let bar_at = -1;
        let page_at = -1;
        const follow_page = () => {
            if (Math.abs(window.scrollY - page_at) < 1) return;
            page_at = -1;
            el.scrollTop = window.scrollY;
            bar_at = el.scrollTop;
        };
        const follow_bar = () => {
            if (Math.abs(el.scrollTop - bar_at) < 1) return;
            bar_at = -1;
            window.scrollTo({ top: el.scrollTop, behavior: 'instant' });
            page_at = window.scrollY;
        };
        const fit = () => {
            inner.style.height = `${root.scrollHeight}px`;
            // Not `auto`, which leaves its scrollbar out of the strip's width
            el.style.overflowY = root.scrollHeight > root.clientHeight ? 'scroll' : 'hidden';
            const width = el.offsetWidth;
            root.style.setProperty(WIDTH, `${width}px`);
            root.toggleAttribute(ATTR, width > 0);
            page_at = -1;
            follow_page();
        };
        fit();
        // The body grows and shrinks with the page
        const seen = new ResizeObserver(fit);
        seen.observe(document.body);
        window.addEventListener('resize', fit);
        window.addEventListener('scroll', follow_page, { passive: true });
        el.addEventListener('scroll', follow_bar, { passive: true });
        return () => {
            seen.disconnect();
            window.removeEventListener('resize', fit);
            window.removeEventListener('scroll', follow_page);
            el.removeEventListener('scroll', follow_bar);
            root.style.removeProperty(WIDTH);
            root.removeAttribute(ATTR);
        };
    }, []);

    // The keyboard scrolls the page itself, so this is no stop for Tab
    return (
        <div ref={bar} className="page-scrollbar" aria-hidden="true" tabIndex={-1}>
            <div ref={page} />
        </div>
    );
}
