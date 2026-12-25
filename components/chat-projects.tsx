'use client';

// The projects a chat's `#` menu offers tickets from (#243) and its `@` menu files from (#229),
// in the Chat panel and on Chat alike:
// a small button above the conversation, "+ Add projects" or the chosen names (their count when
// they don't fit), opening a list of checkboxes over the conversation. The choice and whether the
// list is open are the chat's (components/agent-chat.tsx: the `#` menu opens it too); the rules
// are lib/agent-chat.mjs's.
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useDismiss } from '@/components/use-dismiss';
import { project_choices, projects_label } from '@/lib/agent-chat.mjs';

export function ChatProjects({
    repos,
    ticked,
    open,
    buttonRef,
    onOpen,
    onEscape,
    onToggle,
    onAll
}: {
    /** The repos on Work */
    repos: string[];
    ticked: string[];
    open: boolean;
    buttonRef: RefObject<HTMLButtonElement | null>;
    onOpen: (open: boolean) => void;
    onEscape: () => void;
    onToggle: (repo: string) => void;
    onAll: () => void;
}) {
    const id = useId();
    const row = useRef<HTMLDivElement | null>(null);
    const measure = useRef<HTMLSpanElement | null>(null);
    const menu = useRef<HTMLDivElement | null>(null);
    const [fits, setFits] = useState(true);
    const choices = project_choices(repos, ticked);
    const names = choices.filter(c => c.checked).map(c => c.name);
    const all = choices.length > 0 && names.length === choices.length;
    const full = projects_label(names, true);

    // Whether every chosen name fits the row, measured on a hidden copy of the button (again when
    // the panel is resized, or a hidden tab shows)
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
        <div className="agent-projects">
            <div className="agent-projects-row" ref={row}>
                <button
                    ref={buttonRef}
                    type="button"
                    className="agent-projects-button"
                    aria-expanded={open}
                    aria-controls={open ? id : undefined}
                    aria-label={names.length ? `Projects: ${full}` : 'Add projects'}
                    title={names.length ? full : undefined}
                    onClick={() => onOpen(!open)}
                >
                    {projects_label(names, fits)}
                    {names.length > 0 && <span aria-hidden="true"> ▾</span>}
                </button>
                <span ref={measure} className="agent-projects-button agent-projects-measure" aria-hidden="true">
                    {full} ▾
                </span>
            </div>
            {open && (
                <div ref={menu} id={id} className="agent-projects-menu" role="group" aria-label="Projects">
                    {choices.map(c => (
                        <label key={c.repo} title={c.repo}>
                            <input type="checkbox" checked={c.checked} onChange={() => onToggle(c.repo)} />
                            {c.name}
                        </label>
                    ))}
                    <label className="agent-projects-all">
                        <input
                            type="checkbox"
                            checked={all}
                            ref={el => {
                                if (el) el.indeterminate = !all && names.length > 0;
                            }}
                            onChange={onAll}
                        />
                        All projects
                    </label>
                    <p className="agent-projects-hint">
                        None picked: # suggests no tickets and @ only your notes. Pick projects to search their
                        tickets with # and their files with @.
                    </p>
                </div>
            )}
        </div>
    );
}
