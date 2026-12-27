#!/usr/bin/env node
// Prints the New project workflow's summary (#333, lib/new-project.mjs) from the bootstrap's
// `--summary` file.
//
//   node scripts/new-project-summary.mjs <summary.json> <name>

import { readFileSync } from 'node:fs';
import { summary_markdown } from '../lib/new-project.mjs';

const [file, name = ''] = process.argv.slice(2);
let report = null;
try {
    report = JSON.parse(readFileSync(file, 'utf8'));
} catch {
    // No file, or not JSON: the summary says there's no report
}
console.log(summary_markdown(report, name));
