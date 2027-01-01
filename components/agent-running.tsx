'use client';

// How many chats run on the Mac mini, beside the Chat button, and under it the list of them (#496): the mini's own page in
// a small frame, as the console is never told a chat's name. Picking one there opens the panel, whose frame
// already knows which. Closes on Escape, on a click elsewhere and once the chat is locked.
import { useCallback, useEffect, useRef, useState } from 'react';
import { FullRunning, type Counts } from '@/components/full-chat';

/** A click in another frame, the chat's, is only seen as the focus going there. */
function in_other_frame(mine: HTMLElement | null) {
    const at = document.activeElement;
    return at?.tagName === 'IFRAME' && !mine?.contains(at);
}

export function AgentRunning({ url, counts, hidden, onPick }: { url: string; counts: Counts; hidden: boolean; onPick: () => void }) {
    const [open, setOpen] = useState(false);
    const root = useRef<HTMLDivElement | null>(null);
    const button = useRef<HTMLButtonElement | null>(null);
    if (open && (hidden || !counts)) setOpen(false);

    useEffect(() => {
        if (!open) return;
        const outside = (e: PointerEvent) => {
            if (!root.current?.contains(e.target as Node)) setOpen(false);
        };
        const key = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            setOpen(false);
            button.current?.focus();
        };
        const left = () => in_other_frame(root.current) && setOpen(false);
        document.addEventListener('pointerdown', outside);
        document.addEventListener('keydown', key);
        window.addEventListener('blur', left);
        return () => {
            document.removeEventListener('pointerdown', outside);
            document.removeEventListener('keydown', key);
            window.removeEventListener('blur', left);
        };
    }, [open]);

    const said = useCallback(
        (what: 'open' | 'close' | 'left') => {
            // From the list's frame straight to the chat's, this page sees nothing
            if (what === 'left' && !in_other_frame(root.current)) return;
            setOpen(false);
            if (what === 'open') onPick();
            else if (what === 'close') button.current?.focus();
        },
        [onPick]
    );

    // The last one may end while its list is open: that stays until it's closed
    if (!counts || (!counts.running && !open)) return null;
    return (
        <div className="agent-running-box" ref={root} hidden={hidden}>
            <button
                ref={button}
                type="button"
                className={counts.waiting ? 'agent-button agent-running waiting' : 'agent-button agent-running'}
                title={counts.waiting ? `${counts.waiting} waiting for you` : 'Running on the Mac mini'}
                aria-label={`${counts.running} running on the Mac mini${counts.waiting ? `, ${counts.waiting} waiting for you` : ''}`}
                aria-expanded={open}
                onClick={() => setOpen(!open)}
            >
                <span className="agent-running-dot" aria-hidden="true" />
                {counts.running}
            </button>
            {open && (
                <div className="agent-running-list">
                    <FullRunning url={url} onSaid={said} />
                </div>
            )}
        </div>
    );
}
