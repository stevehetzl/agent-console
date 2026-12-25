// A PR's changes on a ticket's page (#232): its size and state, its description (unless the
// page already shows it) and each changed file, closed until opened, with its patch. The data
// is lib/changes.mjs's, already cut to its limits. A patch is untrusted text: React renders it
// as text, never as HTML.
import { Markdown } from '@/components/markdown';
import { size_text, type ChangedFile, type PrChanges as Changes } from '@/lib/changes.mjs';

const STATE_TONE: Record<Changes['state'], string> = { open: '', merged: 'merged', closed: 'fail' };
const STATUS_TONE: Record<string, string> = { added: 'pass', deleted: 'fail' };

export function PrChanges({ changes, number, summary }: { changes: Changes; number: number; summary: boolean }) {
    const full = `${changes.url}/files`;
    const cut = changes.files_left_out > 0 || changes.files.some(f => f.left_out > 0 || f.clipped);
    return (
        <>
            <p className="changes-size">
                <span>
                    PR{' '}
                    <a href={changes.url} className="num">
                        #{number}
                    </a>
                </span>
                <span className={`badge ${STATE_TONE[changes.state]}`}>{changes.state}</span>
                <span className="num">{size_text(changes)}</span>
                <a href={full}>Full diff on GitHub</a>
            </p>
            {summary &&
                (changes.body.trim() ? (
                    <Markdown text={changes.body} />
                ) : (
                    <p className="muted">No description.</p>
                ))}
            {cut && (
                <p className="changes-cut">
                    This diff is too large to show whole: some of it is left out below.{' '}
                    <a href={full}>See the full diff on GitHub</a>.
                </p>
            )}
            {changes.files.length > 0 && (
                <ul className="changes-files">
                    {changes.files.map(f => (
                        <li key={f.name}>
                            <File file={f} />
                        </li>
                    ))}
                </ul>
            )}
            {changes.files_left_out > 0 && (
                <p className="muted">
                    {changes.files_left_out} more {changes.files_left_out === 1 ? 'file isn’t' : 'files aren’t'} listed.{' '}
                    <a href={full}>See every file on GitHub</a>.
                </p>
            )}
        </>
    );
}

/** A file's row: it opens to its patch, or says why there's none and links GitHub. */
function File({ file }: { file: ChangedFile }) {
    const head = (
        <>
            <span className={`badge ${STATUS_TONE[file.status] ?? ''}`}>{file.status}</span>
            <span className="changes-name">{file.from ? `${file.from} → ${file.name}` : file.name}</span>
            <span className="changes-counts num">
                <span className="added">+{file.additions}</span> <span className="deleted">−{file.deletions}</span>
            </span>
        </>
    );
    if (!file.lines) {
        return (
            <div className="changes-file">
                <div className="changes-head">{head}</div>
                <p className="changes-note muted">
                    {file.note} <a href={file.url}>See it on GitHub</a>.
                </p>
            </div>
        );
    }
    return (
        <details className="changes-file">
            <summary className="changes-head">{head}</summary>
            {file.lines.length > 0 && (
                // Focusable, so the keyboard can scroll long lines sideways
                <div className="diff" tabIndex={0} role="region" aria-label={`Diff of ${file.name}`}>
                    <div className="diff-lines">
                        {file.lines.map((line, i) => (
                            <div key={i} className={`diff-line diff-${line.kind}`}>
                                <span className="diff-sign">{line.sign}</span>
                                {line.text}
                            </div>
                        ))}
                    </div>
                </div>
            )}
            {(file.left_out > 0 || file.clipped) && (
                <p className="changes-note muted">
                    {file.left_out > 0 &&
                        `${file.left_out} more ${file.left_out === 1 ? 'line' : 'lines'} of this file left out. `}
                    {file.clipped && 'Long lines are cut short. '}
                    <a href={file.url}>See its diff on GitHub</a>.
                </p>
            )}
        </details>
    );
}
