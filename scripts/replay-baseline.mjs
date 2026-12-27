#!/usr/bin/env node
// Marks a replay label as a baseline (#289), so a replay that passed stands for `v1` once `v1`
// moves to the commit it ran under, without replaying it again or renaming it.
//
//   npm run replay:baseline -- --label <label> [--without-commit] [--allow-model] [--dry-run]
//
// Refuses (lib/replay.mjs `check_mark`) an unknown label, one without a finished PR for every
// case of its dataset, one whose recorded agent-pipeline commit isn't the one `v1` points to, and
// one replayed with `--model`; --without-commit allows a label with no recorded commit (an older
// replay), --allow-model one whose cases all ran with the same `--model`. Marking a marked
// label again makes it the newest baseline again (after `v1` moves back, say).
// Reads INVOKEDB_API_KEY (writing needs the read-write key) from .env.local; `v1` through `gh`.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { InvokeDB } from '../lib/invokedb.mjs';
import { REPLAY_PROJECT } from '../lib/projects.mjs';
import { BASELINE_USAGE, PIPELINE_REPO, check_mark, mark_record, parse_baseline_args } from '../lib/replay.mjs';
import { TABLE } from '../lib/schema.mjs';

const env_file = fileURLToPath(new URL('../.env.local', import.meta.url));
if (existsSync(env_file)) process.loadEnvFile(env_file);

const args = parse_baseline_args(process.argv.slice(2));
if ('error' in args) {
    console.error(args.error);
    process.exit(2);
}
if (args.help) {
    console.log(BASELINE_USAGE);
    process.exit(0);
}
const label = /** @type {string} */ (args.label);

/** The commit `v1` points to, or null when `gh` can't say */
function v1_commit() {
    try {
        return execFileSync('gh', ['api', `repos/${PIPELINE_REPO}/commits/v1`, '-q', '.sha'], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe']
        }).trim();
    } catch (e) {
        console.error(`replay:baseline: ${String(/** @type {any} */ (e)?.stderr || e).trim()}`);
        return null;
    }
}

try {
    const db = new InvokeDB();
    const [work_items, cases, records] = await Promise.all([
        db.query_all(TABLE.work_items, { filters: [{ column: 'project', op: 'eq', value: REPLAY_PROJECT }] }),
        db.query_all(TABLE.eval_cases),
        db.query_all(TABLE.replays).catch(e => {
            throw new Error(`can't read the replays table (made by node scripts/setup-tables.mjs): ${e.message}`);
        })
    ]);
    const checked = check_mark({
        label,
        work_items,
        cases,
        records,
        v1: v1_commit(),
        without_commit: args.without_commit,
        allow_model: args.allow_model
    });
    if ('error' in checked) throw new Error(checked.error);

    const { datasets, commit, model } = checked;
    const about =
        `${label} (${checked.cases} cases of ${datasets.join(', ')}, ` +
        `${commit ? `commit ${commit}, which is v1` : 'no recorded commit'}` +
        `${model ? `, model ${model}` : ''})`;
    if (args.dry_run) console.log(`Would mark ${about} as a baseline; --dry-run, so nothing is written`);
    else {
        const write = mark_record(records, { label, datasets, marked_at: new Date().toISOString() });
        if ('insert' in write) await db.insert(TABLE.replays, [write.insert]);
        else await db.update(TABLE.replays, [write.update]);
        console.log(`Marked ${about} as a baseline`);
    }
} catch (e) {
    console.error(`replay:baseline: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
}
