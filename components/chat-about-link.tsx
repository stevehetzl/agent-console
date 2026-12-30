'use client';

// "Chat about this" (#226, #228) on a ticket's page and in the Library. A plain click opens a new
// chat about it: with Full chat on the Chat page, without it in the Chat panel over the page (#348).
// It stays a real link to the Chat page, which is where a Cmd/Ctrl or middle click, or a click
// before hydration, goes.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { about_of_href, is_plain_click } from '@/lib/chat-tabs.mjs';
import { about_hash, shared_about } from '@/lib/full-chat.mjs';
import { shared_panel } from '@/lib/panel-requests.mjs';

/**
 * `href`: chat_about_href's or chat_doc_href's. `full`: Full chat takes it. `file` is attached to the
 * new chat (#414, why a ticket is stuck); only the panel takes it: Full chat's Claude reads the ticket.
 */
export function ChatAboutLink({
    href,
    full,
    file
}: {
    href: string;
    full: boolean;
    file?: { name: string; media_type: string; data: string };
}) {
    const router = useRouter();
    return (
        <Link
            href={href}
            onClick={e => {
                if (!is_plain_click(e)) return;
                if (full) {
                    // Not by the link's own address: that would load the Chat page's frame again
                    e.preventDefault();
                    shared_about.put(about_hash(about_of_href(href)));
                    router.push('/chat');
                    return;
                }
                const about = { ...about_of_href(href), ...(file ? { files: [file] } : {}) };
                // Without a panel to take it, the link is followed
                if (shared_panel.ask(about)) e.preventDefault();
            }}
        >
            Chat about this
        </Link>
    );
}
