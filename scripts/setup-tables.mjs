#!/usr/bin/env node
// Makes the tables of lib/schema.mjs in the InvokeDB account through its MCP server
// (create_folder, create_table, add_columns), each table in its folder; the work is in
// lib/setup-tables.mjs. Idempotent: it adds missing tables and columns and never moves, drops or
// changes anything. A table in another folder and a column with another type are reported.
//
//   node scripts/setup-tables.mjs [--dry-run]
//
// Reads INVOKEDB_BASE and INVOKEDB_API_KEY (read-write, all tables) from .env.local.

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setup_tables } from '../lib/setup-tables.mjs';

const env_file = fileURLToPath(new URL('../.env.local', import.meta.url));
if (existsSync(env_file)) process.loadEnvFile(env_file);

const base = (process.env.INVOKEDB_BASE || 'https://api.invokedb.com').replace(/\/+$/, '');
const key = process.env.INVOKEDB_API_KEY;
const dry_run = process.argv.includes('--dry-run');

if (!key) {
    console.error('INVOKEDB_API_KEY is not set (put it in .env.local)');
    process.exit(1);
}

let next_id = 1;

/** Calls one MCP tool and returns its structured result; throws on a tool or protocol error. */
async function call_tool(name, args = {}) {
    const res = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: {
            authorization: `Bearer ${key}`,
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream'
        },
        body: JSON.stringify({
            jsonrpc: '2.0',
            id: next_id++,
            method: 'tools/call',
            params: { name, arguments: args }
        })
    });
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status} ${await res.text()}`);
    const body = await res.json();
    if (body.error) throw new Error(`${name}: ${body.error.message}`);
    const result = body.result;
    if (result.isError) throw new Error(`${name}: ${result.content?.[0]?.text}`);
    return result.structuredContent;
}

const { changes, mismatches } = await setup_tables(call_tool, { dry_run });

console.log(
    changes === 0
        ? 'Nothing to do: every table and column exists.'
        : `${dry_run ? 'Would make' : 'Made'} ${changes} change(s).`
);
if (mismatches) {
    console.warn(`${mismatches} column(s) have another type than the schema; change them in the app.`);
    process.exitCode = 1;
}
