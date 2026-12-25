// The chat's tickets (#226): the `#` picker's matching and insertion, the menus' keys, the
// projects chosen for it (#243) and kept per conversation, and the ticket links
// (lib/agent-chat.mjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    chat_repo_list,
    chat_ticket_list,
    chat_ticket_pages,
    hash_query,
    insert_ticket,
    link_tickets,
    menu_key,
    menu_scroll,
    no_ticket_note,
    parse_ticket_ref,
    parse_working,
    PICK_FIRST,
    project_choices,
    projects_label,
    ticket_matches,
    ticket_menu,
    ticket_page,
    ticket_ref,
    toggle_all,
    toggle_working,
    with_working,
    working_of
} from '../lib/agent-chat.mjs';
import { chat_about_href, fresh_tabs, ticket_tab } from '../lib/chat-tabs.mjs';
import { parse_markdown } from '../lib/markdown.mjs';
import { SANDBOX_REPO } from '../lib/projects.mjs';
import { ticket_path } from '../lib/ticket.mjs';

const NOW = Date.parse('2026-12-25T12:00:00Z');
const day = n => new Date(NOW - n * 86_400_000).toISOString();

const row = (over = {}) => ({
    kind: 'issue',
    repo: 'stevehetzl/invoke-db',
    number: 1,
    title: 'A ticket',
    board_title: 'invokedb',
    state: 'open',
    status: 'Todo',
    updated_at: day(1),
    closed_at: null,
    ...over
});

test('chat_repo_list: the repos on Work, once each, by short name, never drafts or the sandbox', () => {
    const rows = [
        row({ repo: 'stevehetzl/invoke-db' }),
        row({ repo: 'stevehetzl/dash' }),
        row({ repo: 'StevEhetzl/Dash' }),
        row({ repo: SANDBOX_REPO }),
        row({ kind: 'draft', repo: 'stevehetzl/drafts' }),
        row({ repo: null })
    ];
    assert.deepEqual(chat_repo_list(rows), ['stevehetzl/dash', 'stevehetzl/invoke-db']);
});

test('chat_ticket_list: open tickets first by latest activity, then the recently finished', () => {
    const rows = [
        row({ number: 1, updated_at: day(5) }),
        row({ number: 2, updated_at: day(1) }),
        row({ number: 3, state: 'closed', closed_at: day(2) }),
        row({ number: 4, state: 'closed', closed_at: day(1) }),
        // finished too long ago
        row({ number: 5, state: 'closed', closed_at: day(40) }),
        // Status done but still open: finished
        row({ number: 6, status: 'Done', updated_at: day(3) }),
        // on a second board: once
        row({ number: 2, board_title: 'other' }),
        row({ repo: SANDBOX_REPO, number: 7 }),
        row({ kind: 'draft', number: null }),
        row({ kind: 'pr', repo: 'stevehetzl/dash', number: 8, board_title: null, updated_at: day(0.5) })
    ];
    const list = chat_ticket_list(rows, NOW);
    assert.deepEqual(
        list.map(t => `${t.number}:${t.open ? 'open' : 'done'}`),
        ['8:open', '2:open', '1:open', '4:done', '3:done', '6:done']
    );
    assert.deepEqual(list[0], {
        repo: 'stevehetzl/dash',
        number: 8,
        title: 'A ticket',
        board: 'dash',
        kind: 'pr',
        open: true
    });
    assert.equal(list[1].board, 'invokedb');
});

test('hash_query: a # starting a word opens the menu, with what follows up to the caret', () => {
    assert.deepEqual(hash_query('#', 1), { start: 0, end: 1, query: '' });
    assert.deepEqual(hash_query('look at #12', 11), { start: 8, end: 11, query: '12' });
    assert.deepEqual(hash_query('see (#log', 9), { start: 5, end: 9, query: 'log' });
    assert.deepEqual(hash_query('a\n#fix', 6), { start: 2, end: 6, query: 'fix' });
    // the caret inside the word: the whole word is replaced
    assert.deepEqual(hash_query('x #123 y', 4), { start: 2, end: 6, query: '1' });
    // the caret elsewhere: no menu
    assert.equal(hash_query('#12 and more', 12), null);
});

