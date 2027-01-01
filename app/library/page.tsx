import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { ChatAboutLink } from '@/components/chat-about-link';
import { CopyButton } from '@/components/copy-button';
import { GitHubLink } from '@/components/github-link';
import { HashScroll } from '@/components/hash-scroll';
import { LocalTime } from '@/components/local-time';
import { Markdown } from '@/components/markdown';
import { chat_doc_href } from '@/lib/chat-links.mjs';
import { projects } from '@/lib/data';
import { full_url } from '@/lib/full-chat.mjs';
import { highlight_code } from '@/lib/highlight.mjs';
import {
    LIBRARY_REPO,
    allowed_docs,
    doc_github_url,
    doc_href,
    doc_link,
    doc_size,
    find_doc,
    github_failure,
    image_href,
    is_doc_path,
    library_sources,
    library_view,
    resolve_doc_link,
    status_of
} from '@/lib/library.mjs';
import { can_read_library, library_changed, library_text, library_tree } from '@/lib/library-read';
import { session } from '@/lib/session';

export const metadata: Metadata = { title: 'Library · agent-console' };

type Props = PageProps<'/library'>;

/**
 * The Library (#228): one document, rendered or (`&view=raw`, #274) as its text, for the owner
 * only (`/library?doc=<path>`, and for instructions `?tab=instructions&repo=<name>&doc=<path>`,
 * #273; the trees beside it are app/library/layout.tsx). Read-only. Nothing is read before
 * `session()` says the owner is asking; anyone else gets a card that says what
 * the Library is (#504), fixed text.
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
        return (
            <div className="card prose">
                <p>
                    The plans, handoffs and instructions behind every project, read from GitHub: what a chat or an
                    agent reads before it starts, and what it leaves for the next one.
                </p>
                <p>
                    The owner browses them here as a tree of folders, reads each one rendered or raw, and can open
                    a chat about it.
                </p>
                <p className="muted">Some of these notes are private, so only the owner can open the Library.</p>
            </div>
        );
    }
    const { doc, repo, tab, view: shown_as } = await searchParams;
    if (doc === undefined) return <div className="card empty">Choose a document to read it here.</div>;
    // Not a document's path at all (`..`, not `.md`, given twice): no document, without asking GitHub
    if (!is_doc_path(doc) || Array.isArray(repo)) return <NoDocument />;
    if (!can_read_library()) {
        return <div className="card empty">GITHUB_READ_TOKEN isn’t set, so there are no documents here.</div>;
    }
    const view = library_view({ tab, repo, doc });
    // The workspace needs no list of projects
    let source = library_sources([])[0];
    let listed = true;
    if (view.repo !== source.key) {
        const list = await projects().catch(() => null);
        listed = list !== null;
        const found = library_sources(list ?? []).find(s => s.key === view.repo);
        if (!found) return listed ? <NoDocument /> : <Unlisted />;
        source = found;
    }
    const name = source.repo === LIBRARY_REPO ? undefined : source.repo;
    let tree: Awaited<ReturnType<typeof library_tree>>;
    try {
        tree = await library_tree(source.repo);
    } catch (error) {
        return <Failed why={github_failure(status_of(error), name)} />;
    }
    // Only a file of the repo's own tree is ever read, and of another repo only its instructions
    const docs = allowed_docs(source, tree.docs);
    const found = find_doc(docs, doc);
    if (!found) return listed ? <NoDocument /> : <Unlisted />;
    const [read, changed] = await Promise.all([
        library_text(source.repo, found.sha).then(
            text => ({ text, why: null }),
            error => ({ text: null, why: github_failure(status_of(error), name) })
        ),
        library_changed(source.repo, found.path)
    ]);
    if (read.text === null) return <Failed why={read.why} />;

    const paths = new Set(docs.map(d => d.path));
    const pictures = new Set(tree.images.map(i => i.path));
    const resolve = (href: string) => doc_link(found.path, href, paths, source.key);
    const image = (src: string) => {
        const target = resolve_doc_link(found.path, src, pictures);
        return target ? image_href(target, source.key) : null;
    };
    const raw = shown_as === 'raw';
    const address = doc_href(found.path, source.key);
    const chat = !!full_url(process.env.FULL_CHAT_URL);
    const full = `${source.key}/${found.path}`;

    return (
        <article className="card library-doc">
            <header className="library-doc-head">
                <div className="library-doc-meta">
                    <div>
                        <code className="library-path">{view.tab === 'instructions' ? full : found.path}</code>
                        {changed && (
                            <span className="muted">
                                Changed <LocalTime at={changed} />
                            </span>
                        )}
                    </div>
                    <div>
                        <span className="muted">{doc_size(read.text)}</span>
                        <GitHubLink href={doc_github_url(found.path, source.repo)} what="this document" />
                        {chat && <ChatAboutLink href={chat_doc_href(found.path, source.repo)} />}
                    </div>
                </div>
                <nav className="seg library-view" aria-label="View">
                    <Link href={address} aria-current={raw ? undefined : 'true'}>
                        Preview
                    </Link>
                    <Link href={`${address}&view=raw`} aria-current={raw ? 'true' : undefined}>
                        Raw
                    </Link>
                </nav>
            </header>
            {raw ? (
                <div className="library-raw">
                    <CopyButton key={full} text={read.text} />
                    {/* In <code>: a file's leading newline isn't lost after <pre> */}
                    <pre>
                        <code>{highlight_code(read.text, 'markdown')}</code>
                    </pre>
                </div>
            ) : (
                <>
                    <Markdown text={read.text} resolve={resolve} image={image} highlight={highlight_code} />
                    <HashScroll doc={full} />
                </>
            )}
        </article>
    );
}

/**
 * A path that isn't one of the Library's documents. Returned, not `notFound()`: Next's not-found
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

/** A project repo's document, when the projects can't be read to say it is one. */
function Unlisted() {
    return (
        <div className="card empty error-box" role="alert">
            Couldn’t read the projects from InvokeDB just now. Reload to try again.
        </div>
    );
}

function Failed({ why }: { why: string | null }) {
    return (
        <div className="card empty error-box" role="alert">
            {why}
        </div>
    );
}
