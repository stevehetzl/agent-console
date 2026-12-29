#!/usr/bin/env node
// Stores one of Switchboard's scorecards (#424, lib/scorecards.mjs): the JSON file that its
// `npm run eval` writes to evals/results/. Run by hand; storing a file again does nothing.
//
//   npm run scorecard -- <file.json> [--dry-run]
//
// Reads INVOKEDB_API_KEY (the read-write key) from .env.local; --dry-run only checks the file
// and needs no key. The tables come from `node scripts/setup-tables.mjs`.

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { InvokeDB } from '../lib/invokedb.mjs';
import { TABLE } from '../lib/schema.mjs';
import { SCORECARD_PROJECT, scorecard_rows, store_scorecard } from '../lib/scorecards.mjs';

const env_file = fileURLToPath(new URL('../.env.local', import.meta.url));
if (existsSync(env_file)) process.loadEnvFile(env_file);

const usage = 'Usage: npm run scorecard -- <file.json> [--dry-run]';
const argv = process.argv.slice(2);
const dry_run = argv.includes('--dry-run');
const rest = argv.filter(a => a !== '--dry-run');

try {
    if (rest.length !== 1 || rest[0].startsWith('--')) throw new Error(usage);
    // npm runs a script in the package's folder: a relative path is from where it was typed
    const path = resolve(process.env.INIT_CWD || process.cwd(), rest[0]);
    const file = JSON.parse(readFileSync(path, 'utf8'));
    const { card, misses } = scorecard_rows(file);
    const what =
        `set version ${card.set_version}, ${card.side} ${card.model}, ${card.ran_at}: ` +
        `${card.passed} of ${card.tickets} passed, ${misses.length} missed`;
    if (dry_run) {
        console.log(`${what}\n--dry-run: nothing written`);
    } else {
        const db = new InvokeDB();
        const projects = await db.query_all(TABLE.projects, {
            filters: [{ column: 'project', op: 'eq', value: SCORECARD_PROJECT }]
        });
        if (!projects.length) {
            throw new Error(
                `No ${SCORECARD_PROJECT} project, so nothing would show it: add it with scripts/projects.mjs first`
            );
        }
        const { stored } = await store_scorecard({ db, file });
        console.log(`${what}\n${stored ? 'Stored' : 'Already stored: nothing changed'}`);
    }
} catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
}
