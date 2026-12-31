'use client';

// "Chat about this" (#226, #228) on a ticket's page and in the Library. A plain click opens a new
// chat about it in the Chat panel over the page (#348).
// It stays a real link to the Chat page, which is where a Cmd/Ctrl or middle click, or a click
// before hydration, goes.
import Link from 'next/link';
import { about_of_href, is_plain_click } from '@/lib/chat-links.mjs';
import { shared_panel } from '@/lib/panel-requests.mjs';

/** `href`: chat_about_href's or chat_doc_href's. */
export function ChatAboutLink({ href }: { href: string }) {
    return (
        <Link
            href={href}
            onClick={e => {
                if (!is_plain_click(e)) return;
                // Without a panel to take it, the link is followed
                if (shared_panel.ask(about_of_href(href))) e.preventDefault();
            }}
        >
            Chat about this
        </Link>
    );
}
