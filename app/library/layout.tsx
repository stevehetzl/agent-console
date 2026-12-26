import { connection } from 'next/server';
import { Suspense } from 'react';
import { LibraryTabs, LibraryTree } from '@/components/library-tree';
import { projects } from '@/lib/data';
import { context_side, instructions_side, library_sources } from '@/lib/library.mjs';
import { can_read_library, library_readers } from '@/lib/library-read';
import { session } from '@/lib/session';

/**
 * The Library's frame (#228): the two tabs (#273), the shown one's documents on the left and
 * the chosen document (the page) beside them. A layout, so choosing a document keeps the trees
 * as they are and doesn't read them again. The repos include private ones: nothing is read
 * until `session()` says the owner is asking, and the page checks it again for itself.
 */
export default function LibraryLayout({ children }: LayoutProps<'/library'>) {
    return (
        <>
            <h1>Library</h1>
            <Suspense fallback={null}>
                <Tabs />
            </Suspense>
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

/** The tabs, for the owner alone (which one is current is the URL's, read in the browser). */
async function Tabs() {
    await connection();
    return (await session()) ? <LibraryTabs /> : null;
}

async function Documents() {
    await connection();
    // Anyone else gets no list at all (the page shows the card)
    if (!(await session())) return null;
    if (!can_read_library()) return <Side note="GITHUB_READ_TOKEN isn’t set, so there are no documents here." />;
    const [context, instructions] = await Promise.all([context_side(library_readers), read_instructions()]);
    return <LibraryTree context={context} instructions={instructions} />;
}

/** The Instructions tab's tree. Without the projects, the repos that don't depend on them. */
async function read_instructions() {
    const list = await projects().catch(() => null);
    const side = await instructions_side(library_sources(list ?? []), library_readers);
    if (list) return side;
    const missing = 'Couldn’t read the projects from InvokeDB just now, so their repos are missing.';
    return { ...side, failures: [missing, ...side.failures] };
}
