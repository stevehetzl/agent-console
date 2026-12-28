// Web pages in Chat (#331): the hosts Claude may fetch from and the command of a turn
// (bridge/lib.mjs), the hook that checks each fetch (bridge/web-guard.mjs), and the real bridge
// (bridge/server.mjs) run with a stub `claude`.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
    DENIED,
    MAX_WEB_HOSTS,
    TOOLS,
    allowed_tools,
    claude_args,
    fetch_refusal,
    linked_hosts,
    settings,
    stream_events,
    title_args,
    web_host,
    hook_settings
} from '../bridge/lib.mjs';
import { sse_parser } from '../lib/plan-stream.mjs';

const S = settings({ BRIDGE_OWNER: 'owner@example.com', BRIDGE_REPOS: 'me/app=/tmp/app' });
const you = text => ({ role: 'you', text });
const hosts_of = text => linked_hosts([you(text)]);

test('linked_hosts: the hosts of http and https links, however they sit in a message', () => {
    assert.deepEqual(hosts_of('Read https://example.com/a/b?c=1#d please'), ['example.com']);
    assert.deepEqual(hosts_of('HTTP://Docs.Example.COM:8080/x'), ['docs.example.com']);
    for (const text of [
        'See https://example.com.',
        'Is it https://example.com?',
        '(see https://example.com)',
        '[the page](https://example.com/a_(b))',
        '<https://example.com>',
        '`https://example.com`',
        '**https://example.com**',
        '"https://example.com", then',
        'link:https://example.com'
    ]) {
        assert.deepEqual(hosts_of(text), ['example.com'], text);
    }
    // A Markdown link whose text is an address too
    assert.deepEqual(hosts_of('[https://a.example.com](https://b.example.com)'), ['a.example.com', 'b.example.com']);
    assert.deepEqual(hosts_of('https://bücher.example.com'), ['xn--bcher-kva.example.com']);
    // Once each; an address inside another's query isn't a link of its own
    assert.deepEqual(hosts_of('https://a.example.com/?next=https://b.example.com https://a.example.com/2'), [
        'a.example.com'
    ]);
    // Only http and https links, not names or other schemes
    assert.deepEqual(hosts_of('example.com www.example.com ftp://example.com me@example.com'), []);
});

test('web_host and linked_hosts refuse everything but a plain public host name', () => {
    assert.equal(web_host('https://example.com./x'), 'example.com');
    for (const link of [
        // IP addresses, however they're written
        'http://127.0.0.1/',
        'http://192.168.1.10:8787',
        'http://8.8.8.8',
        'http://2130706433',
        'http://0x7f.0.0.1',
        'http://[::1]/',
        'http://[2001:db8::1]',
        // localhost and single labels
        'http://localhost:3000',
        'http://app.localhost',
        'http://localhost./',
        'http://macmini',
        'http://com./',
        // Private domains
        'https://printer.local',
        'https://db.internal',
        'https://mac-mini.tail1234.ts.net:8443',
        'https://ts.net',
        'https://nas.lan',
        'https://box.home.arpa',
        // A username or password
        'https://user@example.com',
        'https://user:pass@example.com',
        'https://:pass@example.com',
        'https://example.com@evil.example.org',
        // Wildcards and odd names
        'https://*',
        'https://*.example.com',
        'https://example.*',
        'https://a..example.com',
        'https://-a.example.com',
        'https://a_b.example.com',
        // Other schemes and non-links
        'ftp://example.com',
        'file:///etc/passwd',
        'example.com',
        'https://',
        ''
    ]) {
        assert.equal(web_host(link), null, link);
        assert.deepEqual(hosts_of(`See ${link} now`), [], link);
    }
});

test('linked_hosts: only the owner’s messages, earlier ones too', () => {
    const turns = [
        you('Look at https://first.example.com'),
        {
            role: 'claude',
            text: 'Try https://claude.example.com',
            tools: ['WebFetch https://step.example.com'],
            drafts: [{ body: 'https://draft.example.com' }],
            error: 'https://error.example.com'
        },
        you('And https://second.example.com'),
        { role: 'claude', text: '' }
    ];
    assert.deepEqual(linked_hosts(turns), ['second.example.com', 'first.example.com']);
});

