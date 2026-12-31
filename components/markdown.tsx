// Markdown from GitHub (issues, comments, documents) (#84): lib/markdown.mjs reads it into plain data and this
// renders that as React elements, so no HTML in it is ever rendered as HTML (React
// escapes every string) and links are only http(s) or mailto, opening in a new tab.
//
// In the Library (#228) `resolve` turns a document's relative links into the Library's own (same
// tab), headings keep their levels, under the page's h1, and hand-wrapped lines are joined. A
// document also shows (#274) its images (`image` says where their bytes are; a click opens one
// full size), checklists as read-only boxes, front matter as a table, and ids on its headings.
// `highlight` colours its code blocks (#325): passed in by the Library's page, never imported
// here, since this component also runs in the browser.
import Link from 'next/link';
import type { ReactNode } from 'react';
import { parse_markdown } from '@/lib/markdown.mjs';

type Inline =
    | { type: 'text'; text: string }
    | { type: 'code'; text: string }
    | { type: 'strong' | 'em' | 'del'; children: Inline[] }
    | { type: 'link'; href: string; children: Inline[]; auto?: boolean; local?: boolean }
    | { type: 'image'; src: string; alt: string }
    | { type: 'br' };

type Block =
    | { type: 'paragraph'; children: Inline[] }
    | { type: 'heading'; level: number; children: Inline[]; id?: string }
    | { type: 'code'; lang: string; text: string }
    | { type: 'quote'; children: Block[] }
    | { type: 'list'; ordered: boolean; start: number; items: Block[][]; checked?: (boolean | null)[] }
    | { type: 'table'; align: Align[]; head: Inline[][]; rows: Inline[][][] }
    | { type: 'front_matter'; rows: { name: string; value: string }[] }
    | { type: 'hr' };

type Align = 'left' | 'center' | 'right' | null;

/** `linked`: inside a link, where an image has none of its own. */
function inlines(list: Inline[], linked = false): ReactNode[] {
    return list.map((n, i) => {
        switch (n.type) {
            case 'text':
                return n.text;
            case 'code':
                return <code key={i}>{n.text}</code>;
            case 'strong':
                return <strong key={i}>{inlines(n.children, linked)}</strong>;
            case 'em':
                return <em key={i}>{inlines(n.children, linked)}</em>;
            case 'del':
                return <del key={i}>{inlines(n.children, linked)}</del>;
            case 'link':
                // A heading of the same document: the browser's own jump (components/hash-scroll.tsx)
                if (n.local && n.href.startsWith('#')) {
                    return (
                        <a key={i} href={n.href}>
                            {inlines(n.children, true)}
                        </a>
                    );
                }
                if (n.local) {
                    return (
                        <Link key={i} href={n.href}>
                            {inlines(n.children, true)}
                        </Link>
                    );
                }
                return (
                    <a key={i} href={n.href} target="_blank" rel="noopener noreferrer">
                        {inlines(n.children, true)}
                    </a>
                );
            case 'image': {
                // Not next/image: its optimiser would fetch without the session and keep a copy
                // eslint-disable-next-line @next/next/no-img-element
                const picture = <img key={i} src={n.src} alt={n.alt} />;
                if (linked) return picture;
                return (
                    <a key={i} href={n.src} target="_blank" rel="noopener noreferrer" className="md-image">
                        {picture}
                    </a>
                );
            }
            case 'br':
                return <br key={i} />;
        }
    });
}

type Highlight = (code: string, lang: string) => ReactNode;

function blocks(list: Block[], asDocument = false, highlight?: Highlight): ReactNode[] {
    return list.map((b, i) => {
        switch (b.type) {
            case 'paragraph':
                return <p key={i}>{inlines(b.children)}</p>;
            case 'heading': {
                // Headings stay small in a comment or an issue; a document keeps its levels
                const H = (asDocument ? `h${Math.min(b.level + 1, 6)}` : b.level <= 2 ? 'h4' : 'h5') as
                    | 'h2'
                    | 'h3'
                    | 'h4'
                    | 'h5'
                    | 'h6';
                return (
                    <H key={i} id={b.id}>
                        {inlines(b.children)}
                    </H>
                );
            }
            case 'code':
                return (
                    <pre key={i} data-lang={b.lang || undefined}>
                        <code>{highlight ? highlight(b.text, b.lang) : b.text}</code>
                    </pre>
                );
            case 'quote':
                return <blockquote key={i}>{blocks(b.children, asDocument, highlight)}</blockquote>;
            case 'list': {
                const items = b.items.map((item, j) => {
                    const checked = b.checked?.[j] ?? null;
                    return (
                        <li key={j} className={checked === null ? undefined : 'task'}>
                            {checked !== null && (
                                <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled
                                    readOnly
                                    aria-label={checked ? 'Done' : 'Not done'}
                                />
                            )}
                            {blocks(item, asDocument, highlight)}
                        </li>
                    );
                });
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
                                            {inlines(cell)}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {b.rows.map((row, r) => (
                                    <tr key={r}>
                                        {row.map((cell, j) => (
                                            <td key={j} style={style(j)}>
                                                {inlines(cell)}
                                            </td>
                                        ))}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                );
            }
            case 'front_matter':
                return (
                    <div key={i} className="md-table md-front">
                        <table>
                            <tbody>
                                {b.rows.map((row, r) => (
                                    <tr key={r}>
                                        <th scope="row">{row.name}</th>
                                        <td>{row.value}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                );
            case 'hr':
                return <hr key={i} />;
        }
    });
}

export function Markdown({
    text,
    resolve,
    image,
    highlight
}: {
    text: string;
    /** A document (#228): where a relative link goes, or null to leave its text */
    resolve?: (href: string) => string | null;
    /** A document's image (#274): where its bytes are, or null to show its alt text */
    image?: (src: string) => string | null;
    /** A code block's text, coloured (#325: lib/highlight.mjs, on the server only) */
    highlight?: Highlight;
}) {
    const parsed = parse_markdown(text, resolve, image) as Block[];
    return <div className="plan-text md">{blocks(parsed, Boolean(resolve), highlight)}</div>;
}