test('hash_query: # inside a word, an address, a heading or a full reference stays out of the way', () => {
    assert.equal(hash_query('C#', 2), null);
    assert.equal(hash_query('https://x.dev/page#top', 22), null);
    assert.equal(hash_query('stevehetzl/dash#12', 18), null);
    assert.equal(hash_query('##', 2), null);
    assert.equal(hash_query('## Plan', 7), null);
    // a heading: the menu closes at the space
    assert.equal(hash_query('# Plan', 6), null);
    assert.equal(hash_query('# ', 2), null);
    // a picked reference doesn't open it again
    assert.equal(hash_query('stevehetzl/dash#12 ', 19), null);
});

const LIST = [
    { repo: 'stevehetzl/invoke-db', number: 412, title: 'Fix the login page', board: 'invokedb', kind: 'issue', open: true },
    { repo: 'stevehetzl/dash', number: 41, title: 'Telegram digest', board: 'dash', kind: 'issue', open: true },
    { repo: 'stevehetzl/dash', number: 4, title: 'Login timeout', board: 'dash', kind: 'pr', open: true },
    { repo: 'stevehetzl/invoke-db', number: 7, title: 'Old', board: 'invokedb', kind: 'issue', open: false }
];

const ALL = ['stevehetzl/dash', 'stevehetzl/invoke-db'];

test('ticket_matches: by number (an exact one first) or by title, in the list order', () => {
    assert.deepEqual(ticket_matches(LIST, '4', ALL).map(ticket_ref), [
        'stevehetzl/dash#4',
        'stevehetzl/invoke-db#412',
        'stevehetzl/dash#41'
    ]);
    assert.deepEqual(ticket_matches(LIST, 'LOGIN', ALL).map(ticket_ref), ['stevehetzl/invoke-db#412', 'stevehetzl/dash#4']);
    assert.deepEqual(ticket_matches(LIST, '', ALL, 2).map(t => t.number), [412, 41]);
    assert.deepEqual(ticket_matches(LIST, 'nothing', ALL), []);
});

test('ticket_matches: only the chosen projects, none with none chosen, every one with all', () => {
    assert.deepEqual(ticket_matches(LIST, '', []), []);
    assert.deepEqual(ticket_matches(LIST, '4'), []);
    assert.deepEqual(ticket_matches(LIST, '', ['stevehetzl/invoke-db']).map(t => t.number), [412, 7]);
    assert.deepEqual(ticket_matches(LIST, 'login', ['StEvehetzl/Dash']).map(t => t.number), [4]);
    assert.deepEqual(ticket_matches(LIST, 'digest', ['stevehetzl/invoke-db']), []);
    assert.deepEqual(ticket_matches(LIST, '', ALL).map(t => t.number), [412, 41, 4, 7]);
});

const menu = (ticked, over = {}) => ticket_menu({ tickets: LIST, query: '', ticked, repos: ALL, ...over });

test('ticket_menu with none chosen: no tickets, one line that opens the projects', () => {
    assert.deepEqual(menu([]), { tickets: [], note: PICK_FIRST, pick: true });
    assert.deepEqual(menu([], { query: '412', tickets: null }), { tickets: [], note: 'Pick a project first', pick: true });
    // nothing to pick from: the line can't be taken
    assert.deepEqual(menu([], { repos: null }), { tickets: [], note: 'Loading projects…', pick: false });
    assert.deepEqual(menu([], { repos: null, repos_error: 'Couldn’t read the boards just now.' }), {
        tickets: [],
        note: 'Couldn’t read the boards just now.',
        pick: false
    });
    assert.deepEqual(menu([], { repos: [] }), { tickets: [], note: 'No projects on Work.', pick: false });
});

test('ticket_menu with some chosen offers only theirs, with all chosen every project’s', () => {
    const some = menu(['stevehetzl/invoke-db']);
    assert.deepEqual(some.tickets.map(ticket_ref), ['stevehetzl/invoke-db#412', 'stevehetzl/invoke-db#7']);
    assert.equal(some.pick, false);
    assert.deepEqual(menu(ALL).tickets.map(t => t.number), [412, 41, 4, 7]);
    assert.deepEqual(menu(['stevehetzl/invoke-db'], { query: 'digest' }), {
        tickets: [],
        note: 'No ticket matches “digest” in invoke-db.',
        pick: false
    });
    assert.equal(menu(ALL, { tickets: null }).note, 'Loading tickets…');
    assert.equal(menu(ALL, { tickets: null, error: 'Nope' }).note, 'Nope');
});

