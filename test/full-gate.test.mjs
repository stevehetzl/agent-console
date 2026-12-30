import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
    CHALLENGE_MS,
    CODE_MS,
    CODE_TRIES,
    IDLE_MS,
    LONGEST_MS,
    broken_line,
    challenges,
    check_passkey,
    log_line,
    new_code,
    page_headers,
    read_new_passkey,
    refuse,
    settings,
    try_code,
    unlock_state
} from '../full/lib.mjs';
import { create_gate } from '../full/server.mjs';

const ENV = { FULL_OWNER: 'Owner@example.com', FULL_ORIGIN: 'https://mini.test:8444', FULL_DEVICES: 'laptop=100.1.1.1,phone=100.1.1.2' };
const S = settings(ENV);
const HEADERS = { host: 'mini.test:8444', 'tailscale-user-login': 'owner@example.com', 'x-forwarded-for': '100.1.1.1' };
const sha256 = d => createHash('sha256').update(d).digest();
const b64 = d => Buffer.from(d).toString('base64url');

/** A passkey as a browser and Touch ID would answer; `change` spoils one part of it. */
function authenticator(curve = 'P-256') {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: curve });
    const raw_id = Buffer.from('passkey-' + curve);
    const client = (type, challenge, change) =>
        Buffer.from(JSON.stringify({ type, challenge, origin: S.origin, crossOrigin: false, ...change }));
    const data = (flags, count, rp, rest = Buffer.alloc(0)) => {
        const n = Buffer.alloc(4);
        n.writeUInt32BE(count);
        return Buffer.concat([sha256(rp), Buffer.from([flags]), n, rest]);
    };
    return {
        create(challenge, { change, flags = 0x45, rp = S.rp_id } = {}) {
            const rest = Buffer.concat([Buffer.alloc(16), Buffer.from([0, raw_id.length]), raw_id]);
            return {
                id: b64(raw_id),
                client_data: b64(client('webauthn.create', challenge, change)),
                authenticator_data: b64(data(flags, 0, rp, rest)),
                public_key: b64(publicKey.export({ format: 'der', type: 'spki' }))
            };
        },
        get(challenge, { change, flags = 0x05, rp = S.rp_id, count = 0 } = {}) {
            const c = client('webauthn.get', challenge, change);
            const d = data(flags, count, rp);
            return {
                id: b64(raw_id),
                client_data: b64(c),
                authenticator_data: b64(d),
                signature: b64(sign('sha256', Buffer.concat([d, sha256(c)]), privateKey))
            };
        }
    };
}

test('settings: nothing left out, or it does not start', () => {
    for (const name of Object.keys(ENV)) assert.throws(() => settings({ ...ENV, [name]: '' }), new RegExp(name));
    assert.throws(() => settings({ ...ENV, FULL_DEVICES: '100.1.1.1' }), /name=address/);
    assert.equal(S.rp_id, 'mini.test');
});

test('refuse: the owner, on a listed device, from the gate’s own page', () => {
    const why = (headers, method = 'GET') => refuse({ method, headers: { ...HEADERS, ...headers } }, S);
    assert.equal(why({}), null);
    assert.equal(why({ origin: S.origin }, 'POST'), null);
    assert.equal(why({ host: 'evil.test' }), 'wrong address');
    assert.equal(why({ 'tailscale-user-login': 'other@example.com' }), 'not the owner');
    assert.equal(why({ 'tailscale-user-login': undefined }), 'not the owner');
    assert.equal(why({ 'x-forwarded-for': '100.1.1.9' }), 'not a device on the list');
    assert.equal(why({ 'x-forwarded-for': '100.1.1.9, 100.1.1.1' }), 'not a device on the list');
    // Not the console, another port of the same Mac, nor a request without an origin
    for (const origin of ['https://console.stevehetzel.com', 'https://mini.test', 'null', undefined]) {
        assert.equal(why({ origin }, 'POST'), 'not from this page');
    }
});

test('only the console may frame the page, and nothing may frame the rest', () => {
    assert.match(page_headers(S, true)['content-security-policy'], /frame-ancestors https:\/\/console\.stevehetzel\.com$/);
    assert.match(page_headers(S, false)['content-security-policy'], /frame-ancestors 'none'$/);
});

