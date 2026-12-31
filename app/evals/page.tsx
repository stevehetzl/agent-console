import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { BarChart, type BarDay } from '@/components/bar-chart';
import { GapChart, MEDIAN_COLOR, P90_COLOR, type GapPoint } from '@/components/gap-chart';
import { LocalTime } from '@/components/local-time';
import { Term } from '@/components/term';
import { cross_project } from '@/lib/cross-project.mjs';
import { all_runs, projects, work_items } from '@/lib/data';
import {
    evals_href,
    parse_days,
    parse_sort,
    PROJECT_COLUMNS,
    RANGES,
    sort_href,
    sort_projects
} from '@/lib/evals-nav.mjs';
import { day_label, money, percent, project_path, repo_url, short_duration } from '@/lib/format';
import { is_sandbox_project } from '@/lib/projects.mjs';
import { span_label } from '@/lib/stats.mjs';

export const metadata: Metadata = { title: 'Evals · agent-console' };

type Props = PageProps<'/evals'>;

function one(v: string | string[] | undefined): string | undefined {
    return Array.isArray(v) ? v[0] : v;
}

/**
 * Evals' front page (#185): every project at once. Runs, cost, success and time to signal over
 * time across the projects, the tiles for the range, and the table of projects (#49), all
 * over one range (All by default, `?days=7|30|90`).
 */
export default function EvalsPage({ searchParams }: Props) {
    return (
        <>
            <h1>Evals</h1>
            <p className="page-note">
                How the agents do across every <Term id="project">project</Term>: how much they
                run, what they cost, how often they succeed and how long a change takes to reach
                production. Pick a project for its runs, time to signal and judges, or see{' '}
                <Link href="/evals/replay">Replay</Link> for how a change to the pipeline does on
                past issues. New to this? <Link href="/about">Docs</Link> explains the terms.
            </p>
            <Suspense fallback={<p className="empty">Loading projects…</p>}>
                <AllProjects searchParams={searchParams} />
            </Suspense>
        </>
    );
}

