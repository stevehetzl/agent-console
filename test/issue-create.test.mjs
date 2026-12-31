import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    blocked_by,
    board_repos,
    check_draft,
    file_issue,
    fill_refs,
    github_error,
    to_create
} from '../lib/issue-create.mjs';

const OWNER = { login: 'stevehetzl', token: 'tok' };
const repos = board_repos([
    { repo: 'stevehetzl/invokedb' },
    { repo: 'stevehetzl/agent-console' },
    { repo: null },
    { repo: 'not a repo' },
    { repo: 'stevehetzl/invokedb' }
]);
const draft = { repo: 'stevehetzl/invokedb', title: ' Add a thing ', body: 'Why', labels: ['enhancement'] };

test('board_repos keeps the boards’ repos, by lowercase name', () => {
    assert.deepEqual([...repos.entries()], [
        ['stevehetzl/invokedb', 'stevehetzl/invokedb'],
        ['stevehetzl/agent-console', 'stevehetzl/agent-console']
    ]);
});

test('check_draft refuses when signed out', () => {
    for (const session of [null, undefined, { login: 'x' }, { token: 't' }]) {
        const r = check_draft(draft, { session, repos });
        assert.equal(r.ok, false);
        assert.match(r.error, /Sign in/);
    }
});

test('check_draft refuses a repo that isn’t on a board, whatever the browser sent', () => {
    for (const repo of ['stevehetzl/secret', 'evil/invokedb', '../stevehetzl/invokedb', 'stevehetzl/invokedb/x']) {
        const r = check_draft({ ...draft, repo }, { session: OWNER, repos });
        assert.equal(r.ok, false, repo);
        assert.match(r.error, /isn’t on any of the boards/);
    }
    assert.match(check_draft({ ...draft, repo: null }, { session: OWNER, repos }).error, /no repo/);
    assert.equal(check_draft(draft, { session: OWNER, repos: new Map() }).ok, false);
});

test('check_draft passes a draft on a board, with the board’s spelling of the repo', () => {
    assert.deepEqual(check_draft({ ...draft, repo: 'SteveHetzl/InvokeDB' }, { session: OWNER, repos }), {
        ok: true,
        issue: { repo: 'stevehetzl/invokedb', title: 'Add a thing', body: 'Why', labels: ['enhancement'] }
    });
});

test('check_draft adds `agent` only for hand to agents', () => {
    const labels = ['bug', 'agent', 'bug', '', 7];
    assert.deepEqual(check_draft({ ...draft, labels }, { session: OWNER, repos }).issue.labels, ['bug']);
    assert.deepEqual(check_draft({ ...draft, labels, agent: true }, { session: OWNER, repos }).issue.labels, [
        'bug',
        'agent'
    ]);
    assert.deepEqual(check_draft({ ...draft, labels: undefined, agent: 'yes' }, { session: OWNER, repos }).issue.labels, []);
});

test('check_draft needs a title of a sensible size', () => {
    assert.match(check_draft({ ...draft, title: '  ' }, { session: OWNER, repos }).error, /no title/);
    assert.match(check_draft({ ...draft, title: 'x'.repeat(257) }, { session: OWNER, repos }).error, /over 256/);
});

const made = number => ({ repo: 'stevehetzl/invokedb', number, url: 'u' });
/** A plan's cards, from their bodies: draft N is titled "Title N". */
const plan = (...bodies) => bodies.map((body, i) => ({ title: `Title ${i + 1}`, body, created: null }));

test('blocked_by reads only the list on a “Blocked by” or “After” line', () => {
    const cases = [
        ['Blocked by #draft-1', [1]],
        ['After #draft-1.', [1]],
        ['## Context\r\n\r\nBlocked by #draft-1, #draft-2\r\nMore.', [1, 2]],
        ['Blocked by #draft-1, #draft-2, and #draft-3 & #draft-4 and #draft-5', [1, 2, 3, 4, 5]],
        ['- Blocked by: #draft-2\n**Blocked by** #draft-3\n**Blocked by:** #draft-4', [2, 3, 4]],
        ['blocked by #12, owner/name#3 and #draft-2', [2]],
        ['Blocked by #draft-1 (the tables) and #draft-2', [1, 2]],
        ['Blocked by #draft-1. Leave the first run to #draft-8.', [1]],
        ['After #draft-1 ships, tell #draft-2', [1]],
        ['Blocked by #draft-1\nBlocked by #draft-1', [1]],
        ['Leave the first real run to #draft-8.', []],
        ['It is blocked by #draft-1', []],
        ['After the move, #draft-2 does the rest', []],
        ['Blocked by #draft-1x', []],
        ['', []]
    ];
    for (const [body, deps] of cases) assert.deepEqual(blocked_by(body), deps, body);
});