test('linked_hosts: at most MAX_WEB_HOSTS, the latest messages first', () => {
    const many = Array.from({ length: MAX_WEB_HOSTS + 5 }, (_, i) => you(`https://h${i}.example.com`));
    const hosts = linked_hosts(many);
    assert.equal(hosts.length, MAX_WEB_HOSTS);
    assert.equal(hosts[0], `h${MAX_WEB_HOSTS + 4}.example.com`);
    assert.ok(!hosts.includes('h0.example.com'));
    assert.equal(hosts_of(many.map(t => t.text).join(' ')).length, MAX_WEB_HOSTS);
});

test('claude_args: without links, no web tool and no WebFetch hook', () => {
    const plan = { prompt: 'x', images: [], session_id: null };
    const args = claude_args({ ...plan, hosts: [] }, S, 'P');
    assert.deepEqual(args, claude_args(plan, S, 'P'));
    assert.deepEqual(args, [
        '-p',
        '--output-format',
        'stream-json',
        '--verbose',
        '--include-partial-messages',
        '--tools',
        'Read,Grep,Glob,Bash',
        '--allowedTools',
        ...allowed_tools(S),
        '--disallowedTools',
        ...DENIED,
        '--permission-mode',
        'dontAsk',
        '--setting-sources',
        '',
        '--strict-mcp-config',
        '--append-system-prompt',
        'P',
        '--system-prompt-snapshot',
        'off',
        '--settings',
        JSON.stringify(hook_settings())
    ]);
    assert.deepEqual(
        hook_settings().hooks.PreToolUse.map(h => h.matcher),
        ['Bash']
    );
});

test('claude_args: with links, WebFetch for those hosts alone', () => {
    const hosts = ['example.com', 'docs.example.org'];
    const args = claude_args({ prompt: 'x', images: [], session_id: null, hosts }, S, 'P');
    const after = flag => args[args.indexOf(flag) + 1];
    const between = (from, to) => args.slice(args.indexOf(from) + 1, args.indexOf(to));
    assert.equal(after('--tools'), [...TOOLS, 'WebFetch'].join(','));
    // One rule a host: no bare WebFetch, no wildcard
    assert.deepEqual(between('--allowedTools', '--disallowedTools'), [
        ...allowed_tools(S),
        'WebFetch(domain:example.com)',
        'WebFetch(domain:docs.example.org)'
    ]);
    assert.deepEqual(between('--disallowedTools', '--permission-mode'), [...DENIED, 'Agent(web-fetch)']);
    assert.ok(!args.some(a => a.includes('WebSearch')));
    assert.equal(after('--permission-mode'), 'dontAsk');
    assert.equal(after('--setting-sources'), '');
    assert.deepEqual(JSON.parse(after('--settings')), hook_settings(hosts));
    // The title run keeps no tools
    const title = title_args(S);
    assert.equal(title[title.indexOf('--tools') + 1], '');
    assert.ok(!title.some(a => /web/i.test(a)));
});

/** Runs the hook's command as Claude Code does, in a shell with the call on stdin. */
const web_hook = hosts => hook_settings(hosts).hooks.PreToolUse.find(h => h.matcher === 'WebFetch');
const run_hook = (hosts, input) => {
    const { hooks } = web_hook(hosts);
    return spawnSync('sh', ['-c', hooks[0].command], { input, encoding: 'utf8' });
};
const call = url => JSON.stringify({ tool_name: 'WebFetch', tool_input: { url, prompt: 'p' } });

test('the hook refuses any host that wasn’t linked, a documentation site too', () => {
    const hosts = ['example.com'];
    for (const url of ['https://example.com/page', 'http://EXAMPLE.com./x?q=1']) {
        const done = run_hook(hosts, call(url));
        assert.equal(done.status, 0, done.stderr);
        assert.equal(done.stdout, '');
    }
    for (const url of [
        'https://docs.python.org/3/',
        'https://sub.example.com',
        'https://example.com.evil.org',
        'https://evil.org/?to=https://example.com',
        'https://u:p@example.com',
        'example.com'
    ]) {
        const done = run_hook(hosts, call(url));
        assert.equal(done.status, 2, url);
        assert.match(done.stderr, /linked/);
    }
    for (const input of ['', 'not json', '{}', JSON.stringify({ tool_input: { url: 7 } })]) {
        assert.ok(fetch_refusal(input, hosts), input);
        assert.equal(run_hook(hosts, input).status, 2);
    }
});

