// Files in the chat, the ticked projects Claude is told about and a ticket's chats (#229): the
// bridge's rules (bridge/lib.mjs), its listing of a clone (bridge/files.mjs, on a real git repo)
// and the console's (lib/agent-chat.mjs, lib/chat-tabs.mjs).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { file_lister } from '../bridge/files.mjs';
import {
    BASH_ALLOWED,
    DENIED,
    HEADING_MAX,
    MAX_FILES,
    allowed_tools,
    begin_turn,
    claude_args,
    conversation_list,
    file_query,
    first_heading,
    held_repos,
    is_secret_path,
    mentioned_tickets,
    new_conversation,
    search_files,
    settings,
    tracked_files,
    working_note
} from '../bridge/lib.mjs';
import {
    FILES_SHOWN,
    PICK_FILES,
    REF_JOIN,
    ask_files,
    at_query,
    file_matches,
    file_menu,
    file_ref,
    files_url,
    health_repos,
    held_by_bridge,
    insert_ticket,
    not_held,
    parse_files,
    send_with_projects,
    with_ticket_ref
} from '../lib/agent-chat.mjs';
import { ticket_chats } from '../lib/chat-tabs.mjs';

const S = settings({ BRIDGE_OWNER: 'owner@example.com' });
const DB = 'stevehetzl/invoke-db';
const NOTES = 'stevehetzl/workspace';
const ID = '3a54b24a-3677-47b2-a1a2-806436cd3643';
const params = query => new URLSearchParams(query);

test('nothing new is allowed: the tool lists are what they were', () => {
    assert.deepEqual(DENIED, [
        'Read(//**/.env*)',
        'Read(//**/*.pem)',
        'Read(//**/*.key)',
        'Read(//**/config/**)',
        'Read(//**/secrets/**)',
        'Read(//**/.git/**)'
    ]);
    assert.deepEqual(BASH_ALLOWED, ['Bash(gh issue list:*)', 'Bash(gh issue view:*)']);
    assert.equal(allowed_tools(S).length, S.repos.size * 3 + BASH_ALLOWED.length);
});

test('is_secret_path: everything DENIED covers, at any depth and in any case', () => {
    for (const bad of [
        '.env',
        '.env.local',
        'app/.env.production',
        'bridge/.ENV',
        '.env.d/values.txt',
        'certs/server.pem',
        'id.KEY',
        'config/database.js',
        'a/b/Config/x',
        'secrets/token.txt',
        'deep/secrets/more/token.txt',
        '.git/config'
    ]) {
        assert.ok(is_secret_path(bad), bad);
    }
    for (const ok of ['AGENTS.md', 'lib/config.mjs', 'docs/secrets.md', 'config', 'environment.md', 'keys.md', '.github/ci.yml']) {
        assert.equal(is_secret_path(ok), false, ok);
    }
});

test('tracked_files: regular files only, never a secret, a link, a submodule or a control character', () => {
    const entry = (mode, file) => `${mode} ${'a'.repeat(40)} 0\t${file}\0`;
    const out =
        entry('100644', 'README.md') +
        entry('100755', 'scripts/run.sh') +
        entry('100644', '.env') +
        entry('100644', 'config/keys.json') +
        entry('120000', 'link.md') +
        entry('160000', 'vendored') +
        entry('100644', 'two\nlines.md') +
        entry('100644', 'README.md');
    assert.deepEqual(tracked_files(out), ['README.md', 'scripts/run.sh']);
    assert.deepEqual(tracked_files(''), []);
});