test('fill_refs puts in the numbers of the drafts created, on any line', () => {
    const cards = plan('', '', 'Blocked by #draft-1, #draft-2\nSee #draft-1. Not #draft-1x.');
    cards[0].created = made(12);
    cards[1].created = made(13);
    assert.deepEqual(fill_refs(cards, 2), {
        ok: true,
        body: 'Blocked by stevehetzl/invokedb#12, stevehetzl/invokedb#13\nSee stevehetzl/invokedb#12. Not #draft-1x.'
    });
    assert.deepEqual(fill_refs(plan('No links'), 0), { ok: true, body: 'No links' });
});

test('fill_refs gives a later draft mentioned in passing its current title, without waiting', () => {
    const cards = plan('Leave the first real run to #draft-2, as #draft-2 says.', '');
    cards[1].title = ' Run it, after #draft-1 ';
    assert.deepEqual(fill_refs(cards, 0), {
        ok: true,
        body: 'Leave the first real run to "Run it, after draft 1", as "Run it, after draft 1" says.'
    });
    cards[1].title = ' ';
    assert.equal(fill_refs(cards, 0).body, 'Leave the first real run to draft 2, as draft 2 says.');
});

test('fill_refs waits for a draft on a dependency line, and names it', () => {
    assert.deepEqual(fill_refs(plan('', 'Blocked by #draft-1'), 1), {
        ok: false,
        error: 'It’s blocked by draft 1, which isn’t created yet: create that first.'
    });
    const cards = plan('', '', '', 'After #draft-1, #draft-2 and #draft-3.');
    cards[1].created = made(5);
    assert.equal(
        fill_refs(cards, 3).error,
        'It’s blocked by draft 1 and draft 3, which aren’t created yet: create those first.'
    );
});

test('fill_refs names the drafts of a loop of dependency lines', () => {
    const error = 'Drafts 1, 2 and 3 block each other in a loop: edit one of them to break it.';
    const cards = plan('Blocked by #draft-3', 'Blocked by #draft-1', 'Blocked by #draft-2', 'Blocked by #draft-2');
    for (const i of [0, 1, 2]) assert.equal(fill_refs(cards, i).error, error);
    // One waiting on the loop is told of it too: "create that first" would lead nowhere
    assert.equal(fill_refs(cards, 3).error, error);
    assert.match(fill_refs(plan('Blocked by #draft-2', 'After #draft-1'), 0).error, /^Drafts 1 and 2 block/);
    // A created draft is no longer waited for, so the loop is gone
    cards[2].created = made(7);
    assert.equal(fill_refs(cards, 0).ok, true);
});

test('fill_refs doesn’t call a shared dependency a loop', () => {
    const cards = plan('', 'Blocked by #draft-1', 'Blocked by #draft-1', 'Blocked by #draft-2, #draft-3');
    assert.match(fill_refs(cards, 3).error, /blocked by draft 2 and draft 3,/);
});

test('fill_refs stops on a dependency line naming the draft itself or one not in the plan', () => {
    assert.equal(
        fill_refs(plan('', 'Blocked by #draft-2'), 1).error,
        'It says it’s blocked by itself (draft 2): edit that line.'
    );
    assert.equal(
        fill_refs(plan('', 'Blocked by #draft-9'), 1).error,
        'It says it’s blocked by draft 9, not in this plan: edit that line.'
    );
    assert.match(fill_refs(plan('After #draft-0'), 0).error, /draft 0, not in this plan/);
});

test('fill_refs makes no link of a mention of itself or of a draft not in the plan', () => {
    assert.deepEqual(fill_refs(plan('This is #draft-1, not #draft-9 or #draft-0.'), 0), {
        ok: true,
        body: 'This is "Title 1", not draft 9 or draft 0.'
    });
});

test('fill_refs lets a plan whose mentions went round be filed in the order 5, 6, 8', () => {
    const cards = plan(
        '',
        '',
        '',
        '',
        'Leave the first real run to #draft-8.',
        'Blocked by #draft-5',
        '',
        'Blocked by #draft-6'
    );
    assert.equal(fill_refs(cards, 7).error, 'It’s blocked by draft 6, which isn’t created yet: create that first.');
    const bodies = [4, 5, 7].map(i => {
        const filled = fill_refs(cards, i);
        cards[i].created = made(i + 100);
        return filled.body;
    });
    assert.deepEqual(bodies, [
        'Leave the first real run to "Title 8".',
        'Blocked by stevehetzl/invokedb#104',
        'Blocked by stevehetzl/invokedb#105'
    ]);
});

test('to_create takes the checked cards not yet created, in order (a retry files no duplicates)', () => {
    const cards = [
        { include: true, created: null },
        { include: false, created: null },
        { include: true, created: { number: 3 } },
        { include: true, created: null }
    ];
    assert.deepEqual(to_create(cards), [0, 3]);
    assert.deepEqual(to_create([]), []);
});

function fake(answers) {
    const calls = [];
    const f = async (url, init = {}) => {
        calls.push({ url, ...init });
        const [status, body] = answers.shift();
        return { ok: status < 300, status, json: async () => body };
    };
    return { f, calls };
}

