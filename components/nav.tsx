'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Suspense, type ReactNode } from 'react';
import { SECTIONS, section_of } from '@/lib/sidebar.mjs';

/**
 * The sidebar's sections (#49, #223): Evals (every project and each one's pages, under /evals;
 * `/` opens it), Work (/boards, every board, #30, and a ticket's page below it) and About
 * (/about), then `admin`: for the signed-in owner only, the Admin link (#112, from
 * `components/nav-admin.tsx`, a server slot, so this never learns who is signed in). The current
 * section (`section_of`) gets `aria-current="page"`. A project's own pages have their tabs in its
 * header (app/evals/[project]/layout.tsx). `Suspense` shows the links unmarked until the path is
 * known.
 */
export function Nav({ admin }: { admin?: ReactNode }) {
    return (
        <nav className="nav" aria-label="Sections">
            <Suspense fallback={<Links path="" />}>
                <CurrentLinks />
            </Suspense>
            {admin}
        </nav>
    );
}

function CurrentLinks() {
    return <Links path={usePathname()} />;
}

function Links({ path }: { path: string }) {
    const current = section_of(path);
    return (
        <>
            {SECTIONS.filter(s => s.key !== 'admin').map(s => (
                <SectionLink key={s.key} section={s} current={current === s.key} />
            ))}
        </>
    );
}

/** One section's row: its icon and label; collapsed, the label is hidden but still names it. */
function SectionLink({
    section,
    current
}: {
    section: { key: string; label: string; href: string };
    current: boolean;
}) {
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

/** The sidebar's Admin row (#112), marked current on /admin; rendered only for the owner. */
export function AdminLink() {
    return (
        <Suspense fallback={<AdminAnchor path="" />}>
            <CurrentAdmin />
        </Suspense>
    );
}

function CurrentAdmin() {
    return <AdminAnchor path={usePathname()} />;
}

const ADMIN = SECTIONS.find(s => s.key === 'admin') ?? { key: 'admin', label: 'Admin', href: '/admin' };

function AdminAnchor({ path }: { path: string }) {
    return <SectionLink section={ADMIN} current={section_of(path) === 'admin'} />;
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
        case 'about':
            // An i in a circle
            return (
                <svg {...common}>
                    <circle cx="9" cy="9" r="6.5" />
                    <path d="M9 8.2V12.5" />
                    <path d="M9 5.6v.1" />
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