test('challenges: good once, for one purpose, for two minutes', () => {
    const c = challenges();
    const first = c.issue('unlock', 0);
    assert.equal(c.take(first, 'unlock', 1), true);
    assert.equal(c.take(first, 'unlock', 2), false);
    assert.equal(c.take(c.issue('add', 0), 'unlock', 1), false);
    assert.equal(c.take(c.issue('unlock', 0), 'unlock', CHALLENGE_MS), false);
    assert.equal(c.take(undefined, 'unlock'), false);
});

test('a passkey unlocks, and nothing short of one does', () => {
    const taken = challenges();
    const key = authenticator();
    const saved = read_new_passkey(key.create(taken.issue('add')), S, taken);
    const check = (options, passkeys = [saved]) => check_passkey(key.get(taken.issue('unlock'), options), 'unlock', passkeys, S, taken);
    assert.equal(check().id, saved.id);
    assert.throws(() => check({ change: { origin: 'https://mini.test' } }), /another page/);
    assert.throws(() => check({ change: { crossOrigin: true } }), /another page/);
    assert.throws(() => check({ change: { type: 'webauthn.create' } }), /wrong kind/);
    assert.throws(() => check({ change: { challenge: 'made-up' } }), /expired/);
    assert.throws(() => check({ rp: 'evil.test' }), /another address/);
    // Present but not verified: a tap, not a fingerprint
    assert.throws(() => check({ flags: 0x01 }), /did not verify/);
    assert.throws(() => check({}, []), /unknown passkey/);

    const reply = key.get(taken.issue('unlock'));
    const forged = { ...reply, signature: authenticator().get('x').signature };
    assert.throws(() => check_passkey(forged, 'unlock', [saved], S, taken), /signature is wrong/);
    // The same reply twice
    const once = key.get(taken.issue('unlock'));
    check_passkey(once, 'unlock', [saved], S, taken);
    assert.throws(() => check_passkey(once, 'unlock', [saved], S, taken), /expired/);
    // A count that doesn't go up
    const counted = check({ count: 5 });
    assert.equal(counted.count, 5);
    assert.throws(() => check({ count: 5 }, [counted]), /copy/);
    assert.throws(() => check({ count: 0 }, [counted]), /copy/);
});

test('a new passkey is refused unless verified, for this address and of the right kind', () => {
    const taken = challenges();
    const add = (key, options) => read_new_passkey(key.create(taken.issue('add'), options), S, taken);
    assert.throws(() => add(authenticator(), { flags: 0x41 }), /did not verify/);
    assert.throws(() => add(authenticator(), { flags: 0x05 }), /no passkey/);
    assert.throws(() => add(authenticator(), { rp: 'evil.test' }), /another address/);
    assert.throws(() => add(authenticator('P-384')), /unsupported/);
    assert.throws(() => read_new_passkey({ ...authenticator().create(taken.issue('add')), id: 'b3RoZXI' }, S, taken), /differ/);
});

test('the unlock: one device, 30 idle minutes, 8 hours at most, and only the newest', () => {
    const u = unlock_state();
    const { token } = u.open('laptop', 0);
    assert.ok(u.check(token, 'laptop', { now: 1 }));
    assert.equal(u.check(token, 'phone', { now: 1 }), null);
    assert.equal(u.check('wrong', 'laptop', { now: 1 }), null);
    assert.equal(u.check(undefined, 'laptop', { now: 1 }), null);
    // Looking isn't use
    u.check(token, 'laptop', { now: IDLE_MS - 1 });
    assert.equal(u.check(token, 'laptop', { now: IDLE_MS }), null);

    const busy = u.open('laptop', 0).token;
    let now = 0;
    while ((now += IDLE_MS - 1) < LONGEST_MS) assert.ok(u.check(busy, 'laptop', { use: true, now }));
    assert.equal(u.check(busy, 'laptop', { use: true, now: LONGEST_MS }), null);

    const old = u.open('laptop', 0).token;
    const newer = u.open('phone', 0).token;
    assert.equal(u.check(old, 'laptop', { now: 1 }), null);
    assert.equal(u.lock(), true);
    assert.equal(u.check(newer, 'phone', { now: 1 }), null);
});

