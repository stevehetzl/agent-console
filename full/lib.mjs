// The gate's rules (full/README.md): who may reach it, passkeys, the unlock and the log. No
// network and no files here, so that test/full-gate.test.mjs can hold each one.

import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

export const UNLOCK_MS = 12 * 60 * 60_000;
export const CHALLENGE_MS = 2 * 60_000;
export const CODE_MS = 10 * 60_000;
export const CODE_TRIES = 5;
const MAX_CHALLENGES = 20;
/** At most this many kinds of refusal are logged in ten minutes. */
export const MAX_REFUSALS = 50;
export const REPEAT_MS = 10 * 60_000;

const list = v =>
    String(v || '')
        .split(',')
        .map(x => x.trim())
        .filter(Boolean);

/** Where the gate and the runner keep their files, and the socket between them. */
export const data_folder = (env = process.env) =>
    path.resolve(String(env.FULL_DATA || '').trim() || path.join(os.homedir(), '.console-full'));

/** Where every chat runs. The repos next to it are the projects. */
export const usual_folder = (env = process.env) => env.FULL_CWD || path.join(os.homedir(), 'dev/workspace');

/** The gate's settings, or an error that says what's missing: it never starts half configured. */
export function settings(env = process.env) {
    const need = name => {
        const value = String(env[name] || '').trim();
        if (!value) throw new Error(`Set ${name} in full/.env (see full/README.md)`);
        return value;
    };
    const url = new URL(need('FULL_ORIGIN'));
    const devices = list(need('FULL_DEVICES')).map(pair => {
        const at = pair.indexOf('=');
        if (at < 1 || at === pair.length - 1) throw new Error(`FULL_DEVICES: ${pair} is not name=address`);
        return [pair.slice(at + 1), pair.slice(0, at)];
    });
    return {
        owner: need('FULL_OWNER').toLowerCase(),
        origin: url.origin,
        host: url.host,
        rp_id: url.hostname,
        /** Tailscale address -> the device's name. */
        devices: new Map(devices),
        consoles: env.FULL_CONSOLES ? list(env.FULL_CONSOLES) : ['https://console.stevehetzel.com'],
        port: Number(env.FULL_PORT) || 8790,
        data: data_folder(env),
        cwd: usual_folder(env),
        notify: String(env.FULL_NOTIFY || '').trim() || null
    };
}

/**
 * Why a request is turned away, or null. `tailscale serve` sets the login and the address itself,
 * over anything the browser sent. They aren't proof against a program on this Mac, which can
 * connect to the port directly: the passkey is. A request that changes something must also come
 * from the gate's own page.
 */
export function refuse({ method, headers }, s) {
    if (headers.host !== s.host) return 'wrong address';
    if (String(headers['tailscale-user-login'] || '').toLowerCase() !== s.owner) return 'not the owner';
    if (!device_of(headers, s)) return 'not a device on the list';
    if (method !== 'GET' && headers.origin !== s.origin) return 'not from this page';
    return null;
}

/**
 * What to log of a request that was turned away, or null when the same one was logged in the last ten
 * minutes: a client that keeps trying can't fill the log.
 */
export function refusal_log() {
    const seen = new Map();
    const short = v => String(v ?? '').slice(0, 100) || null;
    return (why, headers, now = Date.now()) => {
        const from = { why, address: short(headers['x-forwarded-for']), login: short(headers['tailscale-user-login']) };
        const key = JSON.stringify(from);
        for (const [k, at] of seen) if (now - at >= REPEAT_MS) seen.delete(k);
        if (seen.has(key) || seen.size >= MAX_REFUSALS) return null;
        seen.set(key, now);
        return from;
    };
}

/** The name of the device a request came from, or null. */
export const device_of = (headers, s) => s.devices.get(String(headers['x-forwarded-for'] || '').trim()) ?? null;

/** Headers for every reply: nothing from elsewhere runs, and only the console may frame the page. */
export function page_headers(s, framed) {
    const ancestors = framed ? s.consoles.join(' ') : "'none'";
    return {
        'content-security-policy':
            "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src blob:; " +
            `base-uri 'none'; form-action 'none'; frame-ancestors ${ancestors}`,
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'cache-control': 'no-store'
    };
}

const sha256 = data => createHash('sha256').update(data).digest();
const same = (a, b) => a.length === b.length && timingSafeEqual(a, b);
const bytes = value => {
    if (typeof value !== 'string' || !/^[\w-]+$/.test(value)) throw new Error('not base64url');
    return Buffer.from(value, 'base64url');
};

/** Challenges for passkeys: each is good once, for one purpose, for two minutes. */
export function challenges() {
    const open = new Map();
    return {
        issue(purpose, now = Date.now()) {
            for (const [c, { until }] of open) if (until <= now) open.delete(c);
            if (open.size >= MAX_CHALLENGES) open.delete(open.keys().next().value);
            const challenge = randomBytes(32).toString('base64url');
            open.set(challenge, { purpose, until: now + CHALLENGE_MS });
            return challenge;
        },
        take(challenge, purpose, now = Date.now()) {
            const found = open.get(challenge);
            open.delete(challenge);
            return !!found && found.purpose === purpose && found.until > now;
        }
    };
}