test('no_ticket_note names the chosen projects', () => {
    assert.equal(no_ticket_note('digest', ['stevehetzl/invoke-db', 'stevehetzl/dash']), 'No ticket matches “digest” in invoke-db, dash.');
    assert.equal(no_ticket_note('', ['stevehetzl/dash']), 'No tickets in dash.');
    assert.equal(no_ticket_note('digest', []), PICK_FIRST);
});

test('project_choices: Work’s repos, ticked or not, and a chosen one that left Work', () => {
    assert.deepEqual(project_choices(ALL, ['STEvehetzl/Dash', 'stevehetzl/gone']), [
        { repo: 'stevehetzl/dash', name: 'dash', checked: true },
        { repo: 'stevehetzl/invoke-db', name: 'invoke-db', checked: false },
        { repo: 'stevehetzl/gone', name: 'gone', checked: true }
    ]);
    assert.deepEqual(project_choices([], []), []);
});

test('toggle_all ticks every project, or clears them when all are ticked', () => {
    assert.deepEqual(toggle_all([], ALL), ALL);
    assert.deepEqual(toggle_all(['stevehetzl/dash'], ALL), ALL);
    assert.deepEqual(toggle_all(ALL, ALL), []);
    assert.deepEqual(toggle_all(['StEvehetzl/Dash', 'stevehetzl/invoke-db', 'stevehetzl/gone'], ALL), []);
});

test('projects_label: the chosen names, or their count when they don’t fit', () => {
    assert.equal(projects_label([], true), '+ Add projects');
    assert.equal(projects_label([], false), '+ Add projects');
    assert.equal(projects_label(['invoke-db', 'dash'], true), 'invoke-db, dash');
    assert.equal(projects_label(['invoke-db', 'dash'], false), '2 projects');
    assert.equal(projects_label(['invoke-db'], false), '1 project');
});

test('insert_ticket puts the full reference and a space where the # word was', () => {
    const text = 'look at #log please';
    const at = /** @type {{ start: number, end: number }} */ (hash_query(text, 12));
    assert.deepEqual(insert_ticket(text, at, 'stevehetzl/invoke-db#412'), {
        text: 'look at stevehetzl/invoke-db#412 please',
        caret: 33
    });
    const end = /** @type {{ start: number, end: number }} */ (hash_query('#4', 2));
    assert.deepEqual(insert_ticket('#4', end, 'stevehetzl/dash#4'), { text: 'stevehetzl/dash#4 ', caret: 18 });
    assert.equal(ticket_ref({ repo: 'stevehetzl/dash', number: 4 }), 'stevehetzl/dash#4');
});

test('menu_key: arrows move and wrap, Enter or Tab picks, Esc closes, nothing to pick lets Enter send', () => {
    assert.deepEqual(menu_key('ArrowDown', false, 0, 3), { move: 1 });
    assert.deepEqual(menu_key('ArrowDown', false, 2, 3), { move: 0 });
    assert.deepEqual(menu_key('ArrowUp', false, 0, 3), { move: 2 });
    assert.deepEqual(menu_key('Enter', false, 1, 3), { pick: true });
    assert.deepEqual(menu_key('Tab', false, 1, 3), { pick: true });
    assert.equal(menu_key('Enter', true, 1, 3), null);
    assert.deepEqual(menu_key('Escape', false, 0, 3), { close: true });
    assert.deepEqual(menu_key('Escape', false, 0, 0), { close: true });
    assert.equal(menu_key('Enter', false, 0, 0), null);
    assert.equal(menu_key('a', false, 0, 3), null);
});

test('menu_scroll moves a short menu only as far as the picked row needs', () => {
    assert.equal(menu_scroll(0, 100, 4, 30), 0);
    assert.equal(menu_scroll(0, 100, 94, 30), 24);
    assert.equal(menu_scroll(124, 100, 34, 30), 34);
    assert.equal(menu_scroll(24, 100, 64, 30), 24);
});

test('parse_ticket_ref reads a full reference only', () => {
    assert.deepEqual(parse_ticket_ref('stevehetzl/invoke-db#412'), { repo: 'stevehetzl/invoke-db', number: 412 });
    assert.equal(parse_ticket_ref('#412'), null);
    assert.equal(parse_ticket_ref('stevehetzl/invoke-db#0'), null);
    assert.equal(parse_ticket_ref('a/b#1 extra'), null);
    assert.equal(parse_ticket_ref(null), null);
});

