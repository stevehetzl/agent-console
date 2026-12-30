// A project's name used again (#375). Teardown (#373) removes only the `projects` row, so a new
// project of the same name gets the same slug, and its repo counts its PRs from the start again:
// the old work items and judgments would stand for the new ones. So before a project is added,
// every row still under its slug is moved to a retired slug (`retired_slug`), which no project
// has. Nothing is deleted. `spans` go with their run (`run_id`). Takes an InvokeDB client;
// `add_project` is scripts/projects.mjs `add`, which the New project workflow registers with.

import { is_retired_slug, project_settings, retired_slug } from './projects.mjs';
import { TABLE } from './schema.mjs';
import { is_protected } from './teardown.mjs';

/** The tables whose rows carry their project's slug (`projects` itself aside). */
export const PROJECT_TABLES = [
    TABLE.runs,
    TABLE.work_items,
    TABLE.eval_cases,
    TABLE.eval_results,
    TABLE.scorecards,
    TABLE.scorecard_misses
];

/**
 * A row's update that moves it from `slug` to `to`. A judge result's id starts with the slug
 * (lib/judges.mjs `result_id`), so it moves too; a replay's (`replay:…`) doesn't.
 * @param {string} table
 * @param {Record<string, any>} row
 * @param {string} slug
 * @param {string} to
 */
export function retired_row(table, row, slug, to) {
    const id = String(row.result_id ?? '');
    const renamed = table === TABLE.eval_results && id.startsWith(`${slug}:`);
    return { _id: row._id, project: to, ...(renamed ? { result_id: to + id.slice(slug.length) } : {}) };
}

/**
 * Moves every row under `slug` to a retired slug. Only for a slug with no `projects` row, whose
 * rows can only be a removed project's. Safe to run again after a failure part way.
 * @param {{ db: { query_all: Function, update: Function }, slug: string, now?: Date,
 *   dry_run?: boolean }} o
 * @returns {Promise<{ to: string, counts: Record<string, number> }>} `counts` only of the
 *   tables that had rows
 */
export async function retire_rows({ db, slug, now = new Date(), dry_run = false }) {
    if (!slug || is_retired_slug(slug)) throw new Error(`can't retire the rows of ${JSON.stringify(slug)}`);
    const to = retired_slug(slug, now);
    /** @type {Record<string, number>} */
    const counts = {};
    for (const table of PROJECT_TABLES) {
        const rows = await db.query_all(table, {
            filters: [{ column: 'project', op: 'eq', value: slug }],
            fields: table === TABLE.eval_results ? ['project', 'result_id'] : ['project']
        });
        if (!rows.length) continue;
        counts[table] = rows.length;
        if (!dry_run) await db.update(table, rows.map(r => retired_row(table, r, slug, to)));
    }
    return { to, counts };
}

/**
 * Adds a `projects` row, first moving aside what an earlier project of that slug left, so a
 * failed move adds nothing. A protected repo (lib/teardown.mjs) is never torn down, so rows
 * under its slug are its own and stay. `retired` is null when there was nothing to move.
 * @param {{ db: { query_all: Function, update: Function, insert: Function },
 *   row: Record<string, any>, now?: Date, dry_run?: boolean }} o
 */
export async function add_project({ db, row, now = new Date(), dry_run = false }) {
    const settings = project_settings(row);
    const rows = await db.query_all(TABLE.projects);
    if (rows.some(r => r.project === settings.project)) {
        throw new Error(`${settings.project} exists already; change its row in InvokeDB`);
    }
    const clean = { ...row, agent_workflows: settings.agent_workflows.join(',') };
    const moved = is_protected(settings.repo)
        ? null
        : await retire_rows({ db, slug: settings.project, now, dry_run });
    if (!dry_run) await db.insert(TABLE.projects, [clean]);
    const retired = moved && Object.keys(moved.counts).length ? moved : null;
    return { settings, row: clean, retired };
}