test('file_lister on a real clone: denied files and links never listed, notes titled', async t => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'bridge-files-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const dir = path.join(root, 'workspace');
    const write = (file, text = 'x') => {
        mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
        writeFileSync(path.join(dir, file), text);
    };
    write('HANDOFF.md', '# The handoff\n\ntext');
    write('projects/app/APP_PLAN.md', 'no heading here');
    write('.env', '# SECRET=1');
    write('.env.local');
    write('server.pem');
    write('private.key');
    write('config/a.md', '# Config');
    write('projects/secrets/b.md', '# Secrets');
    write('untracked.md', '# Untracked');
    writeFileSync(path.join(root, 'outside.md'), '# Outside the clone');
    symlinkSync(path.join(root, 'outside.md'), path.join(dir, 'link.md'));
    symlinkSync('.env', path.join(dir, 'env.md'));
    const git = (...args) => execFileSync('git', ['-C', dir, ...args], { stdio: 'ignore' });
    git('init');
    git('add', '-f', '.');
    git('rm', '--cached', '--quiet', 'untracked.md');

    const lister = file_lister();
    const files = await lister.list(NOTES, dir);
    assert.deepEqual(files, [
        { repo: NOTES, path: 'HANDOFF.md', title: 'The handoff' },
        { repo: NOTES, path: 'projects/app/APP_PLAN.md' }
    ]);
    // Another repo's Markdown gets no title: names only
    assert.deepEqual(
        (await file_lister().list(DB, dir)).map(f => Object.keys(f)),
        [
            ['repo', 'path'],
            ['repo', 'path']
        ]
    );
    // A listing is kept for a moment, until forgotten
    write('NEW.md', '# New');
    git('add', 'NEW.md');
    assert.equal((await lister.list(NOTES, dir)).length, 2);
    lister.forget(NOTES);
    assert.equal((await lister.list(NOTES, dir)).length, 3);
    // A folder that isn't a checkout lists nothing, even inside one
    assert.deepEqual(await file_lister().list(DB, path.join(dir, 'projects')), []);
    assert.deepEqual(await file_lister().list(DB, path.join(root, 'missing')), []);
});

