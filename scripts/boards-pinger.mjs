#!/usr/bin/env node
// The Mac mini's pinger (#77): calls the console's /api/boards/refresh every minute, so Work's
// copy of the boards in InvokeDB stays current when nobody is looking. All the work happens on
// Vercel; this only knocks. If it stops (the Mac mini asleep), Work still works: a visit after a
// gap refreshes first.
//
//   pm2 start scripts/boards-pinger.mjs --name console-pinger && pm2 save
//
// Reads BOARDS_REFRESH_SECRET (the same value as in Vercel) and, optionally,
// BOARDS_REFRESH_URL (default https://console.stevehetzel.com/api/boards/refresh) and
// BOARDS_PING_SECONDS (default 60) from .env.local. Logs one line per call.
//
// After each call it also tells the owner on Telegram, through dash (#213), when an agent's work
// finished or something newly needs them (lib/notify.mjs decides): it reads the boards copy
// with INVOKEDB_API_KEY (or INVOKEDB_BOARDS_KEY), keeps what it saw in NOTIFY_STATE (default
// ~/.console-notify.json) and posts to NOTIFY_URL (default http://127.0.0.1:3001/api/notify).
// Agent PRs merged off the boards (a held PR the owner merged, security-fix, deps-update) aren't
// in the copy, so it also searches GitHub for the repos' owners' `agent-pr` PRs merged in the
// last day, with GITHUB_READ_TOKEN (or GITHUB_TOKEN, or the `gh` login); without one it skips them.
//
// At most every 10 minutes it also says when a scheduled agent (security-fix, deps-update,
// resolve) used Claude in 3 runs in a row with nothing to show (#235): the runs from InvokeDB
// (INVOKEDB_API_KEY), what the pipeline opened and pushed from GitHub (the token above), what it
// saw under `idle` in NOTIFY_STATE. Without both it isn't checked.
//
// NOTIFY_ENABLED=0 turns both off. A failed read or send is logged; the pinger goes on.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { one_per_item } from '../lib/boards-sync.mjs';
import { GitHub, github_token } from '../lib/github.mjs';
import { InvokeDB } from '../lib/invokedb.mjs';
import { live_from_rows } from '../lib/live-copy.mjs';
import {
    IDLE_CHECK_MS,
    MERGED_LOOKBACK_MS,
    MERGED_PRS_QUERY,
    merged_pr_rows,
    merged_prs_query,
    notify_diff,
    notify_enabled,
    read_idle,
    repo_owners
} from '../lib/notify.mjs';
import { TABLE } from '../lib/schema.mjs';

const env_file = fileURLToPath(new URL('../.env.local', import.meta.url));
if (existsSync(env_file)) process.loadEnvFile(env_file);

const url = process.env.BOARDS_REFRESH_URL || 'https://console.stevehetzel.com/api/boards/refresh';
const secret = process.env.BOARDS_REFRESH_SECRET;
const every = Math.max(15, Number(process.env.BOARDS_PING_SECONDS) || 60) * 1000;

if (!secret) {
    console.error('BOARDS_REFRESH_SECRET is not set (put it in .env.local)');
    process.exit(1);
}

async function ping() {
    const started = Date.now();
    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: { authorization: `Bearer ${secret}` },
            signal: AbortSignal.timeout(55_000)
        });
        const body = await res.text();
        console.log(`${new Date().toISOString()} ${res.status} ${Date.now() - started} ms ${body.slice(0, 200)}`);
    } catch (e) {
        console.log(`${new Date().toISOString()} failed after ${Date.now() - started} ms: ${e instanceof Error ? e.message : e}`);
    }
}

const notify_url = process.env.NOTIFY_URL || 'http://127.0.0.1:3001/api/notify';
const notify_state = process.env.NOTIFY_STATE || join(homedir(), '.console-notify.json');
const notify_key = process.env.INVOKEDB_API_KEY || process.env.INVOKEDB_BOARDS_KEY;
const notify_wanted = notify_enabled(process.env.NOTIFY_ENABLED);
const notify_on = notify_wanted && Boolean(notify_key);
if (!notify_wanted) console.log('notify: off (NOTIFY_ENABLED)');
else if (!notify_key) console.log('notify: off (no INVOKEDB_API_KEY or INVOKEDB_BOARDS_KEY)');