test('the hook refuses when its script can’t run', () => {
    const { hooks } = web_hook(['example.com']);
    const broken = hooks[0].command.replace('web-guard.mjs', 'no-such-guard.mjs');
    assert.equal(spawnSync('sh', ['-c', broken], { input: call('https://example.com') }).status, 2);
});

test('a fetch shows its address in the steps', () => {
    const url = `https://example.com/?q=${'a'.repeat(600)}`;
    const line = JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'tool_use', name: 'WebFetch', input: { url, prompt: 'p' } }] }
    });
    assert.deepEqual(stream_events(line), [{ type: 'tool', name: 'WebFetch', detail: url.slice(0, 500) }]);
});

const OWNER = 'owner@example.com';
const SERVER = fileURLToPath(new URL('../bridge/server.mjs', import.meta.url));

// A `claude` that writes down the arguments of each planning turn and answers with a link of its
// own; the title run gets no title
const STUB = `#!/usr/bin/env node
const fs = require('node:fs');
process.stdin.resume();
process.stdin.on('end', () => {
    if (process.argv.includes('--no-session-persistence')) return;
    fs.appendFileSync(process.env.STUB_LOG, JSON.stringify(process.argv.slice(2)) + '\\n');
    console.log(JSON.stringify({ type: 'result', is_error: false, result: 'See https://reply.example.org' }));
});
`;

const pause = ms => new Promise(done => setTimeout(done, ms));

const free_port = () =>
    new Promise(done => {
        const server = http.createServer().listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            server.close(() => done(port));
        });
    });

test('the bridge allows the sites linked in a conversation, in that turn and later ones', async t => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'bridge-web-'));
    const claude = path.join(dir, 'claude');
    const log = path.join(dir, 'log');
    writeFileSync(claude, STUB, { mode: 0o755 });
    const port = await free_port();
    const server = spawn(process.execPath, [SERVER], {
        env: {
            ...process.env,
            BRIDGE_OWNER: OWNER,
            BRIDGE_PORT: String(port),
            BRIDGE_CLAUDE: claude,
            BRIDGE_REPOS: `me/app=${dir}`,
            BRIDGE_MIRRORS: path.join(dir, 'mirrors'),
            BRIDGE_WORKDIR: path.join(dir, 'work'),
            BRIDGE_CONVERSATIONS: path.join(dir, 'conversations'),
            STUB_LOG: log
        },
        stdio: 'ignore'
    });
    t.after(() => {
        server.kill();
        rmSync(dir, { recursive: true, force: true });
    });
    const url = `http://127.0.0.1:${port}`;
    const headers = { 'tailscale-user-login': OWNER };
    const health = () => fetch(`${url}/health`, { headers }).then(r => r.json());
    for (let i = 0; i < 100 && !(await health().catch(() => null)); i++) await pause(50);
    const send = async body => {
        const res = await fetch(`${url}/plan`, { method: 'POST', headers, body: JSON.stringify(body) });
        assert.equal(res.status, 200);
        const events = sse_parser().feed(await res.text());
        for (let i = 0; i < 100 && (await health()).busy; i++) await pause(20);
        return events;
    };
    const first = await send({ prompt: 'Hello' });
    const conversation_id = first.find(e => e.type === 'conversation').id;
    await send({ prompt: 'Read https://example.com/page', conversation_id });
    await send({ prompt: 'And what else does it say?', conversation_id });

    const turns = readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .map(l => JSON.parse(l));
    const rules = args => args.filter(a => a.startsWith('WebFetch'));
    const linked = ['WebFetch(domain:example.com)'];
    assert.deepEqual(turns.map(rules), [[], linked, linked]);
    // The Bash hook on every turn (#347), the WebFetch hook only with a linked site
    const matchers = args => JSON.parse(args[args.indexOf('--settings') + 1]).hooks.PreToolUse.map(h => h.matcher);
    assert.deepEqual(turns.map(matchers), [['Bash'], ['Bash', 'WebFetch'], ['Bash', 'WebFetch']]);
});
