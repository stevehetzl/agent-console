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
// NOTIFY_ENABLED=0 turns it off. A failed read or send is logged; the pinger goes on.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { one_per_item } from '../lib/boards-sync.mjs';
import { InvokeDB } from '../lib/invokedb.mjs';
import { live_from_rows } from '../lib/live-copy.mjs';
import { notify_diff, notify_enabled } from '../lib/notify.mjs';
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

const stamp = () => new Date().toISOString();
const message = e => (e instanceof Error ? e.message : String(e));

function read_state() {
    try {
        return JSON.parse(readFileSync(notify_state, 'utf8'));
    } catch {
        return null;
    }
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

async function notify() {
    try {
        const db = new InvokeDB({ key: notify_key });
        const [rows, live_rows] = await Promise.all([
            db.query_all(TABLE.board_items),
            db.query_all(TABLE.live_pipeline).catch(() => [])
        ]);
        const now = Date.now();
        const { state, messages } = notify_diff(read_state(), one_per_item(rows), {
            now,
            live: live_from_rows(live_rows, now)
        });
        writeFileSync(notify_state, JSON.stringify(state));
        for (const text of messages) await send(text);
    } catch (e) {
        console.log(`${stamp()} notify skipped: ${message(e)}`);
    }
}

async function tick() {
    await ping();
    if (notify_on) await notify();
}

await tick();
setInterval(tick, every);
