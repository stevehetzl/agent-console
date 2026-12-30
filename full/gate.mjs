// The gate (full/README.md): the page for Full chat on the owner's Mac mini, behind a passkey.
// Listens on 127.0.0.1 only; `tailscale serve` gives it an HTTPS address on the owner's tailnet.
// Claude never runs in this process.

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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

const MAX_BODY = 16 * 1024;
const here = name => fileURLToPath(new URL(name, import.meta.url));
/** Every file served, by address: [file, type, whether the console may frame it]. */
const PAGES = {
    '/': ['page/index.html', 'text/html; charset=utf-8', true],
    '/unlock': ['page/unlock.html', 'text/html; charset=utf-8', false],
    '/chat.js': ['page/chat.js', 'text/javascript; charset=utf-8', false],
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
    if (broken) notify(`Full chat: its log was changed at line ${broken}.`);
    log({ event: 'started', ...(broken ? { broken_line: broken } : {}) });

    const open = challenges();
    const unlock = unlock_state(device => log({ event: 'timed_out', device }));
    // An unlock that runs out is logged then, not when someone next looks
    const clock = setInterval(() => unlock.open_on(), 60_000).unref();
    const turned_away = refusal_log();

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
            notify(`Full chat: a passkey was added on ${device}. If that wasn't you, stop console-full on the mini.`);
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
            notify(`Full chat unlocked on ${device}.`);
            return unlock.open(device);
        },
        // Needs no unlock: whoever may reach the gate may always lock it
        'POST /api/lock': ({ device }) => {
            if (unlock.lock()) log({ event: 'locked', device });
            return { ok: true };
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
            const { pathname } = new URL(req.url, s.origin);
            const page = req.method === 'GET' && Object.hasOwn(PAGES, pathname) && PAGES[pathname];
            if (page) return send(200, readFileSync(here(page[0])), { 'content-type': page[1], ...page_headers(s, page[2]) });
            const name = `${req.method} ${pathname}`;
            if (!Object.hasOwn(routes, name)) return send(404, { error: 'not found' });
            const token = /^Bearer ([\w-]+)$/.exec(req.headers.authorization || '')?.[1];
            const body = req.method === 'POST' ? await read_body(req) : {};
            return send(200, routes[name]({ token, body, device: device_of(req.headers, s) }));
        } catch (e) {
            return send(400, { error: e.message });
        }
    });
    server.on('close', () => clearInterval(clock));
    return server;
}

async function read_body(req) {
    const parts = [];
    let size = 0;
    for await (const part of req) {
        size += part.length;
        if (size > MAX_BODY) throw new Error('too much sent');
        parts.push(part);
    }
    const body = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}');
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('not an object');
    return body;
}