/** What the browser signed: the right kind, on the gate's own page (never in a frame of another). */
function check_client(client_data, type, purpose, s, taken, now) {
    const client = JSON.parse(client_data.toString('utf8'));
    if (client.type !== type) throw new Error('wrong kind of passkey reply');
    // The origin has the port: another service on this Mac's address shares the passkey's domain
    if (client.origin !== s.origin || client.crossOrigin === true) throw new Error('passkey used on another page');
    if (!taken.take(client.challenge, purpose, now)) throw new Error('that request has expired');
}

/** The authenticator's own data: this domain, and the person verified (Touch ID, not a mere tap). */
function check_authenticator(data, s) {
    if (data.length < 37) throw new Error('passkey reply too short');
    if (!same(data.subarray(0, 32), sha256(s.rp_id))) throw new Error('passkey for another address');
    if ((data[32] & 0x05) !== 0x05) throw new Error('the passkey did not verify you');
    return data.readUInt32BE(33);
}

/** A new passkey, from what `navigator.credentials.create` returned. ES256 only. */
export function read_new_passkey(body, s, taken, now = Date.now()) {
    check_client(bytes(body.client_data), 'webauthn.create', 'add', s, taken, now);
    const data = bytes(body.authenticator_data);
    const count = check_authenticator(data, s);
    if (!(data[32] & 0x40) || data.length < 55) throw new Error('no passkey in the reply');
    const id = data.subarray(55, 55 + data.readUInt16BE(53)).toString('base64url');
    if (!id || id !== body.id) throw new Error('the passkey ids differ');
    const key = createPublicKey({ key: bytes(body.public_key), format: 'der', type: 'spki' });
    if (key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('unsupported kind of passkey');
    return { id, public_key: body.public_key, count, added: new Date(now).toISOString() };
}

/** The passkey that signed this reply, with its new count. Throws unless everything holds. */
export function check_passkey(body, purpose, passkeys, s, taken, now = Date.now()) {
    const client_data = bytes(body.client_data);
    check_client(client_data, 'webauthn.get', purpose, s, taken, now);
    const passkey = passkeys.find(p => p.id === body.id);
    if (!passkey) throw new Error('unknown passkey');
    const data = bytes(body.authenticator_data);
    const count = check_authenticator(data, s);
    const key = createPublicKey({ key: bytes(passkey.public_key), format: 'der', type: 'spki' });
    if (!verify('sha256', Buffer.concat([data, sha256(client_data)]), key, bytes(body.signature))) {
        throw new Error('the passkey signature is wrong');
    }
    // Synced passkeys always say 0. One that counts must go up, or it's a copy
    if ((count || passkey.count) && count <= passkey.count) throw new Error('the passkey may be a copy');
    return { ...passkey, count };
}

/**
 * The unlocks: one for each device, each with a passkey of its own (owner, 2027-01-02), kept only in memory, so a restart locks.
 * A token is kept as a hash, and holds on its own device alone. An unlock ends at a set time, used or not (the owner's call,
 * 2026-12-30: one unlock a day). A lock ends them all.
 */
export function unlock_state(on_timeout = () => {}) {
    const unlocks = new Map();
    const expire = now => {
        for (const [device, { until }] of [...unlocks]) {
            if (until > now) continue;
            unlocks.delete(device);
            on_timeout(device);
        }
    };
    return {
        /** A device's new unlock takes the place of its last. */
        open(device, now = Date.now()) {
            const token = randomBytes(32).toString('base64url');
            const until = now + UNLOCK_MS;
            unlocks.set(device, { hash: sha256(token), until });
            return { token, until };
        },
        check(token, device, { now = Date.now() } = {}) {
            expire(now);
            const its = unlocks.get(device);
            if (!its || !token || !same(sha256(token), its.hash)) return null;
            return { device, until: its.until };
        },
        /** The devices it's unlocked on: any device may see that, and lock them. */
        open_on(now = Date.now()) {
            expire(now);
            return [...unlocks.keys()];
        },
        lock() {
            const was = unlocks.size > 0;
            unlocks.clear();
            return was;
        }
    };
}

/** A code for adding a passkey, made on the mini. Only its hash is stored. */
export function new_code(now = Date.now()) {
    const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const code = [...randomBytes(12)].map(b => letters[b % letters.length]).join('');
    return { code, stored: { hash: sha256(code).toString('hex'), until: now + CODE_MS, tries: 0 } };
}

/** `{ ok, stored }`: whether the code is right, and what to keep. Null: it's used up. */
export function try_code(stored, code, now = Date.now()) {
    if (!stored || stored.until <= now || stored.tries >= CODE_TRIES) return { ok: false, stored: null };
    const given = sha256(String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
    if (same(given, Buffer.from(stored.hash, 'hex'))) return { ok: true, stored: null };
    const tries = stored.tries + 1;
    return { ok: false, stored: tries >= CODE_TRIES ? null : { ...stored, tries } };
}

/** One line of the log. Each holds the hash of the line before, so a changed or cut line shows. */
export const log_line = (before, event, now = Date.now()) =>
    JSON.stringify({ at: new Date(now).toISOString(), ...event, before: before ? sha256(before).toString('hex') : null });

/** The number of the first line that doesn't follow from the one before, or 0. */
export function broken_line(lines) {
    for (const [i, line] of lines.entries()) {
        let before;
        try {
            before = JSON.parse(line).before;
        } catch {
            return i + 1;
        }
        if (before !== (i ? sha256(lines[i - 1]).toString('hex') : null)) return i + 1;
    }
    return 0;
}
