// Pure time-to-signal maths over `work_items` rows (#4): each item's gaps between its steps,
// their median and p90 per day or week, which gap grew, and the slowest items. Dates are
// InvokeDB cells or ISO strings (lib/dates.mjs); days and weeks are UTC.
//
// CI and the review both start when the PR opens and run side by side (the verdict often comes
// before CI finishes), so both are measured from the PR's opening, and the merge from the later
// of the two.
//
// A project is timed to the last step it tracks (#478, `last_step`): E2E, the deploy or the merge.

import { parse_db_date } from './dates.mjs';
import { day_of } from './stats.mjs';

const DAY = 24 * 3600 * 1000;

/** @typedef {'build' | 'ci' | 'review' | 'merge' | 'deploy' | 'e2e' | 'live' | 'total'} GapKey */
/** @typedef {'merge' | 'deploy' | 'e2e'} LastStep */
/** @typedef {{ key: GapKey, label: string, from: string, to: string }} Gap */

/**
 * The gaps, in pipeline order. `total` is the whole way, labelled → E2E passed; `live` ends at
 * the deploy.
 * @type {Gap[]}
 */
export const GAPS = [
    { key: 'build', label: 'Agent builds', from: 'Labelled', to: 'PR opened' },
    { key: 'ci', label: 'CI', from: 'PR opened', to: 'first CI result' },
    { key: 'review', label: 'Review', from: 'PR opened', to: 'first review verdict' },
    { key: 'merge', label: 'To merge', from: 'CI and verdict', to: 'merged' },
    { key: 'deploy', label: 'Deploy', from: 'Merged', to: 'deployed' },
    { key: 'e2e', label: 'E2E', from: 'Deployed', to: 'E2E passed' },
    { key: 'live', label: 'To production', from: 'Labelled', to: 'deployed' },
    { key: 'total', label: 'Total', from: 'Labelled', to: 'E2E passed' }
];

export const GAP_KEYS = GAPS.map(g => g.key);

// Gaps that span several steps: never the step that grew
const SPANS = ['live', 'total'];

/**
 * The last step a project tracks, from its `projects` row: the deploy until an item of it has
 * reached E2E.
 * @param {{ deploy_workflow?: string | null, e2e_workflow?: string | null }} project
 * @param {any[]} items all its `work_items` rows
 * @returns {LastStep}
 */
export function last_step(project, items) {
    if (!project.deploy_workflow) return 'merge';
    return project.e2e_workflow && items.some(i => at(i.e2e_at) !== null) ? 'e2e' : 'deploy';
}

/**
 * The gaps shown for a project timed to `last`, its total ending there.
 * @param {LastStep} last
 * @returns {Gap[]}
 */
export function gaps_to(last) {
    if (last === 'e2e') return GAPS;
    const off = last === 'merge' ? ['deploy', 'e2e', 'live'] : ['e2e', 'live'];
    const to = last === 'merge' ? 'merged' : 'deployed';
    return GAPS.filter(g => !off.includes(g.key)).map(g => (g.key === 'total' ? { ...g, to } : g));
}

function at(value) {
    const ms = parse_db_date(value);
    return Number.isFinite(ms) ? ms : null;
}

/** b − a in ms; null when either is missing. Never below 0 (dates read back to the minute). */
function between(a, b) {
    if (a === null || b === null) return null;
    return Math.max(0, b - a);
}

/**
 * A work item's gaps in ms, each null when a step hasn't happened (or wasn't recorded).
 * @param {any} item
 * @param {LastStep} [last] where its total ends
 */
export function gaps(item, last = 'e2e') {
    const labelled = at(item.labelled_at);
    const opened = at(item.pr_opened_at);
    const ci = at(item.first_ci_at);
    const verdict = at(item.first_verdict_at);
    const merged = at(item.merged_at);
    const deployed = at(item.deployed_at);
    const e2e = at(item.e2e_at);
    const signals = ci !== null && verdict !== null ? Math.max(ci, verdict) : null;
    return {
        build: between(labelled, opened),
        ci: between(opened, ci),
        review: between(opened, verdict),
        merge: between(signals, merged),
        deploy: between(merged, deployed),
        e2e: between(deployed, e2e),
        live: between(labelled, deployed),
        total: between(labelled, { merge: merged, deploy: deployed, e2e }[last])
    };
}

/** When an item started: labelled, or its PR opening for an item never labelled. */
export function started_at(item) {
    return at(item.labelled_at) ?? at(item.pr_opened_at);
}

/**
 * The p-th percentile (0–100) of the finite numbers in `values`, interpolated linearly between
 * the closest ranks (numpy's default); null for none.
 */
