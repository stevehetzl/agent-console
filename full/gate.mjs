// The gate (full/README.md): the page for Full chat on the owner's Mac mini, behind a passkey.
// Listens on 127.0.0.1 only; `tailscale serve` gives it an HTTPS address on the owner's tailnet.
// Claude never runs in this process: the runner (full/runner/) has it, behind a socket.

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { edit_store, saved_words } from './edits.mjs';
import { MAX_FILE, file_store } from './files.mjs';
import {
    broken_line,
    challenges,
    check_passkey,
    device_of,
    log_line,
    page_headers,
    read_new_passkey,
    refusal_log,
    refuse,
    try_code,
    unlock_state
} from './lib.mjs';
import { tab_store } from './tabs.mjs';

const MAX_BODY = 16 * 1024;
/** Once unlocked: room for a long paste. */
const MAX_CHAT_BODY = 512 * 1024;
/** Every open tab, with what isn't sent yet. */
const MAX_TABS_BODY = 8 * 1024 * 1024;
/** How often a page that watches is told something, so that it knows the line is alive. */
const BEAT_MS = 15_000;
/** How often an open chat is checked against the unlock. */
const RECHECK_MS = 5000;
const here = name => fileURLToPath(new URL(name, import.meta.url));
/** Every file served, by address: [file, type, whether the console may frame it]. */
const PAGES = {
    '/': ['page/index.html', 'text/html; charset=utf-8', true],
    '/running': ['page/running.html', 'text/html; charset=utf-8', true],
    '/settings': ['page/settings.html', 'text/html; charset=utf-8', true],
    '/unlock': ['page/unlock.html', 'text/html; charset=utf-8', false],
    '/chat.js': ['page/chat.js', 'text/javascript; charset=utf-8', false],
    '/theme.js': ['page/theme.js', 'text/javascript; charset=utf-8', false],
    ...Object.fromEntries(
        ['context', 'dom', 'edit', 'highlight', 'images', 'log', 'markdown', 'model', 'model-words', 'pane', 'projects', 'running', 'running-page', 'runs', 'settings', 'steps', 'suggest', 'tabs', 'words'].map(n => [`/${n}.js`, [`page/${n}.js`, 'text/javascript; charset=utf-8', false]])
    ),
    '/unlock.js': ['page/unlock.js', 'text/javascript; charset=utf-8', false],
    '/style.css': ['page/style.css', 'text/css; charset=utf-8', false]
};

