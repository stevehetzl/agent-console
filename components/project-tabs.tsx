'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

/**
 * A project's tabs, the current one marked (a run's page counts as Runs, the replay comparison as
 * Replays). `scorecards` adds Switchboard's model scorecards (#424).
 */
export function ProjectTabs({ base, scorecards = false }: { base: string; scorecards?: boolean }) {
    const path = usePathname();
    const tabs = [
        { href: base, label: 'Overview', on: path === base },
        { href: `${base}/runs`, label: 'Runs', on: path.startsWith(`${base}/runs`) },
        { href: `${base}/signal`, label: 'Time to signal', on: path === `${base}/signal` },
        { href: `${base}/judges`, label: 'Judges', on: path === `${base}/judges` },
        { href: `${base}/replays`, label: 'Replays', on: path.startsWith(`${base}/replays`) }
    ];
    if (scorecards) {
        const href = `${base}/scorecards`;
        tabs.push({ href, label: 'Scorecards', on: path === href });
    }
    return (
        <nav className="tabs" aria-label="Project">
            {tabs.map(t => (
                <Link key={t.href} href={t.href} aria-current={t.on ? 'page' : undefined}>
                    {t.label}
                </Link>
            ))}
        </nav>
    );
}
