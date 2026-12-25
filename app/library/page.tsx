import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { Markdown } from '@/components/markdown';
import { chat_doc_href } from '@/lib/chat-tabs.mjs';
import { when } from '@/lib/format';
import { ago, doc_github_url, doc_href, find_doc, is_doc_path, resolve_doc_link } from '@/lib/library.mjs';
import { can_read_library, library_changed, library_text, library_tree } from '@/lib/library-read';
import { bridge_url } from '@/lib/plan-stream.mjs';
import { session } from '@/lib/session';

export const metadata: Metadata = { title: 'Library · agent-console' };

type Props = PageProps<'/library'>;

/**
 * The Library (#228): one document of the private workspace repo, rendered, for the owner only
 * (`/library?doc=<path>`; the tree beside it is app/library/layout.tsx). Read-only. Nothing is
 * read before `session()` says the owner is asking; anyone else gets a card.
 */
export default function LibraryPage({ searchParams }: Props) {
    return (
        <Suspense fallback={<p className="empty">Loading…</p>}>
            <Document searchParams={searchParams} />
        </Suspense>
    );
}

async function Document({ searchParams }: Pick<Props, 'searchParams'>) {
    await connection();
    if (!(await session())) {
        return <div className="card empty">Only the owner can see this page. Sign in first.</div>;
    }
    const { doc } = await searchParams;
    if (doc === undefined) return <div className="card empty">Choose a document to read it here.</div>;
    // Not a document's path at all (`..`, not `.md`, given twice): no document, without asking GitHub
    if (!is_doc_path(doc)) return <NoDocument />;
    if (!can_read_library()) {
        return <div className="card empty">GITHUB_READ_TOKEN isn’t set, so there are no documents here.</div>;
    }
    let tree: Awaited<ReturnType<typeof library_tree>>;
    try {
        tree = await library_tree();
    } catch {
        return <Failed />;
    }
    // Only a file of the repo's own tree is ever read
    const found = find_doc(tree.docs, doc);
    if (!found) return <NoDocument />;
    const [text, changed] = await Promise.all([
        library_text(found.sha).catch(() => null),
        library_changed(found.path)
    ]);
    if (text === null) return <Failed />;

    const paths = new Set(tree.docs.map(d => d.path));
    const resolve = (href: string) => {
        const target = resolve_doc_link(found.path, href, paths);
        return target ? doc_href(target) : null;
    };
    const chat = Boolean(bridge_url(process.env.NEXT_PUBLIC_BRIDGE_URL));

    return (
        <article className="card library-doc">
            <header className="library-doc-head">
                <code className="library-path">{found.path}</code>
                {changed && (
                    <span className="muted">
                        Changed <time dateTime={changed}>{when(changed)} UTC</time> ({ago(changed)})
                    </span>
                )}
                <a href={doc_github_url(found.path)} target="_blank" rel="noopener noreferrer">
                    Open on GitHub
                </a>
                {chat && <Link href={chat_doc_href(found.path)}>Chat about this</Link>}
            </header>
            <Markdown text={text} resolve={resolve} />
        </article>
    );
}

/**
 * A path that isn't one of the repo's documents. Returned, not `notFound()`: Next's not-found
 * boundary resets only when the pathname changes, and every document's is `/library`, so its
 * card would stay up over the next one chosen.
 */
function NoDocument() {
    return (
        <div className="card empty">
            404: there is no such document. <Link href="/library">Back to the Library</Link>.
        </div>
    );
}

function Failed() {
    return (
        <div className="card empty error-box" role="alert">
            Couldn’t read it from GitHub just now. Reload to try again.
        </div>
    );
}
