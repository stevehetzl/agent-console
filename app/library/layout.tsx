import { connection } from 'next/server';
import { Suspense } from 'react';
import { LibraryTree } from '@/components/library-tree';
import { folder_tree } from '@/lib/library.mjs';
import { can_read_library, library_times, library_tree } from '@/lib/library-read';
import { session } from '@/lib/session';

/**
 * The Library's frame (#228): the workspace repo's documents on the left, the chosen one
 * (the page) beside them. A layout, so choosing a document keeps the tree as it is and doesn't
 * read the times again. The repo is private: the tree is read only after `session()` says the
 * owner is asking, and the page checks it again for itself.
 */
export default function LibraryLayout({ children }: LayoutProps<'/library'>) {
    return (
        <>
            <h1>Library</h1>
            <div className="library">
                <Suspense fallback={<Side note="Loading…" />}>
                    <Documents />
                </Suspense>
                <div className="library-main">{children}</div>
            </div>
        </>
    );
}

function Side({ note }: { note: string }) {
    return (
        <aside className="card library-side" aria-label="Documents">
            <p className="muted library-note">{note}</p>
        </aside>
    );
}

async function Documents() {
    await connection();
    // Anyone else gets no list at all (the page shows the card)
    if (!(await session())) return null;
    if (!can_read_library()) return <Side note="GITHUB_READ_TOKEN isn’t set, so there are no documents here." />;
    let tree: Awaited<ReturnType<typeof library_tree>>;
    try {
        tree = await library_tree();
    } catch {
        return <Side note="Couldn’t read the documents from GitHub just now. Reload to try again." />;
    }
    const times = await library_times(tree.docs.map(d => d.path));
    return <LibraryTree root={folder_tree(tree.docs, times)} truncated={tree.truncated} />;
}