export function percentile(values, p) {
    const v = values.filter(x => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
    if (!v.length) return null;
    const rank = (Math.min(100, Math.max(0, p)) / 100) * (v.length - 1);
    const lo = Math.floor(rank);
    const hi = Math.ceil(rank);
    return v[lo] + (v[hi] - v[lo]) * (rank - lo);
}

/** The Monday (UTC) of a date's week, as 'YYYY-MM-DD'. */
export function week_of(ms) {
    const d = new Date(Date.parse(day_of(ms)));
    const back = (d.getUTCDay() + 6) % 7;
    return day_of(d.getTime() - back * DAY);
}

/** Days for a span of up to four weeks, weeks for longer. */
export function bucket_size(first_ms, last_ms) {
    return last_ms - first_ms > 28 * DAY ? 'week' : 'day';
}

/** The start (YYYY-MM-DD) of every day or week from `first_ms` to `last_ms`, oldest first. */
export function bucket_list(first_ms, last_ms, size) {
    const step = size === 'week' ? 7 * DAY : DAY;
    const key = size === 'week' ? week_of : day_of;
    const out = [];
    for (let t = Date.parse(key(first_ms)); t <= last_ms; t += step) out.push(day_of(t));
    return out;
}

function summary(values) {
    const v = values.filter(x => x !== null);
    return { n: v.length, median: percentile(v, 50), p90: percentile(v, 90) };
}

/**
 * The time-to-signal page's numbers.
 * @param {object[]} items `work_items` rows
 * @param {{ days: number, now?: number, last?: LastStep }} o `days`: items started in the last
 *   `days` UTC days (0: all); `last`: the last step the project tracks
 */
export function time_to_signal(items, { days, now = Date.now(), last = 'e2e' }) {
    const from = days ? Date.parse(day_of(now - (days - 1) * DAY)) : -Infinity;
    const picked = items
        .map(item => ({ item, start: started_at(item), gaps: gaps(item, last) }))
        .filter(x => x.start !== null && x.start >= from && x.start <= now);

    const overall = Object.fromEntries(GAP_KEYS.map(k => [k, summary(picked.map(x => x.gaps[k]))]));

    // From the first item in the range, so a range longer than the data has no empty lead-in
    const first = Math.min(now, ...picked.map(x => x.start));
    const size = bucket_size(first, now);
    const key = size === 'week' ? week_of : day_of;
    const buckets = bucket_list(first, now, size).map(start => {
        const mine = picked.filter(x => key(x.start) === start);
        return {
            start,
            items: mine.length,
            gaps: Object.fromEntries(GAP_KEYS.map(k => [k, summary(mine.map(x => x.gaps[k]))]))
        };
    });

    // Items deployed before E2E first ran on this project's deploys can't reach it (#478): they
    // aren't counted as if they should have, and are ranked by their way to production
    const tested = items.filter(i => at(i.e2e_at) !== null).map(i => at(i.deployed_at) ?? Infinity);
    const e2e_since = Math.min(...tested);
    const untested = x => {
        const deployed = at(x.item.deployed_at);
        return last === 'e2e' && x.gaps.total === null && deployed !== null && deployed < e2e_since;
    };
    const length = x => (untested(x) ? x.gaps.live : x.gaps.total);

    const slowest = picked
        .filter(x => length(x) !== null)
        .sort((a, b) => length(b) - length(a))
        .slice(0, 10)
        .map(x => ({
            issue: x.item.issue ?? null,
            pr: x.item.pr,
            outcome: x.item.outcome,
            labelled_at: x.item.labelled_at,
            review_rounds: x.item.review_rounds ?? null,
            repairs: x.item.repairs ?? null,
            gaps: x.gaps
        }));

    return {
        items: picked.length,
        finished: picked.filter(x => x.gaps.total !== null).length,
        untested: picked.filter(untested).length,
        size,
        overall,
        buckets,
        growth: growth(buckets),
        slowest
    };
}

/**
 * Each gap's median in the latest bucket with items against the one before it with items, and
 * the gap that grew the most (null when nothing grew or there aren't two such buckets).
 */
export function growth(buckets) {
    const with_items = buckets.filter(b => b.items > 0);
    if (with_items.length < 2) return { latest: null, previous: null, changes: {}, grew: null };
    const latest = with_items[with_items.length - 1];
    const previous = with_items[with_items.length - 2];
    /** @type {Record<string, number | null>} */
    const changes = {};
    let grew = null;
    for (const k of GAP_KEYS) {
        const a = previous.gaps[k].median;
        const b = latest.gaps[k].median;
        const change = a === null || b === null ? null : b - a;
        changes[k] = change;
        // The whole way grows whenever a step does; name the step
        if (!SPANS.includes(k) && change !== null && change > 0 && (!grew || change > changes[grew]))
            grew = k;
    }
    return { latest: latest.start, previous: previous.start, changes, grew };
}
