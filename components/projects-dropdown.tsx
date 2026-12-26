'use client';

// The multi-select dropdown, shared by the chat's projects (components/chat-projects.tsx, #243),
// Work's filter (components/work-controls.tsx, #269) and Runs' three (components/runs-filters.tsx,
// #271): an outlined button and, under it, a list of checkboxes with "All projects" (or
// `allLabel`) below them, and under that one more box of the caller's (`extra`). The button says
// `full`, or `short` where that doesn't fit its row. What's chosen and whether the list is open
// are the caller's; it closes on Esc and on a press or the focus going outside
// (components/use-dismiss.ts).
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useDismiss } from '@/components/use-dismiss';

export interface ProjectChoice {
    key: string;
    name: string;
    /** The tooltip */
    title: string;
    checked: boolean;
}

export function ProjectsDropdown({
    className,
    choices,
    full,
    short,
    label,
    tooltip,
    arrow = true,
    hint,
    groupLabel = 'Projects',
    allLabel = 'All projects',
    extra,
    open,
    buttonRef,
    onOpen,
    onEscape,
    onToggle,
    onAll
}: {
    /** The wrapper's class, which places it (app/globals.css) */
    className: string;
    choices: ProjectChoice[];
    /** The button's words, and those when `full` doesn't fit */
    full: string;
    short: string;
    /** The button's name for a screen reader */
    label: string;
    tooltip?: string;
    /** Whether the button ends in ▾ */
    arrow?: boolean;
    hint?: string;
    /** The list's name for a screen reader, and the words of its "all" box */
    groupLabel?: string;
    allLabel?: string;
    /** A box of its own under a line at the bottom, not one of the choices */
    extra?: { label: string; checked: boolean; onChange: () => void };
    open: boolean;
    buttonRef: RefObject<HTMLButtonElement | null>;
    onOpen: (open: boolean) => void;
    onEscape: () => void;
    onToggle: (key: string) => void;
    onAll: () => void;
}) {
    const id = useId();
    const row = useRef<HTMLDivElement | null>(null);
    const measure = useRef<HTMLSpanElement | null>(null);
    const menu = useRef<HTMLDivElement | null>(null);
    const [fits, setFits] = useState(true);
    const checked = choices.filter(c => c.checked).length;
    const all = choices.length > 0 && checked === choices.length;

    // Whether the full words fit the row, measured on a hidden copy of the button (again when
    // the row is resized, or a hidden tab shows)
    useLayoutEffect(() => {
        const r = row.current;
        const m = measure.current;
        if (!r || !m) return;
        const check = () => {
            if (!r.clientWidth) return;
            const css = getComputedStyle(r);
            const room = r.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
            setFits(m.offsetWidth <= room);
        };
        check();
        const seen = new ResizeObserver(check);
        seen.observe(r);
        return () => seen.disconnect();
    }, [full]);

    useEffect(() => {
        if (open) menu.current?.querySelector('input')?.focus();
    }, [open]);

    useDismiss(open, [buttonRef, menu], () => onOpen(false), onEscape);

    return (
        <div className={className}>
            <div className="projects-row" ref={row}>
                <button
                    ref={buttonRef}
                    type="button"
                    className="projects-button"
                    aria-expanded={open}
                    aria-controls={open ? id : undefined}
                    aria-label={label}
                    title={tooltip}
                    onClick={() => onOpen(!open)}
                >
                    {fits ? full : short}
                    {arrow && <span aria-hidden="true"> ▾</span>}
                </button>
                <span ref={measure} className="projects-button projects-measure" aria-hidden="true">
                    {full} ▾
                </span>
            </div>
            {open && (
                <div ref={menu} id={id} className="projects-menu" role="group" aria-label={groupLabel}>
                    {choices.map(c => (
                        <label key={c.key} title={c.title}>
                            <input type="checkbox" checked={c.checked} onChange={() => onToggle(c.key)} />
                            {c.name}
                        </label>
                    ))}
                    <label className="projects-all">
                        <input
                            type="checkbox"
                            checked={all}
                            ref={el => {
                                if (el) el.indeterminate = !all && checked > 0;
                            }}
                            onChange={onAll}
                        />
                        {allLabel}
                    </label>
                    {extra && (
                        <label className="projects-extra">
                            <input type="checkbox" checked={extra.checked} onChange={extra.onChange} />
                            {extra.label}
                        </label>
                    )}
                    {hint && <p className="projects-hint">{hint}</p>}
                </div>
            )}
        </div>
    );
}