async function AllProjects({ searchParams }: Pick<Props, 'searchParams'>) {
    await connection();
    const query = await searchParams;
    const days = parse_days(one(query.days));
    const sort = parse_sort(one(query.sort), one(query.dir));
    // The replay sandbox's runs (#106, #209) are replays, not work: they don't count among the projects
    const list = (await projects()).filter(p => !is_sandbox_project(p));
    if (!list.length) {
        return <div className="card empty">No projects yet (scripts/projects.mjs add).</div>;
    }
    const data = await Promise.all(
        list.map(async p => {
            const [runs, items] = await Promise.all([
                all_runs(p.project),
                p.agent_pr_label ? work_items(p.project) : Promise.resolve([])
            ]);
            return {
                project: p.project,
                name: p.name,
                repo: p.repo,
                agent_pr_label: p.agent_pr_label,
                agent_workflows: p.agent_workflows,
                runs,
                items
            };
        })
    );
    const c = cross_project(data, { days });
    const per = c.size === 'week' ? 'week' : 'day';
    const span = span_label(c.first, c.now);
    const runs_by: BarDay[] = c.buckets.map(b => ({
        day: b.start,
        label: day_label(b.start),
        values: b.runs
    }));
    const cost_by: BarDay[] = c.buckets.map(b => ({
        day: b.start,
        label: day_label(b.start),
        values: b.cost
    }));
    const outcomes_by: BarDay[] = c.buckets.map(b => ({
        day: b.start,
        label: day_label(b.start),
        values: { succeeded: b.succeeded, failed: b.failed },
        empty: b.judged === 0
    }));
    const signal_per = c.signal.size === 'week' ? 'week' : 'day';
    const signal_points: GapPoint[] = c.signal.buckets.map(b => ({
        start: b.start,
        label: day_label(b.start),
        items: b.finished,
        median: b.median,
        p90: b.p90
    }));
    const sorted = sort_projects(c.rows, sort);
    const range_name = days ? `the last ${days} days` : 'all time';

    return (
        <>
            <div className="controls" aria-label="Time range">
                <div className="seg">
                    {RANGES.map(r => (
                        <Link
                            key={r.days}
                            href={evals_href({ days: r.days, sort })}
                            aria-current={r.days === days ? 'true' : undefined}
                        >
                            {r.label}
                        </Link>
                    ))}
                </div>
                <span className="sub-inline">
                    Every project&apos;s agents together, over {range_name}. Days and weeks are UTC.
                </span>
            </div>

            <div className="tiles tiles-3">
                <Tile label={<Term id="run">Agent runs</Term>} value={c.totals.runs.toLocaleString('en-US')} />
                <Tile label={<Term id="cost" />} value={money(c.totals.cost, 0)} />
                <Tile label={<Term id="success_rate" />} value={percent(c.totals.success_rate)} />
                <Tile label="Agent PRs merged" value={c.totals.merged.toLocaleString('en-US')} />
                <Tile
                    label={
                        <>
                            <Term id="median" /> <Term id="time_to_signal">time to signal</Term>
                        </>
                    }
                    value={short_duration(c.totals.signal_median)}
                    note={`${c.totals.signal_finished} reached E2E`}
                />
                <Tile
                    label={<Term id="escape_rate" />}
                    value={percent(c.totals.escape_rate)}
                    note={`${c.totals.escaped} of ${c.totals.decided} decided`}
                />
            </div>

            {c.totals.runs === 0 ? (
                <div className="card empty">No agent runs in this range.</div>
            ) : (
                <>
                    <div className="grid-2">
                        <section className="card">
                            <h2>
                                Runs per {per}, by project <span className="chart-span">{span}</span>
                            </h2>
                            <BarChart
                                title={`Runs per ${per} by project, ${span}`}
                                days={runs_by}
                                series={c.series}
                            />
                        </section>
                        <section className="card">
                            <h2>
                                Cost per {per}, by project <span className="chart-span">{span}</span>
                            </h2>
                            <BarChart
                                title={`Cost per ${per} by project in US dollars, ${span}`}
                                days={cost_by}
                                series={c.series}
                                unit="money"
                            />
                        </section>
                    </div>
                    <div className="grid-2">
                        <section className="card">
                            <h2>
                                Runs succeeded and failed per {per}{' '}
                                <span className="chart-span">{span}</span>
                            </h2>
                            <p className="card-note">
                                <Term id="success_rate" /> over the range is in the tile above.
                            </p>
                            <BarChart
                                title={`Runs succeeded and failed per ${per} across projects, ${span}`}
                                days={outcomes_by}
                                series={[
                                    { key: 'succeeded', label: 'Succeeded', color: 'var(--series-1)' },
                                    { key: 'failed', label: 'Failed', color: 'var(--series-8)' }
                                ]}
                            />
                        </section>
                        <section className="card">
                            <h2>
                                <Term id="time_to_signal">Time to signal</Term> per {signal_per}{' '}
                                {c.signal.items > 0 && (
                                    <span className="chart-span">
                                        {span_label(c.signal.first, c.now)}
                                    </span>
                                )}
                            </h2>
                            {c.signal.items === 0 ? (
                                <p className="empty">
                                    {c.signal.projects
                                        ? 'No work items in this range.'
                                        : 'No project has an agent PR label, so there are no work items to time.'}
                                </p>
                            ) : (
                                <>
                                    <div className="legend">
                                        <span>
                                            <span className="swatch" style={{ background: MEDIAN_COLOR }} />
                                            Median
                                        </span>
                                        <span>
                                            <span className="swatch" style={{ background: P90_COLOR }} />
                                            p90
                                        </span>
                                        <span>labelled → E2E, by the {signal_per} labelled</span>
                                    </div>
                                    <GapChart
                                        title={`Time to signal across projects: median and p90 per ${signal_per}, ${span_label(c.signal.first, c.now)}`}
                                        points={signal_points}
                                    />
                                </>
                            )}
                        </section>
                    </div>
                </>
            )}

            <section className="card">
                <h2>Projects</h2>
                {days > 0 && sorted.some(r => r.quiet) && (
                    <p className="card-note">
                        A project marked <Term id="quiet">quiet</Term> has no run in {range_name}: its
                        row shows the {days} days up to its last run.
                    </p>
                )}
                <div className="table-wrap">
                    <table className="projects-table">
                        <thead>
                            <tr>
                                {PROJECT_COLUMNS.map(col => {
                                    const on = sort.key === col.key;
                                    const arrow = on ? (sort.dir === 'asc' ? ' ↑' : ' ↓') : '';
                                    return (
                                        <th
                                            key={col.key}
                                            className={col.text ? undefined : 'r'}
                                            aria-sort={
                                                on
                                                    ? sort.dir === 'asc'
                                                        ? 'ascending'
                                                        : 'descending'
                                                    : undefined
                                            }
                                        >
                                            <Link href={sort_href(sort, col.key, days)} className="sort">
                                                {col.label}
                                                {arrow}
                                            </Link>
                                        </th>
                                    );
                                })}
                            </tr>
                        </thead>
                        <tbody>
                            {sorted.map(r => (
                                <tr key={r.project}>
                                    <td>
                                        <Link href={project_path(r.project)}>{r.name}</Link>
                                        {r.quiet && (
                                            <span className="flag">
                                                <Term id="quiet">quiet</Term>
                                            </span>
                                        )}
                                    </td>
                                    <td>
                                        <a href={repo_url(r.repo)} className="muted">
                                            {r.repo}
                                        </a>
                                    </td>
                                    <td className="r num">{r.runs.toLocaleString('en-US')}</td>
                                    <td className="r num">{money(r.cost, 0)}</td>
                                    <td className="r num">{percent(r.success_rate)}</td>
                                    <td className="r num">
                                        <LocalTime at={r.last_ms} short />
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </section>
        </>
    );
}

function Tile({ label, value, note }: { label: React.ReactNode; value: string; note?: string }) {
    return (
        <div className="tile">
            <div className="tile-label">{label}</div>
            <div className="tile-value num">{value}</div>
            {note && <div className="tile-note">{note}</div>}
        </div>
    );
}