export function create_gate(s, { notify = () => {} } = {}) {
    mkdirSync(s.data, { recursive: true, mode: 0o700 });
    const file = name => path.join(s.data, name);
    const read = (name, none) => (existsSync(file(name)) ? JSON.parse(readFileSync(file(name), 'utf8')) : none);
    const save = (name, value) => {
        writeFileSync(file(`${name}.new`), JSON.stringify(value, null, 4), { mode: 0o600 });
        renameSync(file(`${name}.new`), file(name));
    };

    const lines = existsSync(file('log.jsonl')) ? readFileSync(file('log.jsonl'), 'utf8').split('\n').filter(Boolean) : [];
    let last_line = lines.at(-1) ?? null;
    const log = event => {
        last_line = log_line(last_line, event);
        appendFileSync(file('log.jsonl'), last_line + '\n', { mode: 0o600 });
    };
    const broken = broken_line(lines);
    if (broken) notify(`Console: its log was changed at line ${broken}.`);
    log({ event: 'started', ...(broken ? { broken_line: broken } : {}) });

    const open = challenges();
    const unlock = unlock_state(device => log({ event: 'timed_out', device }));
    const files = file_store(s.data);
    const edits = edit_store(s.data, { cwd: s.cwd, ...(s.secrets ? { secrets: s.secrets } : {}) });
    const has_file = id => {
        try {
            return !!files.find(id);
        } catch {
            return false;
        }
    };
    const tabs = tab_store({ kept: read('tabs.json', null), save: value => save('tabs.json', value), has_file });
    const sweep_all = () => (files.sweep(), edits.sweep(), tabs.sweep());
    sweep_all();
    // An unlock that runs out is logged then, not when someone next looks
    const clock = setInterval(() => unlock.open_on(), 60_000).unref();
    const sweep = setInterval(sweep_all, 24 * 60 * 60_000).unref();
    const turned_away = refusal_log();

    const runner = (method, route, body) => call_runner(path.join(s.data, 'runner.sock'), method, route, body);
    const watching = new Set();
    /** Requests on their way to the runner. */
    const passing = new Set();
    /** What needs the unlock: passed on to the runner. */
    const chat_routes = {
        'GET /api/chats': async ({ query }) => ({
            ...(await runner('GET', `/chats?looking=${encodeURIComponent(query.get('looking') ?? '')}`)),
            // For the Running list's own page, which has no tabs
            in_tabs: tabs.state().tabs.flatMap(t => t.id ?? [])
        }),
        // The open tabs, for every device. Not in the log: it would have a line for every few words typed
        'POST /api/tabs': async ({ body }) => tabs.change(body),
        'GET /api/find': ({ query }) => runner('GET', `/find?${query}`),
        'GET /api/about': ({ query }) => runner('GET', `/about?${query}`),
        'GET /api/places': () => runner('GET', '/places'),
        'POST /api/places': async ({ body, device }) => {
            const done = await runner('POST', '/places', { places: body.places });
            log({ event: 'set_places', device, places: done.places });
            return done;
        },
        'GET /api/models': () => runner('GET', '/models'),
        'POST /api/model': async ({ body, device }) => {
            const done = await runner('POST', '/model', { chat: body.chat, model: body.model, effort: body.effort });
            log({ event: 'picked_model', device, chat: body.chat ?? null });
            return done;
        },
        'POST /api/send': async ({ body, device }) => {
            const { chat } = await runner('POST', '/send', { chat: body.chat, text: body.text, files: body.files, projects: body.projects, at_once: body.at_once === true });
            log({ event: 'sent', device, chat });
            return { chat };
        },
        'POST /api/send-now': async ({ body, device }) => {
            log({ event: 'sent_now', device, chat: body.chat });
            return runner('POST', '/send-now', { chat: body.chat, message: body.message });
        },
        // A file's own bytes, not JSON
        'POST /api/file': async ({ body, query, device }) => {
            const file = files.save(query.get('name'), body);
            log({ event: 'attached', device, file: file.id });
            return file;
        },
        'GET /api/file': async ({ query }) => readFileSync(files.find(query.get('id'))),
        // A file Claude asked the owner to edit. Its values go between here and the page alone: the runner never sees them
        'GET /api/edit': async ({ query, device }) => {
            const read = await edits.read(query.get('id'));
            log({ event: 'opened_edit', device, edit: query.get('id') });
            return read;
        },
        'POST /api/edit-value': async ({ body, device }) => {
            log({ event: 'showed_value', device, edit: body.id });
            return edits.value(body.id, body.name, body.version);
        },
        'POST /api/edit': async ({ body, device }) => {
            const done = await edits.save(body.id, body);
            if (!done.saved) return done;
            log({ event: 'saved_edit', device, edit: body.id });
            // It's saved either way
            const untold = await runner('POST', '/send', { chat: body.chat, text: saved_words(done) }).then(() => null, e => e.message);
            return { ...done, untold };
        },
        'POST /api/answer': async ({ body, device }) => {
            const { chat, id, allow, answers } = body;
            const done = await runner('POST', '/answer', { chat, id, allow: allow === true, answers });
            log({ event: 'answered', device, chat, allow: allow === true });
            return done;
        },
        'POST /api/stop': async ({ body, device }) => {
            log({ event: 'stopped', device, chat: body.chat });
            return runner('POST', '/stop', { chat: body.chat });
        },
        'POST /api/stop-task': async ({ body, device }) => {
            log({ event: 'stopped_task', device, chat: body.chat });
            return runner('POST', '/stop-task', { chat: body.chat, task: body.task });
        },
        'POST /api/end': async ({ body, device }) => {
            log({ event: 'ended', device, chat: body.chat });
            return runner('POST', '/end', { chat: body.chat });
        }
    };

    /** Passes a chat on as it happens, for as long as this unlock lasts. */
    function watch(req, res, { token, device, chat }) {
        const from = http.get({ socketPath: path.join(s.data, 'runner.sock'), path: `/watch?chat=${encodeURIComponent(chat)}` });
        const end = () => {
            clearInterval(recheck);
            watching.delete(end);
            from.destroy();
            res.destroy();
        };
        const recheck = setInterval(() => unlock.check(token, device) || end(), RECHECK_MS);
        watching.add(end);
        res.on('close', end);
        from.on('error', end);
        from.on('response', reply => {
            res.writeHead(reply.statusCode, { ...page_headers(s, false), 'content-type': reply.headers['content-type'] });
            reply.on('error', end);
            reply.pipe(res);
        });
    }

    /** The open tabs now and at every change, one JSON a line, for as long as this unlock lasts. */
    function watch_tabs(res, { token, device }) {
        const write = state => res.write(JSON.stringify(state) + '\n');
        const end = () => {
            clearInterval(recheck);
            clearInterval(beat);
            watching.delete(end);
            stop();
            res.destroy();
        };
        const recheck = setInterval(() => unlock.check(token, device) || end(), RECHECK_MS);
        const beat = setInterval(() => res.write('\n'), BEAT_MS);
        // Never to one whose unlock ended since it was last checked
        const stop = tabs.watch(state => (unlock.check(token, device) ? write(state) : end()));
        watching.add(end);
        res.on('close', end);
        res.writeHead(200, { ...page_headers(s, false), 'content-type': 'application/x-ndjson' });
        write(tabs.state());
    }

    const routes = {
        'GET /api/status': ({ token, device }) => {
            const now = unlock.check(token, device);
            return { unlocked: !!now, until: now?.until ?? null, open_on: unlock.open_on(), device };
        },
        'POST /api/passkeys/options': () => ({
            challenge: open.issue('add'),
            rp_id: s.rp_id,
            have: read('passkeys.json', []).map(p => p.id)
        }),
        'POST /api/passkeys': ({ body, device }) => {
            const tried = try_code(read('code.json', null), body.code);
            if (tried.stored) save('code.json', tried.stored);
            else rmSync(file('code.json'), { force: true });
            if (!tried.ok) {
                log({ event: 'passkey_refused', device, why: 'wrong or expired code' });
                throw new Error('That code is wrong or has expired. Make a new one on the mini.');
            }
            let passkey;
            try {
                passkey = read_new_passkey(body, s, open);
            } catch (e) {
                log({ event: 'passkey_refused', device, why: e.message });
                throw e;
            }
            const others = read('passkeys.json', []).filter(p => p.id !== passkey.id);
            save('passkeys.json', [...others, { ...passkey, device }]);
            log({ event: 'passkey_added', device, passkey: passkey.id });
            notify(`Console: a passkey was added on ${device}. If that wasn't you, stop console-full on the mini.`);
            return { ok: true };
        },
        'POST /api/unlock/options': () => ({
            challenge: open.issue('unlock'),
            rp_id: s.rp_id,
            have: read('passkeys.json', []).map(p => p.id)
        }),
        'POST /api/unlock': ({ body, device }) => {
            const passkeys = read('passkeys.json', []);
            let used;
            try {
                used = check_passkey(body, 'unlock', passkeys, s, open);
            } catch (e) {
                log({ event: 'unlock_refused', device, why: e.message });
                throw e;
            }
            save('passkeys.json', passkeys.map(p => (p.id === used.id ? used : p)));
            log({ event: 'unlocked', device, passkey: used.id });
            return unlock.open(device);
        },
        // Needs no unlock: whoever may reach the gate may always lock it
        'POST /api/lock': async ({ device }) => {
            if (unlock.lock()) log({ event: 'locked', device });
            for (const end of [...watching]) end();
            const on_the_way = [...passing];
            const stop_all = () => runner('POST', '/stop-all').then(r => r.stopped, () => null);
            let stopped = await stop_all();
            // One that was passed on just before may only reach Claude after that
            if (on_the_way.length) {
                await Promise.allSettled(on_the_way);
                const more = await stop_all();
                stopped = stopped === null || more === null ? null : stopped + more;
            }
            if (stopped !== 0) log({ event: 'stopped_all', device, stopped });
            return { ok: true, stopped };
        }
    };

    const server = http.createServer(async (req, res) => {
        const send = (status, value, extra = {}) => {
            res.writeHead(status, { 'content-type': 'application/json', ...page_headers(s, false), ...extra });
            res.end(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value));
        };
        try {
            const why = refuse(req, s);
            if (why) {
                const from = turned_away(why, req.headers);
                if (from) log({ event: 'turned_away', ...from });
                return send(403, { error: why });
            }
            const { pathname, searchParams } = new URL(req.url, s.origin);
            const page = req.method === 'GET' && Object.hasOwn(PAGES, pathname) && PAGES[pathname];
            if (page) return send(200, readFileSync(here(page[0])), { 'content-type': page[1], ...page_headers(s, page[2]) });
            const name = `${req.method} ${pathname}`;
            const chat_route = Object.hasOwn(chat_routes, name) && chat_routes[name];
            if (chat_route || name === 'GET /api/watch' || name === 'GET /api/tabs') {
                const token = token_of(req);
                const device = device_of(req.headers, s);
                if (!unlock.check(token, device)) return send(401, { error: 'locked' });
                if (name === 'GET /api/tabs') return watch_tabs(res, { token, device });
                if (!chat_route) return watch(req, res, { token, device, chat: searchParams.get('chat') ?? '' });
                const body = req.method === 'POST' ? await (name === 'POST /api/file' ? read_bytes(req, MAX_FILE) : read_body(req, name === 'POST /api/tabs' ? MAX_TABS_BODY : MAX_CHAT_BODY)) : {};
                // Again: it may have been locked while the body came in
                if (!unlock.check(token, device)) return send(401, { error: 'locked' });
                const work = chat_route({ body, device, query: searchParams });
                passing.add(work);
                const value = await work.finally(() => passing.delete(work));
                return send(200, value, Buffer.isBuffer(value) ? { 'content-type': 'application/octet-stream' } : {});
            }
            if (!Object.hasOwn(routes, name)) return send(404, { error: 'not found' });
            const token = token_of(req);
            const body = req.method === 'POST' ? await read_body(req) : {};
            return send(200, await routes[name]({ token, body, device: device_of(req.headers, s) }));
        } catch (e) {
            return send(400, { error: e.message });
        }
    });
    server.on('close', () => (clearInterval(clock), clearInterval(sweep)));
    return server;
}

const token_of = req => /^Bearer ([\w-]+)$/.exec(req.headers.authorization || '')?.[1];

function call_runner(socketPath, method, route, body) {
    return new Promise((resolve, reject) => {
        const down = () => reject(new Error('Claude’s runner on the mini isn’t answering.'));
        const req = http.request({ socketPath, method, path: route, timeout: 30_000 }, async res => {
            try {
                const parts = [];
                for await (const part of res) parts.push(part);
                const value = JSON.parse(Buffer.concat(parts).toString('utf8'));
                if (res.statusCode === 200) resolve(value);
                else reject(new Error(value.error));
            } catch {
                down();
            }
        });
        req.on('error', down);
        req.on('timeout', () => req.destroy(new Error('timeout')));
        req.end(body && JSON.stringify(body));
    });
}

async function read_bytes(req, max) {
    const parts = [];
    let size = 0;
    for await (const part of req) {
        size += part.length;
        if (size > max) throw new Error('too much sent');
        parts.push(part);
    }
    return Buffer.concat(parts);
}

async function read_body(req, max = MAX_BODY) {
    const body = JSON.parse((await read_bytes(req, max)).toString('utf8') || '{}');
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('not an object');
    return body;
}
