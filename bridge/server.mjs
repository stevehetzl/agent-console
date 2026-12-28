#!/usr/bin/env node
// The bridge (#43): lets the console's "Plan with Claude" panel use Claude Code on this Mac
// (the owner's subscription). Listens on 127.0.0.1 only; `tailscale serve` makes it reachable
// from the owner's tailnet over HTTPS and adds the Tailscale-User-Login header it checks.
// Claude gets read-only tools (and web pages only on sites the owner linked); it drafts issues,
// it never writes. See bridge/README.md.
//
//   BRIDGE_OWNER=<tailscale login> node bridge/server.mjs

import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    DISCOVER_MS,
    MAX_BODY,
    add_created_ticket,
    begin_turn,
    claude_args,
    claude_stdin,
    conversation_list,
    cors_headers,
    discover_args,
    draft_repos,
    extract_drafts,
    file_query,
    found_mirrors,
    found_repos,
    held_repos,
    is_conversation_id,
    linked_hosts,
    listed_repos,
    new_conversation,
    parse_conversation,
    plan_request,
    record_event,
    refuse,
    repo_dates,
    search_files,
    settings,
    sse,
    stream_events,
    sync_commands,
    ticket_request,
    turn_refusal
} from './lib.mjs';
import { clone_cleaner } from './clones.mjs';
import { file_lister } from './files.mjs';
import { write_title } from './title.mjs';

// bridge/.env (gitignored) holds BRIDGE_OWNER and any other BRIDGE_* settings for this Mac
const env_file = fileURLToPath(new URL('./.env', import.meta.url));
if (existsSync(env_file)) process.loadEnvFile(env_file);

const s = settings();
if (!s.owner) {
    console.error('Set BRIDGE_OWNER to your Tailscale login (e.g. you@example.com)');
    process.exit(1);
}
const SYSTEM_PROMPT = readFileSync(fileURLToPath(new URL('./planner-prompt.md', import.meta.url)), 'utf8');
const CLAUDE = process.env.BRIDGE_CLAUDE || 'claude';
// Every turn runs in this empty folder (#63): the same one each time, so --resume finds the
// session, and nothing in it to read; the repos are reached by absolute path
mkdirSync(s.workdir, { recursive: true });
// Conversations (#80), one JSON file each, beside the work folder (never in it)
mkdirSync(s.conversations, { recursive: true, mode: 0o700 });

// The turns in progress (#400), one a conversation and at most s.max_turns, by conversation id:
// `{ id, done, rename, add_ticket }`. Each keeps its own copy of its conversation and holds its
// place until its claude has exited
const turns = new Map();

// The bridge's own clones of the repos (#103), reset to GitHub's default branch every
// s.sync_ms, never while a turn is reading them. Turns that overlap for longer than s.stale_ms
// would keep them from ever being reset, so then no new turn starts until the running ones end
// and a whole round has run (`holding`)
mkdirSync(s.mirrors, { recursive: true, mode: 0o700 });
/** Each repo's last sync: { synced_at, error }. */
const mirrors = {};
/** The clones' file names for `GET /files` (#229), read again after each sync. */
const files = file_lister();
/** The sync in progress, if any: a turn waits for it, so it never reads a folder mid-reset. */
let syncing = null;
/** When every clone was last synced in one round (at first, the start). */
let synced = Date.now();
const overdue = () => Date.now() - synced > s.stale_ms;
/** New turns wait: the copies are overdue, and are reset once the running turns end. */
let holding = false;

