import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
    CHALLENGE_MS,
    CODE_MS,
    CODE_TRIES,
    MAX_REFUSALS,
    REPEAT_MS,
    UNLOCK_MS,
    broken_line,
    challenges,
    check_passkey,
    log_line,
    new_code,
    page_headers,
    read_new_passkey,
    refusal_log,
    refuse,
    settings,
    try_code,
    unlock_state
} from '../full/lib.mjs';
import { create_gate } from '../full/gate.mjs';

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

test('the unlock: one for each device, 12 hours, used or not, and only its newest', () => {
    const u = unlock_state();
    const { token } = u.open('laptop', 0);
    assert.ok(u.check(token, 'laptop', { now: 1 }));
    assert.equal(u.check(token, 'phone', { now: 1 }), null);
    assert.equal(u.check('wrong', 'laptop', { now: 1 }), null);
    assert.equal(u.check(undefined, 'laptop', { now: 1 }), null);
    assert.equal(UNLOCK_MS, 12 * 60 * 60_000);
    // Neither quiet nor use changes when it ends
    assert.deepEqual(u.check(token, 'laptop', { now: UNLOCK_MS - 1 }), { device: 'laptop', until: UNLOCK_MS });
    assert.equal(u.check(token, 'laptop', { now: UNLOCK_MS }), null);

    const old = u.open('laptop', 0).token;
    const newer = u.open('laptop', 0).token;
    const phone = u.open('phone', 5).token;
    assert.equal(u.check(old, 'laptop', { now: 6 }), null);
    assert.ok(u.check(newer, 'laptop', { now: 6 }));
    assert.ok(u.check(phone, 'phone', { now: 6 }));
    // Each holds on its own device alone
    assert.equal(u.check(phone, 'laptop', { now: 6 }), null);
    assert.equal(u.check(newer, 'laptop', { now: UNLOCK_MS }), null);
    assert.ok(u.check(phone, 'phone', { now: UNLOCK_MS }));
    const again = u.open('laptop', 6).token;
    // A lock ends them all
    assert.equal(u.lock(), true);
    assert.equal(u.check(phone, 'phone', { now: 7 }), null);
    assert.equal(u.check(again, 'laptop', { now: 7 }), null);
    assert.equal(u.lock(), false);
});

test('an unlock that runs out says so once, and names its device until then', () => {
    const ended = [];
    const u = unlock_state(device => ended.push(device));
    u.open('laptop', 0);
    assert.equal(u.open_on(UNLOCK_MS - 1).join(), 'laptop');
    assert.equal(u.open_on(UNLOCK_MS).length, 0);
    assert.equal(u.open_on(UNLOCK_MS + 1).length, 0);
    assert.deepEqual(ended, ['laptop']);
});

test('a request turned away is logged once in ten minutes, and never without end', () => {
    const l = refusal_log();
    const from = address => ({ 'x-forwarded-for': address });
    assert.deepEqual(l('not the owner', from('1.1.1.1'), 0), { why: 'not the owner', address: '1.1.1.1', login: null });
    assert.equal(l('not the owner', from('1.1.1.1'), 1), null);
    assert.ok(l('wrong address', from('1.1.1.1'), 1));
    assert.ok(l('not the owner', from('1.1.1.1'), REPEAT_MS));
    let logged = 0;
    for (let i = 0; i < MAX_REFUSALS * 2; i++) if (l('not the owner', from('9.' + i), REPEAT_MS * 5)) logged++;
    assert.equal(logged, MAX_REFUSALS);
});

