import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { Judgments } from '@/components/judgments';
import { Hint, Term } from '@/components/term';
import { eval_results, project as get_project, work_items } from '@/lib/data';
import {
    OUTCOMES,
    SORTS,
    eval_summary,
    judgments_query,
    judgments_search,
    judgments_view
} from '@/lib/eval-stats.mjs';
import { day_label, money, percent, project_path, repo_url } from '@/lib/format';
import { JUDGE_MODEL } from '@/lib/judges.mjs';

type Props = PageProps<'/evals/[project]/judges'>;

export default function JudgesPage({ params, searchParams }: Props) {
    return (
        <>
            <p className="page-note">
                Whether the agents&apos; PRs stay in scope, finish their issue and are good code,
                as scored by LLM judges.
            </p>
            <Suspense fallback={<p className="empty">Loading the judges’ results…</p>}>
                <Judges params={params} searchParams={searchParams} />
            </Suspense>
        </>
    );
}

async function Judges({ params, searchParams }: Pick<Props, 'params' | 'searchParams'>) {
    await connection();
    const { project: slug } = await params;
    const p = await get_project(slug);
    if (!p) notFound();
    const repo = repo_url(p.repo);
    const [results, items, query] = await Promise.all([
        eval_results(p.project),
        work_items(p.project),
        searchParams
    ]);
    const s = eval_summary(results, items);
    const judges = s.per_judge;
    const q = judgments_query(query, judges);
    const v = judgments_view(s.judgments, q, { judges });
    const base = project_path(p.project, '/judges');
    /** A view's URL; a change of filter starts at page 1, and the list stays in view. */
    const href = (change: Partial<typeof q>) => `${base}${judgments_search({ ...q, page: 1, ...change })}#judgments`;

    return (
        <>
            <p className="sub-inline">
                Three LLM <Term id="judge">judges</Term> ({JUDGE_MODEL}) read each finished agent
                PR with its issue and score it. {s.prs} PRs judged,{' '}
                {money(s.cost_usd)} so far. <a href={project_path(p.project, '/runs')}>Runs</a>{' '}
                have the agents’ own cost.
            </p>

            {s.prs === 0 ? (
                <div className="card empty">
                    No PR has been judged yet: run <code>npm run judge</code>.
                </div>
            ) : (
                <>
                    <div className="tiles">
                        {judges.map(j => (
                            <div className="tile" key={j.judge}>
                                <div className="tile-label">
                                    {j.label} <span className="muted">v{j.version}</span>{' '}
                                    <Hint text={j.question} label={`What the ${j.label} judge asks`} />
                                </div>
                                <div className="tile-value num">{percent(j.pass_rate)}</div>
                                <div className="tile-note">
                                    <Link href={`${base}${judgments_search({ judge: j.judge })}#judgments`}>
                                        {j.passed} of {j.decided}
                                    </Link>{' '}
                                    <Term id="pass_rate">passed</Term>
                                    {j.failed ? (
                                        <>
                                            {' · '}
                                            <Link
                                                href={`${base}${judgments_search({ outcome: 'failed', judge: j.judge })}#judgments`}
                                            >
                                                {j.failed} failed
                                            </Link>
                                        </>
                                    ) : null}{' '}
                                    · mean <Term id="score">score</Term>{' '}
                                    {j.mean_score === null ? '–' : j.mean_score.toFixed(2)}
                                    {j.partly ? ` · ${j.partly} of them partly met` : ''}
                                    {j.no_score ? ` · ${j.no_score} not scored` : ''}
                                </div>
                            </div>
                        ))}
                    </div>

                    <section className="card">
                        <h2>
                            <Term id="pass_rate" /> by week
                        </h2>
                        <p className="card-note">
                            By the week the PR merged (or opened, if it was closed), UTC. Each
                            cell is the pass rate and how many PRs it’s over.
                        </p>
                        <div className="table-wrap">
                            <table>
                                <thead>
                                    <tr>
                                        <th>Week of</th>
                                        {judges.map(j => (
                                            <th key={j.judge} className="r">
                                                {j.label}
                                            </th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody>
                                    {[...s.by_week].reverse().map(w => (
                                        <tr key={w.week}>
                                            <td>{day_label(w.week)}</td>
                                            {judges.map(j => {
                                                const c = w.judges[j.judge];
                                                return (
                                                    <td key={j.judge} className="r num">
                                                        {c ? `${percent(c.rate)} (${c.decided})` : '–'}
                                                    </td>
                                                );
                                            })}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </section>

                    <section className="card" id="judgments">
                        <h2>Judgments</h2>
                        <p className="card-note">
                            Every PR each judge scored, with its reasoning; open one for the
                            details it found. Failed is an outright failure (a “Done when” item
                            not met, out of scope, or code quality below 3); partly met passed
                            with a “Done when” item only partly met.
                        </p>
                        <div className="judgment-filters">
                            <Filter
                                label="Outcome"
                                options={OUTCOMES.map(o => ({
                                    key: o.key,
                                    label: o.label,
                                    count: v.counts.outcomes[o.key] ?? 0,
                                    href: href({ outcome: o.key })
                                }))}
                                current={q.outcome}
                            />
                            <Filter
                                label="Judge"
                                options={[
                                    { judge: 'all', label: 'All' },
                                    ...judges
                                ].map(j => ({
                                    key: j.judge,
                                    label: j.label,
                                    count: v.counts.judges[j.judge] ?? 0,
                                    href: href({ judge: j.judge })
                                }))}
                                current={q.judge}
                            />
                            <Filter
                                label="Sort"
                                options={SORTS.map(o => ({ key: o.key, label: o.label, href: href({ sort: o.key }) }))}
                                current={q.sort}
                            />
                        </div>
                        {v.total === 0 ? (
                            <p className="empty">No judgment matches these filters.</p>
                        ) : (
                            <>
                                <p className="muted judgments-count num">
                                    Showing {v.page.start + 1}–{v.page.end} of {v.total}
                                </p>
                                <Judgments list={v.list} repo={repo} />
                                {v.page.pages > 1 ? (
                                    <Pager
                                        page={v.page}
                                        total={v.total}
                                        href={n => `${base}${judgments_search({ ...q, page: n })}#judgments`}
                                    />
                                ) : null}
                            </>
                        )}
                    </section>
                </>
            )}
        </>
    );
}

type Option = { key: string; label: string; href: string; count?: number };

/** One filter (#168): its options as links, the current one marked, each with its count. */
function Filter({ label, options, current }: { label: string; options: Option[]; current: string }) {
    return (
        <div className="judgment-filter">
            <span className="muted">{label}</span>
            <nav className="seg wrap" aria-label={label}>
                {options.map(o => (
                    <Link key={o.key} href={o.href} scroll={false} aria-current={o.key === current ? 'true' : undefined}>
                        {o.label}
                        {o.count === undefined ? null : <span className="muted num"> {o.count}</span>}
                    </Link>
                ))}
            </nav>
        </div>
    );
}

/** The list's pages (#168): Newer and Older around "51–100 of 390". */
function Pager({
    page,
    total,
    href
}: {
    page: { page: number; pages: number; start: number; end: number };
    total: number;
    href: (n: number) => string;
}) {
    const link = (n: number, label: string, rel: 'prev' | 'next') => (
        <Link href={href(n)} rel={rel} scroll={false} className="pager-link">
            {label}
        </Link>
    );
    const off = (label: string) => (
        <span className="pager-link" aria-disabled="true">
            {label}
        </span>
    );
    return (
        <nav className="pager" aria-label="Judgment pages">
            {page.page > 1 ? link(page.page - 1, '‹ Previous', 'prev') : off('‹ Previous')}
            <span className="pager-where muted num">
                {page.start + 1}–{page.end} of {total}
            </span>
            {page.page < page.pages ? link(page.page + 1, 'Next ›', 'next') : off('Next ›')}
        </nav>
    );
}

