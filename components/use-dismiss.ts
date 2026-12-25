'use client';

// How the chat's menus close (#243: the projects' dropdown, the Chat page's history): on Esc, and
// on a press or the focus going outside them. Esc is taken before anything else sees it, so it
// closes the menu without also stopping a running reply.
import { useEffect, useRef, type RefObject } from 'react';

/**
 * While `open`, calls `onOutside` for a press or focus outside every one of `parts` (the menu and
 * its button), and `onEscape` for Esc.
 */
export function useDismiss(
    open: boolean,
    parts: RefObject<HTMLElement | null>[],
    onOutside: () => void,
    onEscape: () => void
) {
    // The latest of each, so the listeners are only added when the menu opens
    const latest = useRef({ parts, onOutside, onEscape });
    useEffect(() => {
        latest.current = { parts, onOutside, onEscape };
    });

    useEffect(() => {
        if (!open) return;
        const outside = (e: Event) => {
            const { parts, onOutside } = latest.current;
            if (!parts.some(p => p.current?.contains(e.target as Node))) onOutside();
        };
        const key = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            const { parts, onOutside, onEscape } = latest.current;
            // A menu out of sight (in the hidden panel) closes and leaves Esc to what's shown
            if (!parts.some(p => p.current?.getClientRects().length)) return onOutside();
            e.preventDefault();
            e.stopPropagation();
            onEscape();
        };
        document.addEventListener('pointerdown', outside, true);
        document.addEventListener('focusin', outside);
        document.addEventListener('keydown', key, true);
        return () => {
            document.removeEventListener('pointerdown', outside, true);
            document.removeEventListener('focusin', outside);
            document.removeEventListener('keydown', key, true);
        };
    }, [open]);
}