test('a code adds one passkey, for ten minutes, with five tries', () => {
    const { code, stored } = new_code(0);
    assert.ok(!JSON.stringify(stored).includes(code));
    assert.deepEqual(try_code(stored, code.toLowerCase().replace(/(.{4})/g, '$1-'), 1), { ok: true, stored: null });
    assert.equal(try_code(stored, code, CODE_MS).ok, false);
    assert.equal(try_code(null, code, 1).ok, false);
    let left = stored;
    for (let i = 0; i < CODE_TRIES; i++) left = try_code(left, 'WRONG', 1).stored;
    assert.equal(left, null);
});

test('the log shows a changed, cut or added line', () => {
    const lines = [];
    for (const event of ['a', 'b', 'c']) lines.push(log_line(lines.at(-1), { event }));
    assert.equal(broken_line(lines), 0);
    assert.equal(broken_line([lines[0], lines[1].replace('"b"', '"x"'), lines[2]]), 3);
    assert.equal(broken_line([lines[0], lines[2]]), 2);
    assert.equal(broken_line(lines.slice(1)), 1);
    assert.equal(broken_line([...lines, 'junk']), 4);
});

test('the gate: add a passkey with a code, unlock, look, lock', async t => {
    const data = mkdtempSync(path.join(tmpdir(), 'full-gate-'));
    const told = [];
    const gate = create_gate({ ...S, data }, { notify: text => told.push(text) });
    await new Promise(done => gate.listen(0, '127.0.0.1', done));
    t.after(() => gate.close());
    // Not fetch, which won't send another Host
    const call = (method, url, { body, headers } = {}) =>
        new Promise((resolve, reject) => {
            const all = { ...HEADERS, ...(method === 'POST' ? { origin: S.origin } : {}), ...headers };
            const req = http.request({ port: gate.address().port, method, path: url, headers: all }, async res => {
                let text = '';
                for await (const part of res) text += part;
                const json = /json/.test(res.headers['content-type']);
                resolve({ status: res.statusCode, headers: res.headers, body: json ? JSON.parse(text) : text });
            });
            req.on('error', reject);
            req.end(body && JSON.stringify(body));
        });
    const key = authenticator();
    const add = async code => {
        const { body } = await call('POST', '/api/passkeys/options');
        return call('POST', '/api/passkeys', { body: { ...key.create(body.challenge), code } });
    };

    assert.equal((await call('GET', '/', { headers: { 'x-forwarded-for': '1.2.3.4' } })).status, 403);
    assert.equal((await call('POST', '/api/lock', { headers: { origin: 'https://console.stevehetzel.com' } })).status, 403);
    assert.match((await call('GET', '/')).headers['content-security-policy'], /frame-ancestors https/);
    assert.match((await call('GET', '/unlock')).headers['content-security-policy'], /frame-ancestors 'none'/);
    for (const url of ['/nothing', '/../lib.mjs', '/constructor', '/.env']) assert.equal((await call('GET', url)).status, 404);
    assert.equal((await call('POST', '/api/unlock', { body: { junk: 'x'.repeat(20_000) } })).status, 400);

    assert.equal((await add('')).status, 400);
    const { code, stored } = new_code();
    writeFileSync(path.join(data, 'code.json'), JSON.stringify(stored));
    assert.equal((await add('WRONG')).status, 400);
    assert.equal((await add(code)).status, 200);
    assert.equal((await add(code)).status, 400);

    const options = await call('POST', '/api/unlock/options');
    const { body: unlocked } = await call('POST', '/api/unlock', { body: key.get(options.body.challenge) });
    const look = device => call('GET', '/api/status', { headers: { authorization: `Bearer ${unlocked.token}`, 'x-forwarded-for': device } });
    assert.equal((await look('100.1.1.1')).body.unlocked, true);
    assert.equal((await look('100.1.1.2')).body.unlocked, false);
    // From another device too
    await call('POST', '/api/lock', { headers: { 'x-forwarded-for': '100.1.1.2' } });
    assert.equal((await look('100.1.1.1')).body.unlocked, false);

    assert.equal(told.length, 2);
    const log = readFileSync(path.join(data, 'log.jsonl'), 'utf8').trim().split('\n');
    assert.equal(broken_line(log), 0);
    assert.deepEqual(log.map(l => JSON.parse(l).event), ['started', 'passkey_refused', 'passkey_refused', 'passkey_added', 'passkey_refused', 'unlocked', 'locked']);
    assert.ok(!log.join().includes(unlocked.token) && !log.join().includes(code));
});
