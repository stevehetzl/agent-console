// Claude's reply text, and the owner's messages (#98), as Markdown (#84): lib/markdown.mjs reads it into plain data and this
// renders that as React elements, so no HTML in a reply is ever rendered as HTML (React
// escapes every string) and links are only http(s) or mailto, opening in a new tab.
//
// In the chat (#226) `tickets` links the tickets a message mentions (lib/agent-chat.mjs
// `link_tickets`): one with a ticket page to it, in this tab (the Agent panel stays
// mounted as the page changes, so its reply goes on) or, with `newTab` (the Chat page, where
// leaving would cut a streaming reply off), in a new one.
import Link from 'next/link';
import type { ReactNode } from 'react';
import { link_tickets } from '@/lib/agent-chat.mjs';
import { parse_markdown } from '@/lib/markdown.mjs';

type Inline =
    | { type: 'text'; text: string }
    | { type: 'code'; text: string }
    | { type: 'strong' | 'em' | 'del'; children: Inline[] }
    | { type: 'link'; href: string; children: Inline[]; auto?: boolean; ticket?: boolean }
    | { type: 'br' };

type Block =
    | { type: 'paragraph'; children: Inline[] }
    | { type: 'heading'; level: number; children: Inline[] }
    | { type: 'code'; lang: string; text: string }
    | { type: 'quote'; children: Block[] }
    | { type: 'list'; ordered: boolean; start: number; items: Block[][] }
    | { type: 'table'; align: Align[]; head: Inline[][]; rows: Inline[][][] }
    | { type: 'hr' };

type Align = 'left' | 'center' | 'right' | null;

export interface TicketLinks {
    /** `owner/name#n` → its ticket page, for the references that have one */
    pages: Record<string, string>;
    /** Open a ticket page in a new browser tab */
    newTab?: boolean;
}

function inlines(list: Inline[], newTab: boolean): ReactNode[] {
    return list.map((n, i) => {
        switch (n.type) {
            case 'text':
                return n.text;
            case 'code':
                return <code key={i}>{n.text}</code>;
            case 'strong':
                return <strong key={i}>{inlines(n.children, newTab)}</strong>;
            case 'em':
                return <em key={i}>{inlines(n.children, newTab)}</em>;
            case 'del':
                return <del key={i}>{inlines(n.children, newTab)}</del>;
            case 'link':
                if (n.ticket && !newTab) {
                    return (
                        <Link key={i} href={n.href} className="ticket-link">
                            {inlines(n.children, newTab)}
                        </Link>
                    );
                }
                return (
                    <a
                        key={i}
                        href={n.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={n.ticket ? 'ticket-link' : undefined}
                    >
                        {inlines(n.children, newTab)}
                    </a>
                );
            case 'br':
                return <br key={i} />;
        }
    });
}

function blocks(list: Block[], newTab: boolean): ReactNode[] {
    return list.map((b, i) => {
        switch (b.type) {
            case 'paragraph':
                return <p key={i}>{inlines(b.children, newTab)}</p>;
            case 'heading': {
                // Headings stay small inside a chat bubble
                const H = b.level <= 2 ? 'h4' : 'h5';
                return <H key={i}>{inlines(b.children, newTab)}</H>;
            }
            case 'code':
                return (
                    <pre key={i} data-lang={b.lang || undefined}>
                        <code>{b.text}</code>
                    </pre>
                );
            case 'quote':
                return <blockquote key={i}>{blocks(b.children, newTab)}</blockquote>;
            case 'list': {
                const items = b.items.map((item, j) => <li key={j}>{blocks(item, newTab)}</li>);
                return b.ordered ? (
                    <ol key={i} start={b.start === 1 ? undefined : b.start}>
                        {items}
                    </ol>
                ) : (
                    <ul key={i}>{items}</ul>
                );
            }
            case 'table': {
                // A wide table scrolls sideways inside its box, not the panel (#98)
                const style = (j: number) => (b.align[j] ? { textAlign: b.align[j] } : undefined);
                return (
                    <div key={i} className="md-table">
                        <table>
                            <thead>
                                <tr>
                                    {b.head.map((cell, j) => (
                                        <th key={j} style={style(j)}>
                                            {inlines(cell, newTab)}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {b.rows.map((row, r) => (
                                    <tr key={r}>
                                        {row.map((cell, j) => (
                                            <td key={j} style={style(j)}>
                                                {inlines(cell, newTab)}
                                            </td>
                                        ))}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                );
            }
            case 'hr':
                return <hr key={i} />;
        }
    });
}

export function Markdown({ text, tickets }: { text: string; tickets?: TicketLinks }) {
    const parsed = parse_markdown(text) as Block[];
    const shown = tickets ? (link_tickets(parsed, tickets.pages) as Block[]) : parsed;
    return <div className="plan-text md">{blocks(shown, Boolean(tickets?.newTab))}</div>;
}
