'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Fragment, Suspense, useEffect, type ReactNode } from 'react';
import { RobotIcon } from '@/components/robot-icon';
import { SECTIONS, owner_cookie, section_of } from '@/lib/sidebar.mjs';

/**
 * The sidebar's sections (#49, #223), in `SECTIONS`' order: Chat (#225), Evals (every project
 * and each one's pages, under /evals), Work (/boards, every board, #30, and a
 * ticket's page below it), Runs (/runs, every project's agent runs, #233), Library (#228), Settings
 * (#384), Docs (/about) and Admin (#112). Chat, Library and
 * Admin are the signed-in owner's: each one's place is filled by its `owner` slot (from
 * `components/nav-admin.tsx`, server slots, so this never learns who is signed in). The current
 * section (`section_of`) gets `aria-current="page"`. A project's own pages have their tabs in its
 * header (app/evals/[project]/layout.tsx).
 */
export function Nav({ owner }: { owner: Record<string, ReactNode> }) {
    return (
        <nav className="nav" aria-label="Sections">
            {SECTIONS.map(s =>
                s.owner ? <Fragment key={s.key}>{owner[s.key]}</Fragment> : <SectionRow key={s.key} section={s} />
            )}
        </nav>
    );
}

type Section = { key: string; label: string; href: string };

/** A section's row, marked when current; `Suspense` shows it unmarked until the path is known. */
function SectionRow({ section }: { section: Section }) {
    return (
        <Suspense fallback={<SectionLink section={section} current={false} />}>
            <CurrentRow section={section} />
        </Suspense>
    );
}

function CurrentRow({ section }: { section: Section }) {
    return <SectionLink section={section} current={section_of(usePathname()) === section.key} />;
}

/**
 * An owner-only row (Chat, Library or Admin), rendered only for the owner. It keeps the browser's
 * layout hint (lib/sidebar.mjs) set, so the next load has room for it from the start.
 */
export function OwnerLink({ section, hint_seconds }: { section: string; hint_seconds: number }) {
    useEffect(() => {
        document.cookie = owner_cookie(true, hint_seconds);
    }, [hint_seconds]);
    const found = SECTIONS.find(s => s.key === section);
    return found ? <SectionRow section={found} /> : null;
}

/** For anyone else: drops a left-over hint, so no room is kept for links they won't get. */
export function ForgetOwner() {
    useEffect(() => {
        document.cookie = owner_cookie(false);
    }, []);
    return null;
}

/** One section's row: its icon and label; collapsed, the label is hidden but still names it. */
function SectionLink({ section, current }: { section: Section; current: boolean }) {
    return (
        <Link
            href={section.href}
            className="side-link"
            data-tip={section.label}
            aria-current={current ? 'page' : undefined}
        >
            <SectionIcon section={section.key} />
            <span className="side-label">{section.label}</span>
        </Link>
    );
}

/** Small inline icons, one per section, in currentColor. */
function SectionIcon({ section }: { section: string }) {
    const common = {
        className: 'side-icon',
        width: 18,
        height: 18,
        viewBox: '0 0 18 18',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round' as const,
        strokeLinejoin: 'round' as const,
        'aria-hidden': true
    };
    switch (section) {
        case 'evals':
            // A bar chart
            return (
                <svg {...common}>
                    <path d="M3 15h12" />
                    <path d="M5 12V8M9 12V4M13 12V7" />
                </svg>
            );
        case 'work':
            // A board's columns
            return (
                <svg {...common}>
                    <rect x="2.5" y="3" width="13" height="12" rx="2" />
                    <path d="M7 3v12M11 3v12" />
                </svg>
            );
        case 'runs':
            // A pulse
            return (
                <svg {...common}>
                    <path d="M2 9h3l2.5-5.5 3.5 11L13.5 9H16" />
                </svg>
            );
        case 'settings':
            // A gear
            return (
                <svg {...common}>
                    <path d="M7.7 4 7.9 2.1h2.2l.2 1.9 1.3.5 1.5-1.2 1.6 1.6-1.2 1.5.5 1.3 1.9.2v2.2l-1.9.2-.5 1.3 1.2 1.5-1.6 1.6-1.5-1.2-1.3.5-.2 1.9H7.9L7.7 14l-1.3-.5-1.5 1.2-1.6-1.6 1.2-1.5-.5-1.3-1.9-.2V7.9L4 7.7l.5-1.3-1.2-1.5 1.6-1.6 1.5 1.2z" />
                    <circle cx="9" cy="9" r="2.2" />
                </svg>
            );
        case 'about':
            // An i in a circle
            return (
                <svg {...common}>
                    <circle cx="9" cy="9" r="6.5" />
                    <path d="M9 8.2V12.5" />
                    <path d="M9 5.6v.1" />
                </svg>
            );
        case 'chat':
            // The robot, as on the Chat button; its stroke renders 1.6px at 18px, like the others
            return <RobotIcon className={common.className} size={common.width} stroke={(1.6 * 24) / 18} />;
        case 'library':
            // An open book
            return (
                <svg {...common}>
                    <path d="M9 4.5C7.5 3.3 5.5 3 3 3.3v10.5c2.5-.3 4.5 0 6 1.2 1.5-1.2 3.5-1.5 6-1.2V3.3C12.5 3 10.5 3.3 9 4.5z" />
                    <path d="M9 4.5V15" />
                </svg>
            );
        default:
            // Admin: sliders
            return (
                <svg {...common}>
                    <path d="M3 5h6M13 5h2M3 13h2M9 13h6" />
                    <circle cx="11" cy="5" r="2" />
                    <circle cx="7" cy="13" r="2" />
                </svg>
            );
    }
}