const git = args =>
    new Promise((resolve, reject) =>
        execFile('git', args, { timeout: 120_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (e, _o, err) =>
            e ? reject(new Error(String(err || e.message).trim().slice(0, 300))) : resolve()
        )
    );

function sync_mirrors() {
    if (turns.size && overdue()) holding = true;
    if (syncing || turns.size) return;
    syncing = sync_all()
        .then(whole => {
            if (!whole) return;
            synced = Date.now();
            holding = false;
        })
        .catch(e => {
            holding = false;
            console.error(`${new Date().toISOString()} sync: ${e.message}`);
        })
        .finally(() => {
            syncing = null;
            remove_gone();
            // The last turn ended while this round was being cut short
            if (holding && !turns.size) sync_mirrors();
        });
}

/** Clones a repo, or brings its clone up to date. False when git failed. */
async function sync_repo(repo, dir) {
    const commands = sync_commands(repo, dir, s, existsSync(path.join(dir, '.git')));
    if (!commands.length) return true;
    let ok = true;
    try {
        for (const args of commands) await git(args);
        mirrors[repo] = { synced_at: new Date().toISOString(), error: null };
    } catch (e) {
        ok = false;
        mirrors[repo] = { synced_at: mirrors[repo]?.synced_at ?? null, error: e.message };
        console.error(`${new Date().toISOString()} sync ${repo}: ${e.message}`);
    }
    files.forget(repo);
    return ok;
}

/** A round over every clone; false when a turn cut it short. */
async function sync_all() {
    for (const [repo, dir] of s.repos) {
        // A turn that started meanwhile is waiting: stop between repos, the rest sync next time.
        // Not once the copies are overdue: then it waits for the whole round
        if (turns.size && !overdue()) return false;
        await sync_repo(repo, dir);
    }
    return true;
}

// The repos with the pipeline's topic (#329): those of the last successful lookup (beside the
// defaults), and which of them have had their first clone succeed
let found = new Map();
const cloned = new Set();
let discovering = false;

const gh = args =>
    new Promise((resolve, reject) =>
        execFile('gh', args, { timeout: 60_000, env: { ...process.env, GH_PROMPT_DISABLED: '1' } }, (e, out, err) =>
            e ? reject(new Error(String(err || e.message).trim().slice(0, 300))) : resolve(out)
        )
    );

/** The clones left of repos that are gone from GitHub (#374). */
const cleaner = clone_cleaner(s, gh);

/** Swaps in the list as it should be now; only between turns, so a turn's tools and prompt agree. */
function update_repos() {
    if (turns.size) return;
    // A repo made again stays out until its old clone is deleted
    const next = listed_repos(s, new Map([...found].filter(([, dir]) => !cleaner.holds(dir))), cloned);
    const added = [...next.keys()].filter(r => !s.repos.has(r));
    const gone = [...s.repos.keys()].filter(r => !next.has(r));
    s.repos = next;
    for (const repo of gone) files.forget(repo);
    if (added.length) console.log(`${new Date().toISOString()} repos added: ${added.join(', ')}`);
    if (gone.length) console.log(`${new Date().toISOString()} repos removed: ${gone.join(', ')}`);
}

/** Deletes the clones of repos that are gone (#374): never during a turn or a sync. */
function remove_gone() {
    if (turns.size || syncing) return;
    for (const repo of cleaner.remove()) {
        cloned.delete(repo);
        delete mirrors[repo];
        files.forget(repo);
    }
}

/**
 * Looks the repos up and makes the first clone of each new one, which joins the list once that
 * succeeds (a failed one is tried again at the next lookup). A turn never waits for this: it
 * can't read a folder that isn't listed.
 */
async function discover() {
    if (discovering) return;
    discovering = true;
    try {
        const listed = await gh(discover_args());
        found = found_mirrors(found_repos(listed), s);
        // One no longer listed keeps its date; one made again gets its new one (#382)
        for (const [repo, at] of repo_dates(listed)) s.created.set(repo, at);
        // One that lost the topic is synced afresh if it comes back; its clone stays on disk
        for (const repo of cloned) if (!found.has(repo)) cloned.delete(repo);
        for (const repo of Object.keys(mirrors)) {
            if (!found.has(repo) && !s.defaults.has(repo)) delete mirrors[repo];
        }
        update_repos();
        for (const [repo, dir] of found) {
            if (s.repos.has(repo) || cloned.has(repo) || cleaner.holds(dir)) continue;
            if (await sync_repo(repo, dir)) {
                cloned.add(repo);
                update_repos();
            }
        }
        // Only after a successful lookup; this also finds clones left from before a restart
        await cleaner.check(found);
        update_repos();
        remove_gone();
    } catch (e) {
        // The list stays as it is
        console.error(`${new Date().toISOString()} repo lookup: ${e.message}`);
    } finally {
        discovering = false;
    }
}

const conversation_file = id => path.join(s.conversations, `${id}.json`);

/** A stored conversation, or null when there's none (or its file can't be read). */
function load_conversation(id) {
    if (!is_conversation_id(id)) return null;
    try {
        const c = parse_conversation(readFileSync(conversation_file(id), 'utf8'));
        return c?.id === id ? c : null;
    } catch {
        return null;
    }
}

/** Writes a conversation whole: a temporary file renamed over it, so a crash never leaves half. */
function save_conversation(c) {
    const file = conversation_file(c.id);
    try {
        writeFileSync(`${file}.tmp`, JSON.stringify(c), { mode: 0o600 });
        renameSync(`${file}.tmp`, file);
    } catch (e) {
        console.error(`couldn't save conversation ${c.id}: ${e.message}`);
    }
}

function all_conversations() {
    let names = [];
    try {
        names = readdirSync(s.conversations).filter(n => n.endsWith('.json'));
    } catch {}
    return names.map(n => load_conversation(n.slice(0, -'.json'.length)));
}

/**
 * The turn is over: its place is free, and when it was the last one, the changes to the repos that
 * waited for the turns are made.
 */
function free(turn) {
    // Once only: a claude that couldn't start says so twice (`error`, then `close`)
    if (turns.get(turn.id) !== turn) return;
    turns.delete(turn.id);
    update_repos();
    remove_gone();
    if (holding) sync_mirrors();
}

/** The turn still saving its own copy of this conversation, if there is one. */
function live_turn(id) {
    const turn = turns.get(id);
    return turn && !turn.done ? turn : null;
}

/**
 * Gives a conversation the title written for it (#270): into its running turn's copy, which saves
 * over the file, else into the stored file, so neither overwrites the other.
 */
function rename_conversation(id, title) {
    const turn = live_turn(id);
    if (turn) return turn.rename(title);
    const stored = load_conversation(id);
    if (stored) save_conversation({ ...stored, title });
}

/**
 * Records a ticket filed from a conversation (#317), in the running turn's copy or the stored
 * file, as `rename_conversation` does. Returns the status to answer with.
 */
function record_ticket(id, ticket) {
    const turn = live_turn(id);
    if (turn) return turn.add_ticket(ticket) ? 200 : 409;
    const stored = load_conversation(id);
    if (!stored) return 404;
    const next = add_created_ticket(stored, ticket);
    if (!next) return 409;
    if (next !== stored) save_conversation(next);
    return 200;
}

function send_json(res, status, body, extra = {}) {
    res.writeHead(status, { 'content-type': 'application/json', ...extra });
    res.end(JSON.stringify(body));
}

function read_body(req) {
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        req.on('data', c => {
            size += c.length;
            if (size > MAX_BODY) {
                reject(new Error('body too large'));
                req.destroy();
            } else chunks.push(c);
        });
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        req.on('error', reject);
    });
}

