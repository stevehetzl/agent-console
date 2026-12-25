import Link from 'next/link';

/** A path that isn't one of the workspace repo's documents (#228), inside the Library's frame. */
export default function NoDocument() {
    return (
        <div className="card empty">
            404: there is no such document. <Link href="/library">Back to the Library</Link>.
        </div>
    );
}
