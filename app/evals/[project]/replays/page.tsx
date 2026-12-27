import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { Term } from '@/components/term';
import { eval_cases, project as get_project, replay_marks, work_items } from '@/lib/data';
import { REPLAY_PROJECT } from '@/lib/projects.mjs';
import { against_pair, project_replays, replay_href } from '@/lib/replay.mjs';

type Props = PageProps<'/evals/[project]/replays'>;

/**
 * A project's Replays tab (#206): the replays whose cases came from this project's repo, each
 * label linking to the comparison page under this project (`/evals/<project>/replays/compare`,
 * #212, so the Project menu keeps it), or how to start one when there are none.
 */
export default function ReplaysPage({ params }: Props) {
    return (
        <>
            <p className="page-note">
                Whether a change to the pipeline made the agents worse on this project’s past
                issues: each <Term id="replay">replay</Term> runs them again in a sandbox and judges
                the PRs the same way.
            </p>
            <Suspense fallback={<p className="empty">Loading the replays…</p>}>
                <Replays params={params} />
            </Suspense>
        </>
    );
}

async function Replays({ params }: Pick<Props, 'params'>) {
    await connection();
    const { project: slug } = await params;
    // The sandbox's own project: its replays are the comparison page itself
    if (slug === REPLAY_PROJECT) redirect('/evals/replay');
    const p = await get_project(slug);
    if (!p) notFound();
    const [items, cases, { marks, failed }] = await Promise.all([
        work_items(REPLAY_PROJECT),
        eval_cases(),
        replay_marks()
    ]);
    const r = project_replays(items, cases, p.repo, marks);

    if (!r.labels.length) {
        const dataset = r.datasets[0]?.dataset ?? '<dataset>';
        return (
            <div className="card empty">
                <p>
                    {r.cases
                        ? `No replays of ${p.name}’s ${r.cases} cases yet (${r.datasets
                              .map(d => `${d.dataset}: ${d.cases}`)
                              .join(', ')}).`
                        : `No replay cases come from ${p.repo} yet. Seed a dataset of its past issues first:`}
                </p>
                {r.cases ? null : (
                    <p>
                        <code>
                            node scripts/seed-replay.mjs --dataset {dataset} --project {p.project}
                        </code>
                    </p>
                )}
                <p>
                    Replay the cases under a <Term id="replay_label">label</Term> with{' '}
                    <code>
                        npm run replay -- --dataset {dataset} --label v1-&lt;date&gt; --ref v1
                    </code>{' '}
                    (a baseline), then again with a new label and the <code>--ref</code> (or{' '}
                    <code>--model</code>) to try. The hourly collect and <code>npm run judge</code>{' '}
                    bring the results here and to the <Link href={replay_href({}, p.project)}>comparison</Link>.
                </p>
            </div>
        );
    }

    return (
        <>
            <p className="sub-inline">
                {r.cases} cases from {p.repo} (
                {r.datasets.map(d => `${d.dataset}: ${d.cases}`).join(', ')}).{' '}
                {r.compare?.a && r.compare.b ? (
                    <Link href={replay_href(r.compare, p.project)}>
                        Compare {r.compare.b} with {r.compare.a}
                    </Link>
                ) : (
                    <Link href={replay_href({ b: r.compare?.b }, p.project)}>See the replay</Link>
                )}
                .
            </p>
            <section className="card">
                <h2>
                    <Term id="replay_label">Labels</Term>
                </h2>
                <p className="card-note">
                    Newest first. Each label against the newest baseline before it (a label named{' '}
                    <code>v1…</code> or marked as one) on the comparison page; the oldest baseline
                    has none.
                    {failed ? ' The marks can’t be read, so only the names count.' : null}
                </p>
                <div className="table-wrap">
                    <table>
                        <thead>
                            <tr>
                                <th>Label</th>
                                <th className="r">This project’s cases</th>
                                <th className="r">All its cases</th>
                                <th>Compare</th>
                            </tr>
                        </thead>
                        <tbody>
                            {r.labels.map(l => {
                                const pair = against_pair(r.labels, l.label);
                                return (
                                    <tr key={l.label}>
                                        <td>
                                            <code>{l.label}</code>
                                            {l.baseline ? (
                                                <span className="badge label-marker">baseline</span>
                                            ) : null}
                                        </td>
                                        <td className="r num">{l.cases}</td>
                                        <td className="r num">{l.total}</td>
                                        <td>
                                            {pair ? (
                                                <Link href={replay_href(pair, p.project)}>
                                                    {pair.a ? `against ${pair.a}` : 'open'}
                                                </Link>
                                            ) : (
                                                <span className="muted">–</span>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </section>
        </>
    );
}