test('file_query: the asked repos plus the notes, only the notes without any, never an unheld one', () => {
    assert.deepEqual(file_query(params(''), S), { q: '', repos: [NOTES] });
    assert.deepEqual(file_query(params(`q=+agents+&repo=${DB}&repo=StevEhetzl/Dash&repo=${DB}`), S), {
        q: 'agents',
        repos: [NOTES, DB, 'stevehetzl/dash']
    });
    for (const bad of ['me/other', '../..', '', 'stevehetzl/pipeline-sandbox']) {
        assert.throws(() => file_query(new URLSearchParams([['repo', bad]]), S), /doesn't hold/, bad);
    }
});

const f = (repo, file) => ({ repo, path: file });
const FILES = [
    f(DB, 'AGENTS.md'),
    f(DB, 'lib/agents.mjs'),
    f(DB, 'app/page.tsx'),
    f(NOTES, 'AGENTS.md'),
    f(NOTES, 'HANDOFF.md'),
    f(NOTES, 'projects/invoke-db/INVOKE_DB_HANDOFF.md'),
    f(NOTES, 'projects/invoke-db/roadmap.md'),
    f(NOTES, 'PLAN.md')
];
const names = list => list.map(file_ref);

test('search_files: empty starts with the handoffs and plans, then the other files', () => {
    assert.deepEqual(names(search_files(FILES)), [
        'workspace/HANDOFF.md',
        'workspace/projects/invoke-db/INVOKE_DB_HANDOFF.md',
        'workspace/PLAN.md',
        'workspace/projects/invoke-db/roadmap.md',
        'workspace/AGENTS.md',
        'invoke-db/AGENTS.md',
        'invoke-db/app/page.tsx',
        'invoke-db/lib/agents.mjs'
    ]);
});

test('search_files: best matches first, the notes first among equals', () => {
    assert.deepEqual(names(search_files(FILES, 'AGENTS.md')), ['workspace/AGENTS.md', 'invoke-db/AGENTS.md']);
    assert.deepEqual(names(search_files(FILES, 'agents')), [
        'workspace/AGENTS.md',
        'invoke-db/AGENTS.md',
        'invoke-db/lib/agents.mjs'
    ]);
    // What a pick inserts finds the file again
    assert.equal(names(search_files(FILES, 'invoke-db/AGENTS.md'))[0], 'invoke-db/AGENTS.md');
    assert.deepEqual(names(search_files(FILES, 'invoke-db/app')), ['invoke-db/app/page.tsx']);
    const many = Array.from({ length: 80 }, (_, i) => f(DB, `n${i}.md`));
    assert.equal(search_files(many).length, MAX_FILES);
    assert.equal(MAX_FILES, 50);
});

test('search_files: odd search text is only text', () => {
    for (const q of ['../', '../../etc/passwd', '$(rm -rf /)', '; ls', '`id`', '|', '*', '.*', '[', '\\', '\0', 'x'.repeat(100_000)]) {
        assert.deepEqual(search_files(FILES, q), [], q.slice(0, 40));
    }
});

test('first_heading: the first # line outside front matter and code, clipped', () => {
    assert.equal(first_heading('# Title #\ntext'), 'Title');
    assert.equal(first_heading('intro\n\n## Second level'), 'Second level');
    assert.equal(first_heading('---\n# a yaml comment\n---\n# Real'), 'Real');
    assert.equal(first_heading('```sh\n# a comment\n```\n# Real'), 'Real');
    assert.equal(first_heading('About C# and more'), null);
    assert.equal(first_heading(`# ${'long '.repeat(100)}`).length <= HEADING_MAX, true);
});

test('the ticked projects: only held repos; told to Claude for that turn, nothing with none', () => {
    assert.deepEqual(held_repos(undefined, S), []);
    assert.deepEqual(held_repos([], S), []);
    assert.deepEqual(held_repos(['StevEhetzl/Invoke-DB', DB], S), [DB]);
    assert.throws(() => held_repos(['me/other'], S), /doesn't hold me\/other/);
    assert.throws(() => held_repos([DB, 3], S), /doesn't hold 3/);
    assert.throws(() => held_repos(DB, S), /array/);

    const system = repos => {
        const args = claude_args({ session_id: ID, images: [], repos }, S, 'Plan in:\n{repos}');
        return args[args.indexOf('--append-system-prompt') + 1];
    };
    const before = system(undefined);
    assert.equal(system([]), before);
    assert.equal(working_note([]), '');
    const ticked = system([DB]);
    assert.ok(ticked.startsWith(before));
    assert.match(ticked, /working with these projects \(ticked in the chat\): stevehetzl\/invoke-db\./);
    assert.match(ticked, /not a limit/);
    // The tools are the same either way
    const tools = repos => claude_args({ repos }, S, '').filter(a => /^(Read|Grep|Glob|Bash)\b/.test(a));
    assert.deepEqual(tools([DB]), tools([]));
});

test('mentioned_tickets: the owner’s references to the bridge’s repos, each once', () => {
    const turns = [
        { role: 'you', text: `Look at ${DB}#12 and (StevEhetzl/Dash#3), then ${DB}#12 again.` },
        { role: 'claude', text: `${DB}#99` },
        { role: 'you', text: `me/other#1 ${DB}#0 https://github.com/${DB}#5 x/${DB}#6 ${DB}#7abc #8 invoke-db#9` },
        { role: 'you', text: '' },
        null
    ];
    assert.deepEqual(mentioned_tickets(turns, S.repos.keys()), [`${DB}#12`, 'stevehetzl/dash#3']);
});

test('conversations keep and list the tickets they mention, older ones too', () => {
    const known = [...S.repos.keys()];
    const older = begin_turn(new_conversation(ID, 0), `Start ${DB}#1`, 0);
    assert.ok(!('tickets' in older));
    assert.deepEqual(conversation_list([older], 200, known)[0].tickets, [`${DB}#1`]);
    const next = begin_turn(older, `And ${DB}#2`, 1000, 0, known);
    assert.deepEqual(next.tickets, [`${DB}#1`, `${DB}#2`]);
    assert.deepEqual(conversation_list([next], 200, known)[0].tickets, [`${DB}#1`, `${DB}#2`]);
});

test('ticket_chats: the conversations that mention the ticket, newest first', () => {
    const c = (id, updated_at, tickets) => ({ id, title: id, updated_at, messages: 1, tickets });
    const body = {
        conversations: [
            c('old', '2026-12-01T10:00:00Z', [`${DB}#4`]),
            c('other', '2026-12-05T10:00:00Z', [`${DB}#41`]),
            c('new', '2026-12-03T10:00:00Z', ['StevEhetzl/Invoke-DB#4', `${DB}#41`]),
            c('none', '2026-12-04T10:00:00Z', undefined),
            null
        ]
    };
    assert.deepEqual(
        ticket_chats(body, `${DB}#4`).map(x => x.id),
        ['new', 'old']
    );
    assert.deepEqual(ticket_chats(null, `${DB}#4`), []);
});

test('with_ticket_ref: a new chat’s first message names the ticket, once', () => {
    const ref = `${DB}#29`;
    assert.equal(with_ticket_ref('what’s the status?', ref), `${ref} what’s the status?`);
    // Screenshots alone
    assert.equal(with_ticket_ref('', ref), ref);
    // Already there, in any case
    for (const text of [`what about ${ref}?`, `${ref.toUpperCase()} status`, `(${ref})`]) {
        assert.equal(with_ticket_ref(text, ref), text);
    }
    // A longer number, another ticket or an address the bridge wouldn't count isn't it
    for (const text of [`${ref}0 status`, `${DB}#2 status`, `https://github.com/${ref}`]) {
        assert.equal(with_ticket_ref(text, ref), `${ref} ${text}`);
    }
    // Several lines, or a Markdown block, keep their own paragraph
    for (const text of ['one\ntwo', '- a list', '> a quote', '## A heading', '1. first', '```js']) {
        assert.equal(with_ticket_ref(text, ref), `${ref}\n\n${text}`);
    }
    assert.equal(with_ticket_ref('#12 too', ref), `${ref} #12 too`);
    // What it makes, the bridge ties to the ticket
    const turns = [{ role: 'you', text: with_ticket_ref('status?', ref) }];
    assert.deepEqual(mentioned_tickets(turns, [DB]), [ref]);
    // It takes no more of a message's limit than is kept for it
    assert.ok(with_ticket_ref('a\nb', ref).length <= 'a\nb'.length + ref.length + REF_JOIN);
});

test('at_query: an @ starting a word, never an email address', () => {
    assert.deepEqual(at_query('@', 1), { start: 0, end: 1, query: '' });
    assert.deepEqual(at_query('read @invoke-db/AG', 18), { start: 5, end: 18, query: 'invoke-db/AG' });
    assert.deepEqual(at_query('(@ag)', 4), { start: 1, end: 5, query: 'ag' });
    for (const [text, caret] of [['a@b.com', 7], ['@@x', 3], ['@ x', 3], ['@a b', 4], ['@a@b', 2], ['#x', 2]]) {
        assert.equal(at_query(text, caret), null, text);
    }
    const at = at_query('see @AG now', 7);
    assert.equal(insert_ticket('see @AG now', at, 'invoke-db/AGENTS.md').text, 'see invoke-db/AGENTS.md now');
});

test('the @ menu asks the bridge only about the chosen projects it holds', () => {
    const held = [DB, NOTES, 'stevehetzl/dash'];
    assert.deepEqual(held_by_bridge(['StevEhetzl/Invoke-DB', 'me/unheld'], held), [DB]);
    assert.deepEqual(held_by_bridge([DB], []), []);
    assert.equal(files_url('https://mac:8443', '', []), 'https://mac:8443/files?q=');
    assert.equal(
        files_url('https://mac:8443', 'a&b', [DB]),
        'https://mac:8443/files?q=a%26b&repo=stevehetzl%2Finvoke-db'
    );
    assert.deepEqual(parse_files({ files: [{ repo: DB, path: 'a', title: 3 }, { repo: DB }, null] }), [
        { repo: DB, path: 'a' }
    ]);
    assert.deepEqual(parse_files(null), []);
});

// A bridge holding `repos`: `POST /plan` refuses as the real one does (held_repos), and every
// list it was sent is kept
function fake_bridge(repos) {
    const bridge = {
        repos,
        sent: [],
        reads: 0,
        async read_held() {
            bridge.reads++;
            return [...bridge.repos];
        },
        async post(asked) {
            bridge.sent.push(asked);
            try {
                held_repos(asked, { repos: new Map(bridge.repos.map(r => [r, r])) });
            } catch (e) {
                return Response.json({ error: e.message }, { status: 400 });
            }
            return new Response('data: {}');
        }
    };
    return bridge;
}
const DASH = 'stevehetzl/dash';
const send = (bridge, ticked, held, read_held = bridge.read_held) =>
    send_with_projects({ ticked, held, read_held, post: bridge.post });

test('a refused project: the list is read again and the message goes without it, naming it', async () => {
    const bridge = fake_bridge([DB, NOTES]);
    const { res, left_out } = await send(bridge, [DB, DASH], [DB, NOTES, DASH]);
    assert.equal(res.status, 200);
    assert.deepEqual(bridge.sent, [[DB, DASH], [DB]]);
    assert.equal(bridge.reads, 1);
    assert.deepEqual(left_out, [DASH]);
});

test('a bridge that keeps refusing is sent the message once more, and its error shows', async () => {
    const bridge = fake_bridge([DB]);
    // Its /health still lists what /plan refuses
    const { res, left_out } = await send(bridge, [DASH], [DASH], async () => [DB, DASH]);
    assert.equal(bridge.sent.length, 2);
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /doesn't hold stevehetzl\/dash/);
    assert.deepEqual(left_out, []);
});

test('a refusal with /health unread, and any other error, are not sent again', async () => {
    const bridge = fake_bridge([DB]);
    const refused = await send(bridge, [DASH], [DASH], async () => null);
    assert.equal(refused.res.status, 400);
    assert.equal(bridge.sent.length, 1);

    let posts = 0;
    const post = async () => (posts++, Response.json({ error: 'prompt is too long' }, { status: 400 }));
    const other = await send_with_projects({ ticked: [DB], held: [DB], read_held: bridge.read_held, post });
    assert.equal(posts, 1);
    assert.equal(bridge.reads, 0);
    assert.equal((await other.res.json()).error, 'prompt is too long');
});

test('a project missing from the list is looked for again, and named while it is left out', async () => {
    // Read just after a bridge restart, before its lookup had finished
    const bridge = fake_bridge([DB]);
    const without = await send(bridge, [DB, DASH], [DB]);
    assert.deepEqual(without.left_out, [DASH]);
    assert.deepEqual(bridge.sent, [[DB]]);
    bridge.repos = [DB, DASH];
    const back = await send(bridge, [DB, DASH], [DB]);
    assert.deepEqual(back.left_out, []);
    assert.deepEqual(bridge.sent.at(-1), [DB, DASH]);
    // Nothing missing: nothing to read
    const reads = bridge.reads;
    await send(bridge, ['StevEhetzl/Dash'], [DB, DASH]);
    await send(bridge, [], []);
    assert.equal(bridge.reads, reads);
});

// The `@` menu's search as the chat makes it: `held` is the list it has, which reading it again
// replaces, and `GET /files` refuses as the real one does (file_query)
function file_search(bridge_repos, ticked, held) {
    const chat = { held, asked: [], reads: 0, read: () => bridge_repos };
    const url_for = list => files_url('https://mac:8443', 'agents', held_by_bridge(ticked, list));
    chat.url = () => url_for(chat.held);
    chat.search = () =>
        ask_files({
            url: chat.url(),
            url_for,
            async read_held() {
                chat.reads++;
                const list = chat.read();
                if (list) chat.held = list;
                return list;
            },
            async get(url) {
                chat.asked.push(url);
                try {
                    file_query(new URL(url).searchParams, { repos: new Map(bridge_repos.map(r => [r, r])) });
                } catch (e) {
                    return Response.json({ error: e.message }, { status: 400 });
                }
                return Response.json({ files: [] });
            }
        });
    return chat;
}

test('a refused file search: the list is read again and the projects still held are searched', async () => {
    // The page was opened before dash left the bridge's list
    const chat = file_search([DB, NOTES], [DB, DASH], [DB, NOTES, DASH]);
    const stale = chat.url();
    assert.equal(await chat.search(), null);
    assert.equal(chat.reads, 1);
    // The new list makes a new address, which the menu asks in the old one's place
    assert.notEqual(chat.url(), stale);
    assert.equal((await chat.search()).status, 200);
    assert.deepEqual(new URL(chat.asked.at(-1)).searchParams.getAll('repo'), [DB]);
    assert.equal(chat.asked.length, 2);
    assert.equal(chat.reads, 1);
});

test('a refused file search that the list doesn’t change, or that can’t be read, shows the refusal', async () => {
    // Its /health still lists what /files refuses, or doesn't answer
    for (const read of [[DB, DASH], null]) {
        const chat = file_search([DB], [DB, DASH], [DB, DASH]);
        chat.read = () => read;
        assert.equal((await chat.search()).status, 400);
        assert.equal(chat.asked.length, 1);
        assert.equal(chat.reads, 1);
    }
});

test('any other answer to a file search reads nothing again', async () => {
    for (const status of [200, 400, 404, 500]) {
        let reads = 0;
        const res = await ask_files({
            url: 'a',
            url_for: () => 'b',
            read_held: async () => (reads++, []),
            get: async () => Response.json({ error: 'no' }, { status })
        });
        assert.equal(res.status, status);
        assert.equal(reads, 0);
    }
});

test('not_held names what was chosen; health_repos reads only a healthy answer', () => {
    assert.deepEqual(not_held([DB, 'me/Gone', 'me/Gone'], [DB.toUpperCase()]), ['me/Gone']);
    assert.deepEqual(health_repos({ ok: true, repos: [DB, 3] }), [DB]);
    assert.deepEqual(health_repos({ ok: true }), []);
    assert.equal(health_repos(null), null);
    assert.equal(health_repos({ repos: [DB] }), null);
});

const ANSWER = [...FILES, f('stevehetzl/dash', 'AGENTS.md')];
const menu = over =>
    file_menu({ files: ANSWER, loading: false, query: '', ticked: [], repos: [], choices: [DB], ...over });

test('file_menu: none chosen offers only the notes and leads to the dropdown', () => {
    const m = menu({});
    assert.ok(m.files.length && m.files.every(x => x.repo === NOTES));
    assert.equal(m.pick, PICK_FILES);
    assert.equal(menu({ choices: [] }).pick, '');
    assert.equal(menu({ choices: null }).pick, '');
    const none = menu({ query: 'zzz' });
    assert.deepEqual(none, { files: [], note: 'No file matches “zzz” in workspace.', pick: PICK_FILES });
});

test('file_menu: a chosen project’s files and the notes only', () => {
    const m = menu({ query: 'agents', ticked: [DB], repos: [DB] });
    assert.deepEqual(names(m.files), ['invoke-db/AGENTS.md', 'invoke-db/lib/agents.mjs', 'workspace/AGENTS.md']);
    assert.equal(m.pick, '');
    const many = Array.from({ length: 20 }, (_, i) => f(DB, `n${i}.md`));
    assert.equal(file_matches(many, '', [DB]).length, FILES_SHOWN);
});

test('file_menu: an earlier answer is cut down while the next is on its way; errors say why', () => {
    assert.deepEqual(names(menu({ loading: true, query: 'roadm' }).files), ['workspace/projects/invoke-db/roadmap.md']);
    assert.equal(menu({ files: null, loading: true }).note, 'Looking for files…');
    assert.equal(menu({ files: [], error: 'No bridge.' }).note, 'No bridge.');
    assert.equal(menu({ files: [], ticked: [DB], repos: [DB] }).note, 'No files in workspace, invoke-db.');
});
