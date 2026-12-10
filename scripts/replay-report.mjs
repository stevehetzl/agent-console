#!/usr/bin/env node
// Two replay labels compared, as Markdown (#203, for the cloud replay's Claude step, #202): the
// same comparison as /evals/replay (#107), from the `replay` project's `work_items` and
// `eval_results` and every `eval_cases` row. Reads only.
//
//   npm run replay:report -- [--a <label>] [--b <label>] [--json]
//
// By default B is the newest label and A the newest baseline (`v1…`). --json prints the same as
// JSON. Reads INVOKEDB_API_KEY (the read-only key is enough) from .env.local or the environment.

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { InvokeDB } from '../lib/invokedb.mjs';
import { REPLAY_PROJECT } from '../lib/projects.mjs';
import { parse_report_args, replay_report, report_markdown, REPORT_USAGE } from '../lib/replay.mjs';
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
    const [items, results, cases] = await Promise.all([
        db.query_all(TABLE.work_items, in_replay),
        db.query_all(TABLE.eval_results, in_replay),
        db.query_all(TABLE.eval_cases)
    ]);
    const report = replay_report(items, results, cases, { a: args.a, b: args.b });
    process.stdout.write(args.json ? `${JSON.stringify(report, null, 2)}\n` : report_markdown(report));
} catch (e) {
    console.error(`replay:report: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
}
