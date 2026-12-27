// A list of judgments (#5, #168), shared by the Judges page and a ticket's page on Work (#222):
// each with its PR, issue, judge, outcome (a badge in the outcome's colour), score, reasoning and
// what the judge found.

const VERDICT_WORD: Record<string, string> = {
    met: 'met',
    partly: 'partly',
    not_met: 'not met',
    cannot_tell: 'can’t tell'
};

/** Each outcome's badge colour (#168): an outlined badge with its word. */
const KIND_TONE: Record<string, string> = { failed: 'fail', partly: 'partly', passed: 'pass', none: '' };
const KIND_WORD: Record<string, string> = {
    failed: 'failed',
    partly: 'partly met',
    passed: 'passed',
    none: 'not scored'
};

export type Detail = {
    items?: { text: string; verdict: string; evidence: string }[];
    extras?: { file: string; what: string }[];
    findings?: { file: string; problem: string; severity: string }[];
    tests?: string;
    rating?: number;
};

export type Judgment = {
    pr: number;
    issue?: number | null;
    judge: string;
    label: string;
    kind: string;
    score: number | null;
    reasoning: string;
    details: Detail | null;
};

/** A list of judgments, each with its PR, issue, judge, outcome badge, score and reasoning. */
export function Judgments({ list, repo }: { list: Judgment[]; repo: string }) {
    return (
        <ul className="judgments">
            {list.map(f => (
                <li key={`${f.pr}-${f.judge}`}>
                    <div className="judgment-head">
                        <a href={`${repo}/pull/${f.pr}`}>#{f.pr}</a>
                        {f.issue ? (
                            <span className="muted">
                                {' '}
                                for <a href={`${repo}/issues/${f.issue}`}>#{f.issue}</a>
                            </span>
                        ) : null}
                        <span className="judgment-judge">
                            <span>{f.label}</span>
                            <span className={`badge ${KIND_TONE[f.kind] ?? ''}`}>
                                {KIND_WORD[f.kind] ?? f.kind}
                            </span>
                        </span>
                        <span className="muted num">
                            score {f.score === null ? '–' : f.score.toFixed(2)}
                        </span>
                    </div>
                    <p>{f.reasoning}</p>
                    <Details judge={f.judge} details={f.details} />
                </li>
            ))}
        </ul>
    );
}

/** What a judge found, by judge: the checklist, the extras or the findings. */
function Details({ judge, details }: { judge: string; details: Detail | null }) {
    if (!details) return null;
    if (judge === 'done_when' && details.items?.length) {
        return (
            <details>
                <summary>The checklist</summary>
                <ul>
                    {details.items.map((i, k) => (
                        <li key={k}>
                            <span className={`badge ${i.verdict}`}>
                                {VERDICT_WORD[i.verdict] ?? i.verdict}
                            </span>{' '}
                            {i.text}
                            {i.evidence ? <div className="muted">{i.evidence}</div> : null}
                        </li>
                    ))}
                </ul>
            </details>
        );
    }
    if (judge === 'scope' && details.extras?.length) {
        return (
            <details>
                <summary>Extras ({details.extras.length})</summary>
                <ul>
                    {details.extras.map((e, k) => (
                        <li key={k}>
                            <code>{e.file}</code>: {e.what}
                        </li>
                    ))}
                </ul>
            </details>
        );
    }
    if (judge === 'quality') {
        return (
            <details>
                <summary>
                    Rated {details.rating}/5, tests {details.tests?.replace('_', ' ')}
                    {details.findings?.length ? `, ${details.findings.length} findings` : ''}
                </summary>
                <ul>
                    {(details.findings ?? []).map((f, k) => (
                        <li key={k}>
                            <span className={`badge ${f.severity}`}>{f.severity}</span>{' '}
                            <code>{f.file}</code>: {f.problem}
                        </li>
                    ))}
                </ul>
            </details>
        );
    }
    return null;
}