test('the chosen projects are kept per conversation', () => {
    assert.deepEqual(parse_working('nope'), {});
    assert.deepEqual(parse_working('[1]'), {});
    assert.deepEqual(parse_working('{"a":["x/y",3],"b":[],"c":"z"}'), { a: ['x/y'] });
    let saved = with_working({}, 'c1', ['stevehetzl/invoke-db']);
    saved = with_working(saved, 'c2', ['stevehetzl/dash', 'stevehetzl/dash']);
    assert.deepEqual(working_of(saved, 'c1'), ['stevehetzl/invoke-db']);
    assert.deepEqual(working_of(saved, 'c2'), ['stevehetzl/dash']);
    assert.deepEqual(working_of(saved, 'other'), []);
    assert.deepEqual(working_of(saved, null), []);
    assert.deepEqual(working_of(saved, 'constructor'), []);
    // none ticked forgets it; the oldest go past the limit
    assert.deepEqual(Object.keys(with_working(saved, 'c1', [])), ['c2']);
    assert.deepEqual(Object.keys(with_working(saved, 'c3', ['a/b'], 2)), ['c2', 'c3']);
    // set again: moved to the newest
    assert.deepEqual(Object.keys(with_working(saved, 'c1', ['a/b'])), ['c2', 'c1']);
});

test('toggle_working keeps the repos in Work’s order', () => {
    const order = ['stevehetzl/dash', 'stevehetzl/invoke-db', 'stevehetzl/web'];
    assert.deepEqual(toggle_working([], 'stevehetzl/web', order), ['stevehetzl/web']);
    assert.deepEqual(toggle_working(['stevehetzl/web'], 'stevehetzl/dash', order), ['stevehetzl/dash', 'stevehetzl/web']);
    assert.deepEqual(toggle_working(['stevehetzl/dash', 'stevehetzl/web'], 'stevehetzl/dash', order), ['stevehetzl/web']);
    assert.deepEqual(toggle_working(['StEvehetzl/Dash'], 'stevehetzl/dash', order), []);
});

const PAGES = chat_ticket_pages([
    row({ number: 412 }),
    row({ repo: 'stevehetzl/dash', number: 3 }),
    row({ repo: 'stevehetzl/dash', number: 9, kind: 'pr' })
]);
const linked = md => link_tickets(parse_markdown(md), PAGES);
const text = t => ({ type: 'text', text: t });

test('ticket_page is the ticket page’s path', () => {
    assert.equal(ticket_page('stevehetzl/invoke-db', 412), '/boards/invoke-db/412');
    assert.equal(ticket_page('stevehetzl/invoke-db', 412), ticket_path({ kind: 'issue', repo: 'stevehetzl/invoke-db', number: 412 }));
});

test('chat_ticket_pages: the board rows, and a linked PR as its issue’s page', () => {
    const rows = [
        row({ number: 1, pr: 2 }),
        // a PR that is a row itself keeps its own page, whichever row comes first
        row({ number: 3, pr: 4 }),
        row({ number: 4, kind: 'pr' }),
        // finished long ago: its page is still there
        row({ repo: 'stevehetzl/dash', number: 5, state: 'closed', closed_at: day(90) }),
        row({ repo: SANDBOX_REPO, number: 6 }),
        row({ kind: 'draft', number: null })
    ];
    assert.deepEqual(chat_ticket_pages(rows), {
        'stevehetzl/invoke-db#1': '/boards/invoke-db/1',
        'stevehetzl/invoke-db#2': '/boards/invoke-db/1',
        'stevehetzl/invoke-db#3': '/boards/invoke-db/3',
        'stevehetzl/invoke-db#4': '/boards/invoke-db/4',
        'stevehetzl/dash#5': '/boards/dash/5'
    });
});

test('link_tickets: a number with no ticket page goes to GitHub, not to a 404', () => {
    const [ref] = linked('stevehetzl/dash#241')[0].children;
    assert.equal(ref.href, 'https://github.com/stevehetzl/dash/issues/241');
    assert.equal(ref.ticket, undefined);
    const url = 'https://github.com/stevehetzl/dash/pull/241';
    assert.deepEqual(linked(url)[0].children, [{ type: 'link', href: url, children: [text(url)], auto: true }]);
});