const issue = { repo: 'stevehetzl/invokedb', title: 'Add a thing', body: 'Why', labels: ['bug', 'agent'] };

test('file_issue posts the issue with the owner’s token', async () => {
    const { f, calls } = fake([
        [200, [{ number: 4, title: 'Other', html_url: 'x' }, { number: 5, title: 'Add a thing', pull_request: {} }]],
        [201, { number: 9, html_url: 'https://github.com/stevehetzl/invokedb/issues/9' }]
    ]);
    const r = await file_issue({ issue, session: OWNER, fetch: f, now: Date.parse('2026-11-29T12:00:00Z') });
    assert.deepEqual(r, {
        ok: true,
        repo: 'stevehetzl/invokedb',
        number: 9,
        url: 'https://github.com/stevehetzl/invokedb/issues/9',
        existing: false
    });
    assert.match(calls[0].url, /\/repos\/stevehetzl\/invokedb\/issues\?state=open&creator=stevehetzl&since=2026-11-28T12/);
    assert.equal(calls[1].method, 'POST');
    assert.equal(calls[1].url, 'https://api.github.com/repos/stevehetzl/invokedb/issues');
    assert.equal(calls[1].headers.authorization, 'Bearer tok');
    assert.deepEqual(JSON.parse(calls[1].body), { title: 'Add a thing', body: 'Why', labels: ['bug', 'agent'] });
});

test('file_issue returns an open issue of the same title instead of filing it twice', async () => {
    const labels = [{ name: 'bug' }, { name: 'Agent' }];
    const { f, calls } = fake([[200, [{ number: 7, title: 'Add a thing', html_url: 'u7', labels }]]]);
    const r = await file_issue({ issue, session: OWNER, fetch: f });
    assert.deepEqual(r, { ok: true, repo: 'stevehetzl/invokedb', number: 7, url: 'u7', existing: true });
    assert.equal(calls.length, 1);
});

test('file_issue adds `agent` to an issue already filed without it', async () => {
    const { f, calls } = fake([
        [200, [{ number: 7, title: 'Add a thing', html_url: 'u7', labels: [{ name: 'bug' }] }]],
        [200, [{ name: 'bug' }, { name: 'agent' }]]
    ]);
    const r = await file_issue({ issue, session: OWNER, fetch: f });
    assert.deepEqual(r, { ok: true, repo: 'stevehetzl/invokedb', number: 7, url: 'u7', existing: true });
    assert.equal(calls.length, 2);
    assert.equal(calls[1].method, 'POST');
    assert.equal(calls[1].url, 'https://api.github.com/repos/stevehetzl/invokedb/issues/7/labels');
    assert.equal(calls[1].headers.authorization, 'Bearer tok');
    assert.deepEqual(JSON.parse(calls[1].body), { labels: ['agent'] });
});

test('file_issue says so when an issue already filed can’t get its labels', async () => {
    const { f } = fake([
        [200, [{ number: 7, title: 'Add a thing', html_url: 'u7', labels: [] }]],
        [403, { message: 'Forbidden' }]
    ]);
    const r = await file_issue({ issue, session: OWNER, fetch: f });
    assert.equal(r.ok, false);
    assert.match(r.error, /Already filed as stevehetzl\/invokedb#7, but adding bug, agent failed: .*HTTP 403: Forbidden/);
});

test('file_issue reports GitHub’s refusal and network errors, never retrying the POST', async () => {
    const { f, calls } = fake([
        [200, []],
        [404, { message: 'Not Found' }]
    ]);
    const r = await file_issue({ issue, session: OWNER, fetch: f });
    assert.equal(r.ok, false);
    assert.match(r.error, /HTTP 404: Not Found/);
    assert.equal(calls.length, 2);
    const down = await file_issue({
        issue,
        session: OWNER,
        fetch: async () => {
            throw new TypeError('fetch failed');
        }
    });
    assert.deepEqual(down, { ok: false, error: 'Couldn’t reach GitHub. Try again.' });
});

test('github_error never echoes more than the message', () => {
    assert.match(github_error(401, {}), /Sign out and in/);
    assert.equal(github_error(422, { message: 'Validation Failed' }), 'GitHub answered HTTP 422: Validation Failed.');
    assert.equal(github_error(500, null), 'GitHub answered HTTP 500.');
});

test('check_draft: hand to agents only in a repo with an agent queue (#462)', () => {
    const queues = new Set(['stevehetzl/agent-console']);
    const ask = (repo, agent) => check_draft({ ...draft, repo, agent }, { session: OWNER, repos, queues });
    assert.match(ask('stevehetzl/invokedb', true).error, /No agents work in stevehetzl\/invokedb/);
    assert.equal(ask('stevehetzl/invokedb', false).ok, true);
    assert.deepEqual(ask('stevehetzl/agent-console', true).issue.labels, ['enhancement', 'agent']);
});
