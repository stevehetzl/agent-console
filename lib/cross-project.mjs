// Evals' front page across every project (#185): runs, cost and success per day or week
// stacked by project, time to signal over every project's work items, the tiles for the whole
// range, and the table's rows. Pure: the page reads each project's runs and work items and
// hands them here. Days and weeks are UTC. The replay sandbox (#106, #209) never counts.

import { parse_db_date } from './dates.mjs';
import { escape_rate } from './escapes.mjs';
import { is_sandbox_project } from './projects.mjs';
import { activity_window, day_of, in_range, overview, success_rate } from './stats.mjs';
import { bucket_list, bucket_size, time_to_signal, week_of } from './time-to-signal.mjs';

const DAY = 24 * 3600 * 1000;

/**
 * @typedef {object} ProjectData
 * @property {string} project the slug
 * @property {string} name
 * @property {string} repo
 * @property {string | null} agent_pr_label without one, a project has no work items to time
 * @property {string[]} [agent_workflows]
 * @property {object[]} runs its `runs` rows
 * @property {object[]} items its `work_items` rows
 */

/**
 * A project's chart colour: a categorical slot by its place in the list of projects, so a
 * project keeps its colour whatever the range.
 * @param {number} index
 */
export function project_color(index) {
    return `var(--series-${(index % 8) + 1})`;
}

/**
 * The table's row for a project over the range: all its runs for All (`days` 0, never quiet),
 * else the `days` days up to now, or, for a project with no run in them, up to its last run
 * (#166's quiet rule).
 * @param {ProjectData} p
 * @param {{ days: number, now?: number }} o
 */
export function project_row(p, { days, now = Date.now() }) {
    const w = activity_window(p.runs, { days, now });
    const o = overview(p.runs, { days, now: w.end, order: p.agent_workflows });
    return {
        project: p.project,
        name: p.name,
        repo: p.repo,
        runs: o.totals.runs,
        cost: o.totals.cost,
        success_rate: o.totals.success_rate,
        last_ms: w.last,
        quiet: w.moved
    };
}

/**
 * Every project's numbers over one range up to `now` (no quiet rule: a project with nothing in
 * the range adds nothing, so the charts show what really happened then).
 * @param {ProjectData[]} projects in the table's order
 * @param {{ days: number, now?: number }} o `days`: 7, 30, 90, or 0 for All
 */
export function cross_project(projects, { days, now = Date.now() }) {
    const list = projects.filter(p => !is_sandbox_project(p));
    const series = list.map((p, i) => ({ key: p.project, label: p.name, color: project_color(i) }));

    const picked = list.flatMap(p =>
        in_range(p.runs, days, now)
            .map(r => ({ run: r, project: p.project, at: parse_db_date(r.started_at) }))
            .filter(x => Number.isFinite(x.at) && x.at <= now)
    );
    const start = days ? Date.parse(day_of(now - (days - 1) * DAY)) : null;
    const first = start ?? Math.min(now, ...picked.map(x => x.at));
    const size = bucket_size(first, now);
    const key = size === 'week' ? week_of : day_of;
    const zero = () => Object.fromEntries(list.map(p => [p.project, 0]));
    const buckets = bucket_list(first, now, size).map(s => ({
        start: s,
        runs: zero(),
        cost: zero(),
        /** @type {object[]} */
        list: []
    }));
    const index = new Map(buckets.map((b, i) => [b.start, i]));
    for (const x of picked) {
        const i = index.get(key(x.at));
        if (i === undefined) continue;
        buckets[i].runs[x.project] += 1;
        buckets[i].cost[x.project] += Number(x.run.cost_usd) || 0;
        buckets[i].list.push(x.run);
    }
    const run_buckets = buckets.map(({ list: runs, ...b }) => ({
        ...b,
        success_rate: success_rate(runs),
        judged: runs.filter(r => r.outcome === 'success' || r.outcome === 'error').length,
        // The runs success_rate counts (#219); cancelled and other outcomes are in neither
        succeeded: runs.filter(r => r.outcome === 'success').length,
        failed: runs.filter(r => r.outcome === 'error').length
    }));
    const runs = picked.map(x => x.run);

    // Work items only of projects with an agent PR label (the others have none to time)
    const items = list.filter(p => p.agent_pr_label).flatMap(p => p.items);
    const t = time_to_signal(items, { days, now });
    const e = escape_rate(items, { days, now });
    const from = start ?? -Infinity;
    const merged = items.filter(item => {
        const at = parse_db_date(item.merged_at);
        return Number.isFinite(at) && at >= from && at <= now;
    }).length;

    return {
        days,
        now,
        first,
        size,
        // Only the projects with a run in the range get a series (and a legend entry)
        series: series.filter(s => picked.some(x => x.project === s.key)),
        buckets: run_buckets,
        totals: {
            runs: runs.length,
            cost: runs.reduce((s, r) => s + (Number(r.cost_usd) || 0), 0),
            success_rate: success_rate(runs),
            merged,
            signal_median: t.overall.total.median,
            signal_finished: t.finished,
            escape_rate: e.rate,
            escaped: e.escaped,
            decided: e.decided
        },
        signal: {
            projects: list.filter(p => p.agent_pr_label).length,
            items: t.items,
            finished: t.finished,
            size: t.size,
            first: t.buckets.length ? Date.parse(t.buckets[0].start) : now,
            buckets: t.buckets.map(b => ({
                start: b.start,
                items: b.items,
                finished: b.gaps.total.n,
                median: b.gaps.total.median,
                p90: b.gaps.total.p90
            }))
        },
        rows: list.map(p => project_row(p, { days, now }))
    };
}
