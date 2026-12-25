'use client';

// The Library's left side (#228, app/library/layout.tsx): the documents as a folder tree with a
// filter by name (lib/library.mjs). Only the owner's page renders it, with the names and times
// read on the server. Top-level folders and those holding the open document start open; a filter
// opens them all. Up to 700px wide the tree opens from a button.
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { doc_href, filter_tree, folders_of, type TreeFolder } from '@/lib/library.mjs';

export function LibraryTree({ root, truncated }: { root: TreeFolder; truncated: boolean }) {
    const current = useSearchParams().get('doc');
    const [query, setQuery] = useState('');
    // The folders opened or closed by hand, by path
    const [toggled, setToggled] = useState<Record<string, boolean>>({});
    // The phone's button
    const [open, setOpen] = useState(false);
    // Another document (a link in one, Back): show where it is, and put the phone's tree away
    const [shown, setShown] = useState(current);
    if (shown !== current) {
        setShown(current);
        setOpen(false);
        const holding = folders_of(current);
        setToggled(t => Object.fromEntries(Object.entries(t).filter(([path]) => !holding.includes(path))));
    }

    const filtering = query.trim() !== '';
    const tree = filter_tree(root, query);
    const holding = folders_of(current);
    const is_open = (folder: TreeFolder, depth: number) =>
        filtering || (toggled[folder.path] ?? (depth === 0 || holding.includes(folder.path)));

    const list = (node: TreeFolder, depth: number) => (
        <ul>
            {node.folders.map(f => {
                const unfolded = is_open(f, depth);
                return (
                    <li key={`${f.path}/`}>
                        <button
                            type="button"
                            className="library-folder"
                            aria-expanded={unfolded}
                            disabled={filtering}
                            onClick={() => setToggled(t => ({ ...t, [f.path]: !unfolded }))}
                        >
                            <span aria-hidden="true">{unfolded ? '▾' : '▸'}</span>
                            <span className="library-name">{f.name}</span>
                            <span className="muted num" title={`${f.count} ${f.count === 1 ? 'document' : 'documents'}`}>
                                {f.count}
                            </span>
                        </button>
                        {unfolded && list(f, depth + 1)}
                    </li>
                );
            })}
            {node.files.map(f => (
                <li key={f.path}>
                    <Link
                        href={doc_href(f.path)}
                        className="library-file"
                        aria-current={f.path === current ? 'page' : undefined}
                        onClick={() => setOpen(false)}
                    >
                        <span className="library-name">{f.name}</span>
                        {f.at && (
                            <time className="library-ago" dateTime={f.at} title={`Changed ${f.at}`}>
                                {f.ago}
                            </time>
                        )}
                    </Link>
                </li>
            ))}
        </ul>
    );

    return (
        <aside className="card library-side" aria-label="Documents" data-open={open ? '' : undefined}>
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
                <input
                    type="search"
                    className="library-filter"
                    placeholder="Filter by name"
                    aria-label="Filter by name"
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                />
                {tree.count ? (
                    list(tree, 0)
                ) : (
                    <p className="muted library-note">{filtering ? 'No name matches.' : 'No documents.'}</p>
                )}
                {truncated && (
                    <p className="muted library-note">GitHub cut the list short, so some documents are missing.</p>
                )}
            </div>
        </aside>
    );
}
