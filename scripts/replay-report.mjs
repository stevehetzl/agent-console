#!/usr/bin/env node
// Two replay labels compared, as Markdown (#203, for the cloud replay's Claude step, #202): the
// same comparison as /evals/replay (#107), from the `replay` project's `work_items` and
// `eval_results` and every `eval_cases` row. Reads only.
//
//   npm run replay:report -- [--a <label>] [--b <label>] [--json]
//
// By default B is the newest label and A the newest baseline before it (`v1…`, or marked with
// `replay:baseline`, #289). --json prints the same as JSON. Reads INVOKEDB_API_KEY (the read-only key is enough) from .env.local or the environment.

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { InvokeDB } from '../lib/invokedb.mjs';
import { REPLAY_PROJECT } from '../lib/projects.mjs';
import { baseline_marks, parse_report_args, replay_report, report_markdown, REPORT_USAGE } from '../lib/replay.mjs';
import { TABLE } from '../lib/schema.mjs';

const env_file = fileURLToPath(new URL('../.env.local', import.meta.url));
if (existsSync(env_file)) process.loadEnvFile(env_file);

const args = parse_report_args(process.argv.slice(2));
if (args.error) {
    console.error(`${args.error}\n\n${REPORT_USAGE}`);
    process.exit(2);
}
if (args.help) {
    console.log(REPORT_USAGE);
    process.exit(0);
}

try {
    const db = new InvokeDB();
    const in_replay = { filters: [{ column: 'project', op: 'eq', value: REPLAY_PROJECT }] };
    let marks_error = null;
    const [items, results, cases, records] = await Promise.all([
        db.query_all(TABLE.work_items, in_replay),
        db.query_all(TABLE.eval_results, in_replay),
        db.query_all(TABLE.eval_cases),
        // without the marks baselines go by name: the report says so rather than fail
        db.query_all(TABLE.replays).catch(e => {
            marks_error = e instanceof Error ? e.message : String(e);
            return [];
        })
    ]);
    const report = replay_report(items, results, cases, { a: args.a, b: args.b }, { marks: baseline_marks(records) });
    if (marks_error) console.error(`replay:report: can't read the baseline marks: ${marks_error}`);
    if (args.json) process.stdout.write(`${JSON.stringify({ ...report, marks_error }, null, 2)}\n`);
    else {
        if (marks_error)
            process.stdout.write("> Couldn't read the baseline marks, so only labels named v1… count as baselines.\n\n");
        process.stdout.write(report_markdown(report));
    }
} catch (e) {
    console.error(`replay:report: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
}