test('link_tickets: a full reference with a ticket page links to it, another repo’s to GitHub', () => {
    assert.deepEqual(linked('See stevehetzl/invoke-db#412, then octo/cat#5.'), [
        {
            type: 'paragraph',
            children: [
                text('See '),
                { type: 'link', href: '/boards/invoke-db/412', children: [text('stevehetzl/invoke-db#412')], ticket: true },
                text(', then '),
                { type: 'link', href: 'https://github.com/octo/cat/issues/5', children: [text('octo/cat#5')] },
                text('.')
            ]
        }
    ]);
    // any case, inside bold, a list and a table
    assert.deepEqual(linked('**StEvehetzl/Dash#3**')[0], {
        type: 'paragraph',
        children: [
            {
                type: 'strong',
                children: [{ type: 'link', href: '/boards/dash/3', children: [text('StEvehetzl/Dash#3')], ticket: true }]
            }
        ]
    });
    const list = linked('- stevehetzl/dash#3')[0];
    assert.equal(list.type, 'list');
    assert.equal(list.items[0][0].children[0].href, '/boards/dash/3');
    const table = linked('| PR |\n| --- |\n| stevehetzl/dash#9 |')[0];
    assert.equal(table.rows[0][0][0].href, '/boards/dash/9');
});

test('link_tickets: a GitHub address of an issue or PR with a ticket page links to it', () => {
    const [p] = linked('At https://github.com/stevehetzl/invoke-db/pull/412 and https://github.com/stevehetzl/dash/issues/3#issuecomment-1.');
    assert.deepEqual(
        p.children.filter(n => n.type === 'link').map(n => [n.href, n.ticket ?? false, n.children[0].text]),
        [
            ['/boards/invoke-db/412', true, 'https://github.com/stevehetzl/invoke-db/pull/412'],
            ['/boards/dash/3', true, 'https://github.com/stevehetzl/dash/issues/3#issuecomment-1']
        ]
    );
    // another repo's, or another page of the repo, stays on GitHub
    const [q] = linked('https://github.com/octo/cat/issues/5 https://github.com/stevehetzl/dash/pull/3/files');
    assert.deepEqual(
        q.children.filter(n => n.type === 'link').map(n => n.href),
        ['https://github.com/octo/cat/issues/5', 'https://github.com/stevehetzl/dash/pull/3/files']
    );
});

test('link_tickets leaves code, Markdown links, bare #123 and addresses with a fragment alone', () => {
    assert.deepEqual(linked('`stevehetzl/dash#3` and #12'), [
        { type: 'paragraph', children: [{ type: 'code', text: 'stevehetzl/dash#3' }, text(' and #12')] }
    ]);
    assert.deepEqual(linked('```\nstevehetzl/dash#3\n```'), [{ type: 'code', lang: '', text: 'stevehetzl/dash#3' }]);
    assert.deepEqual(linked('[the PR](https://github.com/stevehetzl/dash/pull/3)')[0].children, [
        { type: 'link', href: 'https://github.com/stevehetzl/dash/pull/3', children: [text('the PR')] }
    ]);
    // a path or an address isn't a reference
    assert.deepEqual(linked('docs/a/b#2 x.y/z#3')[0].children, [text('docs/a/b#2 x.y/z#3')]);
    assert.deepEqual(linked('https://example.com/stevehetzl/dash#3')[0].children.map(n => n.type), ['link']);
    assert.equal(linked('https://example.com/stevehetzl/dash#3')[0].children[0].href, 'https://example.com/stevehetzl/dash#3');
});

test('"Chat about this" opens a new chat with the reference in its box and its project chosen', () => {
    assert.equal(chat_about_href('stevehetzl/invoke-db', 412), '/chat?ticket=stevehetzl%2Finvoke-db%23412');
    let n = 0;
    const key = () => `k${++n}`;
    const saved = { tabs: [{ key: 'a', id: 'c1' }], active: 'a' };
    const next = ticket_tab(saved, 'stevehetzl/invoke-db#412', key);
    assert.equal(next.tabs.length, 2);
    const shown = next.tabs.find(t => t.key === next.active);
    assert.deepEqual(shown, { key: 'k1', id: null, draft: 'stevehetzl/invoke-db#412', working: ['stevehetzl/invoke-db'] });
    // not a reference: as it was
    assert.equal(ticket_tab(saved, '#412', key), saved);
    assert.equal(ticket_tab(saved, null, key), saved);
    // a page with only a new chat uses it
    const fresh = fresh_tabs(() => 'f');
    assert.deepEqual(ticket_tab(fresh, 'stevehetzl/dash#3', key).tabs, [
        { key: 'f', id: null, draft: 'stevehetzl/dash#3', working: ['stevehetzl/dash'] }
    ]);
});
