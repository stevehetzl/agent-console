'use client';

// The list of a ticket page's sections (#283): links, each section at its own address. It's in
// the page's layout, which doesn't get the search params, so it reads the open one here.
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { TicketChatsCount } from '@/components/ticket-chats';
import { section_href, ticket_section } from '@/lib/ticket-sections.mjs';

export function TicketNav({ sections }: { sections: { tab: string; label: string }[] }) {
    const path = usePathname();
    const open = ticket_section(useSearchParams().get('tab'), sections);
    return (
        <nav className="ticket-nav" aria-label="Ticket sections">
            {sections.map(s => (
                <Link
                    key={s.tab}
                    href={section_href(path, s.tab)}
                    aria-current={s.tab === open ? 'page' : undefined}
                    // The page stays where it is
                    scroll={false}
                >
                    {s.label}
                    {s.tab === 'chats' && <TicketChatsCount />}
                </Link>
            ))}
        </nav>
    );
}
