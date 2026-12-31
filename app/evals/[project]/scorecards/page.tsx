import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { LocalTime } from '@/components/local-time';
import { Term } from '@/components/term';
import { project as get_project, scorecards } from '@/lib/data';
import { duration, repo_url } from '@/lib/format';
import { SCORECARD_PROJECT, SIDE_LABELS, scorecard_versions } from '@/lib/scorecards.mjs';

type Props = PageProps<'/evals/[project]/scorecards'>;

interface Run {
    id: string;
    model: string;
    side: string;
    ran_at: string;
    commit: string;
    dirty: boolean;
    tickets: number;
    set_tickets: number;
    stopped: string;
    passed: number;
    plain: number[];
    hard: number[];
    parts: Record<string, number[]>;
    median_ms: number | null;
    tokens_in: number | null;
    tokens_out: number | null;
    cost_usd: number | null;
    misses: { ticket: string; hard: boolean; lines: string[] }[];
}

interface Version {
    version: number;
    parts: { key: string; label: string }[];
    rows: Run[];
}

/** Switchboard's model scorecards (#424): its project only. */
export default function ScorecardsPage({ params }: Props) {
    return (
        <>
            <p className="page-note">
                Which model does best on Switchboard’s test tickets: each{' '}
                <Term id="scorecard">scored run</Term>, compared only with runs of the same version
                of the set.
            </p>
            <Suspense fallback={<p className="empty">Loading the scorecards…</p>}>
                <Scorecards params={params} />
            </Suspense>
        </>
    );
}

async function Scorecards({ params }: Pick<Props, 'params'>) {
    await connection();
    const { project: slug } = await params;
    if (slug !== SCORECARD_PROJECT) notFound();
    const p = await get_project(slug);
    if (!p) notFound();
    const { cards, misses, failed } = await scorecards(p.project);
    if (failed) {
        return <div className="card empty">The scorecards can’t be read from InvokeDB.</div>;
    }
    const versions = scorecard_versions(cards, misses) as Version[];
    if (!versions.length) {
        return (
            <div className="card empty">
                <p>No scored run yet.</p>
                <p>
                    Score a model in Switchboard with <code>npm run eval -- --side cloud</code> (or{' '}
                    <code>mini</code>), then store the JSON file it writes, from agent-console:{' '}
                    <code>npm run scorecard -- &lt;file&gt;</code>.
                </p>
            </div>
        );
    }
    return versions.map(v => <SetVersion key={v.version} v={v} repo={repo_url(p.repo)} />);
}

const side_label = (side: string) => (SIDE_LABELS as Record<string, string>)[side] ?? side;

const count = (n: number | null) => (n === null ? '–' : n.toLocaleString('en-US'));

/** A ticket's median, finer than `duration`: models differ by tenths of a second. */
const ticket_time = (ms: number | null) =>
    ms !== null && ms >= 1000 && ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : duration(ms);

/** A run of small tickets costs cents or less. */
const run_cost = (usd: number | null) => (usd === null ? '–' : usd === 0 ? '$0' : `$${usd.toFixed(4)}`);

/** One version of the set: a row for each scored run, the models next to each other. */
function SetVersion({ v, repo }: { v: Version; repo: string }) {
    const missed = v.rows.filter(r => r.misses.length);
    return (
        <section className="card">
            <h2>Set version {v.version}</h2>
            <p className="card-note">
                Tickets right out of those that ask it. The median time is a ticket’s; the tokens
                and cost are the whole run’s.
            </p>
            <div className="table-wrap">
                <table className="scorecards">
                    <thead>
                        <tr>
                            <th>Model</th>
                            <th className="r">Passed</th>
                            {v.parts.map(part => (
                                <th key={part.key} className="r">
                                    {part.label}
                                </th>
                            ))}
                            <th className="r">
                                <Term id="median">Median</Term> time
                            </th>
                            <th className="r">Tokens in / out</th>
                            <th className="r">Cost</th>
                            <th>Commit</th>
                        </tr>
                    </thead>
                    <tbody>
                        {v.rows.map(r => (
                            <tr key={r.id}>
                                <td>
                                    <div>
                                        <code>{r.model}</code>
                                    </div>
                                    <div className="muted">
                                        {side_label(r.side)} · <LocalTime at={r.ran_at} short />
                                    </div>
                                </td>
                                <td className="r num">
                                    <div>
                                        {r.passed} of {r.tickets}
                                    </div>
                                    <div className="muted">
                                        plain {r.plain[0]}/{r.plain[1]} · hard {r.hard[0]}/
                                        {r.hard[1]}
                                    </div>
                                    {r.tickets < r.set_tickets ? (
                                        <div
                                            className="scorecard-partial"
                                            title={r.stopped || 'Run with a limit'}
                                        >
                                            only {r.tickets} of {r.set_tickets} tickets
                                        </div>
                                    ) : null}
                                </td>
                                {v.parts.map(part => {
                                    const c = r.parts[part.key];
                                    return (
                                        <td key={part.key} className="r num">
                                            {c ? `${c[0]}/${c[1]}` : '–'}
                                        </td>
                                    );
                                })}
                                <td className="r num">{ticket_time(r.median_ms)}</td>
                                <td className="r num">
                                    {count(r.tokens_in)} / {count(r.tokens_out)}
                                </td>
                                <td className="r num">{run_cost(r.cost_usd)}</td>
                                <td>
                                    {r.commit ? (
                                        <a href={`${repo}/commit/${r.commit}`}>
                                            <code>{r.commit.slice(0, 7)}</code>
                                        </a>
                                    ) : (
                                        '–'
                                    )}
                                    {r.dirty ? (
                                        <div className="muted">with uncommitted changes</div>
                                    ) : null}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            {missed.map(r => (
                <details className="scorecard-misses" key={r.id}>
                    <summary>
                        Misses of <code>{r.model}</code>, {side_label(r.side)}, <LocalTime at={r.ran_at} short /> (
                        {r.misses.length})
                    </summary>
                    <ul>
                        {r.misses.map(m => (
                            <li key={m.ticket}>
                                <code>{m.ticket}</code>
                                {m.hard ? <span className="muted"> hard</span> : null}
                                {m.lines.map((line, i) => (
                                    <div key={i} className="muted">
                                        {line}
                                    </div>
                                ))}
                            </li>
                        ))}
                    </ul>
                </details>
            ))}
        </section>
    );
}