function read_token() {
    if (process.env.GITHUB_READ_TOKEN) return process.env.GITHUB_READ_TOKEN;
    try {
        return github_token();
    } catch {
        return null;
    }
}
const gh_token = notify_on ? read_token() : null;
if (notify_on && !gh_token) {
    console.log('notify: agent PRs merged off the boards skipped (no GITHUB_READ_TOKEN or gh login)');
}
// the boards key can't read `runs`, and what a run left is read from GitHub
const idle_on = notify_on && Boolean(process.env.INVOKEDB_API_KEY && gh_token);
if (notify_on && !idle_on) {
    console.log('notify: scheduled agents not checked (needs INVOKEDB_API_KEY and a GitHub token)');
}

const stamp = () => new Date().toISOString();
const message = e => (e instanceof Error ? e.message : String(e));

function read_state() {
    try {
        return JSON.parse(readFileSync(notify_state, 'utf8'));
    } catch {
        return null;
    }
}

/** Writes `changes` into the state file, keeping its other keys as they are now. */
function write_state(changes) {
    writeFileSync(notify_state, JSON.stringify({ ...read_state(), ...changes }));
}

async function send(text) {
    try {
        const res = await fetch(notify_url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text }),
            signal: AbortSignal.timeout(10_000)
        });
        const body = await res.text();
        console.log(`${stamp()} notify ${res.status} ${body.slice(0, 200)}`);
    } catch (e) {
        console.log(`${stamp()} notify failed: ${message(e)}`);
    }
}

/**
 * The owners' agent PRs merged in the last day: [] without a token, null when GitHub failed.
 * @param {any[]} rows the boards copy
 * @param {number} now
 */
async function merged_prs(rows, now) {
    if (!gh_token) return [];
    try {
        const gh = new GitHub(gh_token);
        const nodes = [];
        for (const owner of repo_owners(rows)) {
            const q = merged_prs_query(owner, now - MERGED_LOOKBACK_MS);
            nodes.push(...(await gh.graphql(MERGED_PRS_QUERY, { q })).search.nodes);
        }
        return merged_pr_rows(nodes);
    } catch (e) {
        console.log(`${stamp()} notify: merged PRs not read: ${message(e)}`);
        return null;
    }
}

async function notify() {
    try {
        const db = new InvokeDB({ key: notify_key });
        const [rows, live_rows] = await Promise.all([
            db.query_all(TABLE.board_items),
            db.query_all(TABLE.live_pipeline).catch(() => [])
        ]);
        const now = Date.now();
        const items = one_per_item(rows);
        const { state, messages } = notify_diff(read_state(), items, {
            now,
            live: live_from_rows(live_rows, now),
            merged: await merged_prs(items, now)
        });
        // only its own keys: the scheduled agents' check may have written since the read
        write_state({ at: state.at, done: state.done, needs: state.needs });
        for (const text of messages) await send(text);
    } catch (e) {
        console.log(`${stamp()} notify skipped: ${message(e)}`);
    }
}

let idle_checked = 0;
let idle_checking = false;

async function check_idle() {
    const now = Date.now();
    if (idle_checking || now - idle_checked < IDLE_CHECK_MS) return;
    idle_checked = now;
    idle_checking = true;
    try {
        const { state, messages } = await read_idle(read_state()?.idle, {
            db: new InvokeDB({ key: process.env.INVOKEDB_API_KEY }),
            gh: new GitHub(gh_token),
            now,
            warn: msg => console.log(`${stamp()} notify: scheduled agents not read: ${msg}`)
        });
        write_state({ idle: state });
        for (const text of messages) await send(text);
    } catch (e) {
        console.log(`${stamp()} notify: scheduled agents skipped: ${message(e)}`);
    } finally {
        idle_checking = false;
    }
}

async function tick() {
    await ping();
    if (notify_on) await notify();
    // not awaited: however long it takes, the next ping is on time
    if (idle_on) check_idle();
}

await tick();
setInterval(tick, every);