const server = http.createServer(async (req, res) => {
    const cors = cors_headers(req.headers.origin, s);
    const url = new URL(req.url, 'http://bridge');

    if (req.method === 'OPTIONS') {
        res.writeHead(Object.keys(cors).length ? 204 : 403, cors);
        return res.end();
    }
    const why = refuse(req.headers, s);
    if (why) return send_json(res, 403, { error: why }, cors);

    if (req.method === 'GET' && url.pathname === '/health') {
        // `attachments`: POST /plan takes files (#359); the console sends none to a bridge without it.
        // `turns`, `max_turns`, `answering` and `updating` (#400): what a waiting message waits for
        const health = {
            ok: true,
            busy: turns.size > 0,
            turns: turns.size,
            max_turns: s.max_turns,
            answering: [...turns.keys()],
            updating: holding,
            repos: [...s.repos.keys()],
            mirrors,
            attachments: true
        };
        return send_json(res, 200, health, cors);
    }
    if (req.method === 'GET' && url.pathname === '/conversations') {
        const list = conversation_list(all_conversations(), undefined, s.repos.keys(), s.created);
        return send_json(res, 200, { conversations: list }, cors);
    }
    // File names for the chat's `@` picker (#229); `q` is only compared with them
    if (req.method === 'GET' && url.pathname === '/files') {
        let query;
        try {
            query = file_query(url.searchParams, s);
        } catch (e) {
            return send_json(res, 400, { error: e.message }, cors);
        }
        const lists = await Promise.all(query.repos.map(r => files.list(r, s.repos.get(r))));
        return send_json(res, 200, { files: search_files(lists.flat(), query.q) }, cors);
    }
    const one = url.pathname.match(/^\/conversations\/([^/]+)$/);
    if (req.method === 'GET' && one) {
        const c = load_conversation(one[1]);
        return c ? send_json(res, 200, c, cors) : send_json(res, 404, { error: 'no such conversation' }, cors);
    }
    // A ticket filed from a conversation's drafts (#317), also while a turn is running
    const filed = url.pathname.match(/^\/conversations\/([^/]+)\/tickets$/);
    if (req.method === 'POST' && filed) {
        let ticket;
        try {
            ticket = ticket_request(JSON.parse(await read_body(req)), s.repos.keys());
        } catch (e) {
            return send_json(res, 400, { error: e.message }, cors);
        }
        const status = record_ticket(filed[1], ticket);
        if (status === 200) return send_json(res, status, { ticket }, cors);
        const error = status === 404 ? 'no such conversation' : 'this conversation keeps no more tickets';
        return send_json(res, status, { error }, cors);
    }
    if (req.method !== 'POST' || url.pathname !== '/plan') {
        return send_json(res, 404, { error: 'not found' }, cors);
    }

    let plan;
    try {
        const body = JSON.parse(await read_body(req));
        // With the projects ticked in the chat (#229), only ones the bridge holds
        plan = { ...plan_request(body), repos: held_repos(body.repos, s) };
    } catch (e) {
        return send_json(res, 400, { error: e.message }, cors);
    }
    // Nothing waits from here to `turns.set`, so two requests can't take the same place
    if (turns.size && overdue()) holding = true;
    const refusal = turn_refusal(plan.conversation_id, turns, holding, s);
    if (refusal) {
        const { status, ...why } = refusal;
        return send_json(res, status, why, cors);
    }
    // Continue a stored conversation (resuming its own session), or start one
    let conv;
    if (plan.conversation_id) {
        conv = load_conversation(plan.conversation_id);
        if (!conv) return send_json(res, 404, { error: 'no such conversation' }, cors);
        plan = { ...plan, session_id: conv.session_id || plan.session_id };
    } else {
        conv = { ...new_conversation(randomUUID(), Date.now()), session_id: plan.session_id };
    }
    // Attached files (#359) go to Claude on stdin and are never written here: only their names
    const names = plan.files.map(f => f.name);
    conv = begin_turn(conv, plan.prompt, Date.now(), plan.images.length, s.repos.keys(), names);
    // The sites this turn may fetch from (#331): those linked in the owner's messages
    plan = { ...plan, hosts: linked_hosts(conv.turns) };
    save_conversation(conv);
    // The title written for a new conversation (#270), and, once the stream is open, how to
    // tell the console
    let written = null;
    let send = null;
    const turn = {
        id: conv.id,
        // Whether this copy has been saved for the last time
        done: false,
        rename(title) {
            written = title;
            conv = { ...conv, title };
            save_conversation(conv);
            send?.({ type: 'title', id: conv.id, title });
        },
        add_ticket(ticket) {
            const next = add_created_ticket(conv, ticket);
            if (!next) return false;
            conv = next;
            save_conversation(conv);
            return true;
        }
    };
    turns.set(turn.id, turn);
    // Only a new conversation's first message is named, and only its text. Nothing waits for it
    if (!plan.conversation_id && plan.prompt) {
        const { id } = conv;
        write_title(CLAUDE, s, plan.prompt)
            .then(title => title && rename_conversation(id, title))
            .catch(e => console.error(`${new Date().toISOString()} title ${id}: ${e.message}`));
    }
    // Never read the copies while they're being reset: wait out a sync in progress (it stops
    // after the repo it's on, since this turn is running, unless the copies are overdue)
    if (syncing) await syncing;
    if (res.destroyed) {
        // Left before Claude started: a reply with no error reads as still being written (#404)
        conv = record_event(conv, { type: 'error', message: 'Stopped.' });
        save_conversation(conv);
        turn.done = true;
        free(turn);
        return;
    }

    res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
        ...cors
    });
    const started = Date.now();
    const child = spawn(CLAUDE, claude_args(plan, s, SYSTEM_PROMPT), {
        cwd: s.workdir,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: 'bridge' }
    });
    // The prompt (and any images, #99, and files, #359) goes on stdin, never as an argument
    // (claude_args says why)
    child.stdin.on('error', () => {});
    child.stdin.end(claude_stdin(plan));

    // The response ends once (finish); the turn's place is free again only when claude has exited.
    // Every event the console gets is recorded in the conversation too, and saved (text only
    // with the other events and at the end, not on every delta)
    let finished = false;
    let got_result = false;
    let kill_timer = null;
    const write = event => {
        if (finished) return;
        conv = record_event(conv, event);
        if (event.type === 'result') got_result = true;
        if (event.type !== 'text') save_conversation(conv);
        if (!res.writableEnded) res.write(sse(event));
    };
    // First, which conversation this turn is in (the console keeps it for the next turn)
    write({ type: 'conversation', id: conv.id, title: conv.title });
    // A title written while waiting for the sync
    if (written) write({ type: 'title', id: conv.id, title: written });
    send = write;
    const finish = () => {
        if (finished) return;
        // A turn that ended without Claude's result (stopped, the browser went away) says so
        if (!got_result && !conv.turns.at(-1)?.error) conv = record_event(conv, { type: 'error', message: 'Stopped.' });
        save_conversation(conv);
        finished = true;
        // This copy is saved for the last time: a later title goes into the file
        turn.done = true;
        clearTimeout(timer);
        if (child.exitCode === null && child.signalCode === null) {
            child.kill('SIGTERM');
            // A claude that doesn't stop within 5 s is killed
            kill_timer = setTimeout(() => child.kill('SIGKILL'), 5000);
        }
        if (!res.writableEnded) res.end();
    };
    const timer = setTimeout(() => {
        write({ type: 'error', message: `stopped after ${s.timeout_ms / 1000} s` });
        finish();
    }, s.timeout_ms);
    // A write to a response the browser has dropped must not crash the bridge
    res.on('error', () => {});
    // The browser went away (closed the tab, "stop"): stop Claude too
    res.on('close', finish);

    let buffer = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
        buffer += chunk;
        let nl;
        while ((nl = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, nl);
            buffer = buffer.slice(nl + 1);
            for (const event of stream_events(line)) {
                if (event.type === 'result') {
                    write({ type: 'drafts', drafts: extract_drafts(event.text, draft_repos(s)) });
                }
                write(event);
            }
        }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', c => (stderr = (stderr + c).slice(-2000)));
    child.on('error', e => {
        // claude couldn't start, so there's no close to wait for
        write({ type: 'error', message: `couldn't start claude: ${e.message}` });
        finish();
        free(turn);
    });
    child.on('close', (code, signal) => {
        if (code !== 0) {
            write({ type: 'error', message: `claude exited with ${code ?? signal}`, detail: stderr });
        }
        console.log(
            `${new Date().toISOString()} plan ${conv.id} ${plan.session_id ? 'resume' : 'new'}: exit ${code ?? signal} in ${Math.round((Date.now() - started) / 1000)} s`
        );
        clearTimeout(kill_timer);
        finish();
        free(turn);
    });
});

server.listen(s.port, '127.0.0.1', () => {
    console.log(`bridge on http://127.0.0.1:${s.port} for ${s.owner} in ${s.workdir}; repos: ${[...s.repos.keys()].join(', ')}; turns at once: ${s.max_turns}`);
});
sync_mirrors();
setInterval(sync_mirrors, s.sync_ms);
if (s.discover) {
    discover();
    setInterval(discover, DISCOVER_MS);
}
