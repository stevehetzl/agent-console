'use client';

// The Library's tabs and left side (#228, #273, app/library/layout.tsx): the shown tab's
// documents as a folder tree with a filter by name (lib/library.mjs). Only the owner's page
// renders them, with the names and times read on the server. Top-level folders and those
// holding the open document start open; a filter opens them all, and a button beside it opens
// or closes them all (#540). Up to 700px wide the tree opens from a button.
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useZone } from '@/components/local-time';
import { zoned_time } from '@/lib/dates.mjs';
import {
    doc_href,
    filter_tree,
    folder_paths,
    folders_of,
    library_view,
    path_of_href,
    type Side,
    type TreeFolder
} from '@/lib/library.mjs';

/** The tab and document the URL names. */
function useView() {
    const params = useSearchParams();
    return library_view({ tab: params.get('tab'), repo: params.get('repo'), doc: params.get('doc') });
}

const TABS = [
    { key: 'context', label: 'Context', href: '/library' },
    { key: 'instructions', label: 'Instructions', href: '/library?tab=instructions' }
];

export function LibraryTabs() {
    const { tab } = useView();
    return (
        <nav className="tabs library-tabs" aria-label="Library">
            {TABS.map(t => (
                <Link key={t.key} href={t.href} aria-current={t.key === tab ? 'page' : undefined}>
                    {t.label}
                </Link>
            ))}
        </nav>
    );
}

export function LibraryTree({ context, instructions }: { context: Side; instructions: Side }) {
    const view = useView();
    const { root, truncated, failures } = view.tab === 'instructions' ? instructions : context;
    const href = view.doc ? doc_href(view.doc, view.repo) : null;
    const current = root && path_of_href(root, href);
    const zone = useZone();
    const [query, setQuery] = useState('');
    // The folders opened or closed by hand, by tab and path
    const [toggled, setToggled] = useState<Record<string, boolean>>({});
    const toggle_key = (path: string) => `${view.tab}:${path}`;
    // The phone's button
    const [open, setOpen] = useState(false);
    // Another document (a link in one, Back): show where it is, and put the phone's tree away
    const [shown, setShown] = useState(href);
    if (shown !== href) {
        setShown(href);
        setOpen(false);
        const holding = folders_of(current).map(toggle_key);
        // Only what was closed by hand: a folder opened by hand or by Expand all stays open after
        setToggled(t => Object.fromEntries(Object.entries(t).filter(([key, on]) => on || !holding.includes(key))));
    }

    const filtering = query.trim() !== '';
    const holding = folders_of(current);
    const is_open = (path: string) =>
        filtering || (toggled[toggle_key(path)] ?? (!path.includes('/') || holding.includes(path)));
    const folders = root ? folder_paths(root) : [];
    // One closed folder is enough for the button to open them all
    const all_open = folders.every(is_open);
    const all_label = all_open ? 'Collapse all' : 'Expand all';

    const list = (node: TreeFolder) => (
        <ul>
            {node.folders.map(f => {
                const unfolded = is_open(f.path);
                return (
                    <li key={`${f.path}/`}>
                        <button
                            type="button"
                            className="library-folder"
                            aria-expanded={unfolded}
                            disabled={filtering}
                            onClick={() => setToggled(t => ({ ...t, [toggle_key(f.path)]: !unfolded }))}
                        >
                            <span aria-hidden="true">{unfolded ? '▾' : '▸'}</span>
                            <span className="library-name">{f.name}</span>
                            <span className="muted num" title={`${f.count} ${f.count === 1 ? 'document' : 'documents'}`}>
                                {f.count}
                            </span>
                        </button>
                        {unfolded && list(f)}
                    </li>
                );
            })}
            {node.files.map(f => (
                <li key={f.path}>
                    <Link
                        href={f.href}
                        className="library-file"
                        aria-current={f.path === current ? 'page' : undefined}
                        onClick={() => setOpen(false)}
                    >
                        <span className="library-name">{f.name}</span>
                        {f.at && (
                            <time className="library-ago" dateTime={f.at} title={`Changed ${zoned_time(f.at, zone)}`}>
                                {f.ago}
                            </time>
                        )}
                    </Link>
                </li>
            ))}
        </ul>
    );

    const tree = root && filter_tree(root, query);
    // Nothing to list isn't worth saying when a failure already says why
    const empty = filtering ? 'No name matches.' : failures.length ? '' : 'No documents.';

    return (
        <aside className="card library-side" aria-label="Documents" data-open={open ? '' : undefined}>
            {/* Outside the tree, so a phone shows them without opening it */}
            {failures.map(failure => (
                <p key={failure} className="library-note library-failure" role="alert">
                    {failure}
                </p>
            ))}
            {root && tree && (
                <>
                    <button
                        type="button"
                        className="library-toggle"
                        aria-expanded={open}
                        aria-controls="library-tree"
                        onClick={() => setOpen(o => !o)}
                    >
                        Documents ({root.count})
                    </button>
                    <div id="library-tree" className="library-tree">
                        <div className="library-tools">
                            {folders.length > 0 && (
                                <button
                                    type="button"
                                    className="library-all"
                                    aria-label={all_label}
                                    title={all_label}
                                    disabled={filtering}
                                    onClick={() =>
                                        setToggled(t => ({
                                            ...t,
                                            ...Object.fromEntries(folders.map(path => [toggle_key(path), !all_open]))
                                        }))
                                    }
                                >
                                    {/* A square with a plus to expand, a minus to collapse */}
                                    <svg
                                        viewBox="0 0 18 18"
                                        fill="none"
                                        stroke="currentColor"
                                        strokeWidth="1.6"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        aria-hidden="true"
                                    >
                                        <rect x="2.5" y="2.5" width="13" height="13" rx="2" />
                                        <path d={all_open ? 'M6 9h6' : 'M6 9h6M9 6v6'} />
                                    </svg>
                                </button>
                            )}
                            <input
                                type="search"
                                className="library-filter"
                                placeholder="Filter by name"
                                aria-label="Filter by name"
                                value={query}
                                onChange={e => setQuery(e.target.value)}
                            />
                        </div>
                        {tree.count ? list(tree) : empty && <p className="muted library-note">{empty}</p>}
                        {truncated && (
                            <p className="muted library-note">
                                GitHub cut the list short, so some documents are missing.
                            </p>
                        )}
                    </div>
                </>
            )}
        </aside>
    );
}