test('server.mjs starts when another script loads it, as pm2 does', async t => {
    const url = new URL('../full/server.mjs', import.meta.url).href;
    const data = mkdtempSync(path.join(tmpdir(), 'full-gate-'));
    // A port that was free a moment ago
    const probe = http.createServer().listen(0, '127.0.0.1');
    await new Promise(done => probe.on('listening', done));
    const { port } = probe.address();
    await new Promise(done => probe.close(done));
    const child = spawn(process.execPath, ['-e', `import(${JSON.stringify(url)})`], {
        env: { ...process.env, ...ENV, FULL_PORT: String(port), FULL_DATA: data, FULL_NOTIFY: '' }
    });
    t.after(() => child.kill());
    const said = await new Promise((resolve, reject) => {
        child.stdout.once('data', d => resolve(String(d)));
        child.once('exit', code => reject(new Error('exited with ' + code)));
    });
    assert.match(said, /^gate on/);
    assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 403);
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
    for (const url of ['/', '/running']) assert.match((await call('GET', url)).headers['content-security-policy'], /frame-ancestors https/);
    assert.match((await call('GET', '/unlock')).headers['content-security-policy'], /frame-ancestors 'none'/);
    for (const url of ['/nothing', '/../lib.mjs', '/constructor', '/.env']) assert.equal((await call('GET', url)).status, 404);
    assert.equal((await call('POST', '/api/unlock', { body: { junk: 'x'.repeat(20_000) } })).status, 400);

    assert.equal((await add('')).status, 400);
    const { code, stored } = new_code();
    writeFileSync(path.join(data, 'code.json'), JSON.stringify(stored));
    assert.equal((await add('WRONG')).status, 400);
    assert.equal((await add(code)).status, 200);
    assert.equal((await add(code)).status, 400);
    // The right code, but not verified
    const second = new_code();
    writeFileSync(path.join(data, 'code.json'), JSON.stringify(second.stored));
    const { body: asked } = await call('POST', '/api/passkeys/options');
    const tap = { ...key.create(asked.challenge, { flags: 0x41 }), code: second.code };
    assert.equal((await call('POST', '/api/passkeys', { body: tap })).status, 400);

    const options = await call('POST', '/api/unlock/options');
    const { body: unlocked } = await call('POST', '/api/unlock', { body: key.get(options.body.challenge) });
    const look = device => call('GET', '/api/status', { headers: { authorization: `Bearer ${unlocked.token}`, 'x-forwarded-for': device } });
    assert.equal((await look('100.1.1.1')).body.unlocked, true);
    assert.equal((await look('100.1.1.2')).body.unlocked, false);
    // The other device sees that it's open, so that it can lock it
    assert.deepEqual((await look('100.1.1.2')).body.open_on, ['laptop']);

    // A second device's unlock leaves the first, and both have the same tabs
    const more = await call('POST', '/api/unlock/options');
    const { body: phone } = await call('POST', '/api/unlock', { body: key.get(more.body.challenge), headers: { 'x-forwarded-for': '100.1.1.2' } });
    assert.equal((await look('100.1.1.1')).body.unlocked, true);
    const on_laptop = { authorization: `Bearer ${unlocked.token}` };
    const on_phone = { authorization: `Bearer ${phone.token}`, 'x-forwarded-for': '100.1.1.2' };
    for (const method of ['GET', 'POST']) for (const headers of [{}, { ...on_phone, 'x-forwarded-for': '100.1.1.1' }]) assert.equal((await call(method, '/api/tabs', { headers, body: method === 'POST' ? {} : undefined })).status, 401);
    const lines = [];
    const ended = new Promise((resolve, reject) => {
        const req = http.request({ port: gate.address().port, path: '/api/tabs', headers: { ...HEADERS, ...on_phone } }, res => {
            res.on('data', d => lines.push(...String(d).split('\n').filter(Boolean).map(l => JSON.parse(l))));
            res.on('error', () => {});
            res.on('close', resolve);
        });
        req.on('error', reject);
        req.end();
    });
    const until = async ok => {
        for (let i = 0; i < 200 && !ok(); i++) await new Promise(done => setTimeout(done, 10));
        assert.ok(ok());
    };
    await until(() => lines.length === 1);
    const tab = { key: 'key-of-a-tab', id: null, text: 'not sent yet', projects: null, files: [] };
    assert.equal((await call('POST', '/api/tabs', { headers: on_laptop, body: { put: [tab] } })).status, 200);
    await until(() => lines.length === 2);
    assert.deepEqual(lines[1].tabs, [tab]);
    assert.deepEqual(JSON.parse(readFileSync(path.join(data, 'tabs.json'), 'utf8')).tabs, [tab]);
    assert.equal(statSync(path.join(data, 'tabs.json')).mode & 0o777, 0o600);
    // The Running list is told which chats have an open tab
    const runner = http.createServer((req, res) => res.setHeader('content-type', 'application/json').end('{"chats":[]}'));
    await new Promise(done => runner.listen(path.join(data, 'runner.sock'), done));
    await call('POST', '/api/tabs', { headers: on_laptop, body: { put: [{ ...tab, key: 'key-of-another', id: 'a-chat' }] } });
    assert.deepEqual((await call('GET', '/api/chats', { headers: on_laptop })).body, { chats: [], in_tabs: ['a-chat'] });
    await new Promise(done => (runner.close(done), runner.closeAllConnections()));
    // From another device too
    await call('POST', '/api/lock', { headers: { 'x-forwarded-for': '100.1.1.2' } });
    assert.equal((await look('100.1.1.1')).body.unlocked, false);
    // And it ends what the phone was watching
    await ended;
    assert.equal((await call('GET', '/api/tabs', { headers: on_phone })).status, 401);

    // The new passkey, not the unlock (owner, 2026-12-31): that one is only in the log
    assert.equal(told.length, 1);
    assert.match(told[0], /passkey was added/);
    const log = readFileSync(path.join(data, 'log.jsonl'), 'utf8').trim().split('\n');
    assert.equal(broken_line(log), 0);
    assert.deepEqual(log.map(l => JSON.parse(l).event), [
        'started',
        'turned_away',
        'turned_away',
        'passkey_refused',
        'passkey_refused',
        'passkey_added',
        'passkey_refused',
        'passkey_refused',
        'unlocked',
        'unlocked',
        'locked',
        // No runner in this test, and the log says that nothing answered
        'stopped_all'
    ]);
    assert.ok(!log.join().includes('not sent yet'));
    assert.ok(!log.join().includes(unlocked.token) && !log.join().includes(code));
});
