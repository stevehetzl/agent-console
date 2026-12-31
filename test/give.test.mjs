// (#420) Giving an issue marked as the owner's to an agent, and taking one back.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { add_refusal } from '../lib/label-toggle.mjs';
import {
    blockers_of,
    can_take_back,
    check_stuck_request,
    give_href,
    local_session,
    offers_take_back,
    read_stuck,
    send_stuck,
    text_mark
} from '../lib/stuck.mjs';

const REPO = 'stevehetzl/agent-console';
const LINE = 'Needs a local session: the pictures are taken in a browser.';
const WORKFLOWS = 'Needs a local session: it only changes .github/workflows/';
const BODY = `${LINE}\r\n\r\n## Context\r\n\r\nSome pictures.\r\n`;
const WITHOUT = '\r\n## Context\r\n\r\nSome pictures.\r\n';

const issue_data = (labels = ['you'], extra = {}) => ({
    number: 39,
    state: 'open',
    user: { login: 'stevehetzl' },
    body: BODY,
    labels: labels.map(name => ({ name })),
    ...extra
});

/**
 * A made-up GitHub: answers the reads from `world` and records the writes. `fail` answers a
 * write (by `METHOD path` under the repo) with a status, or throws for 0.
 */
function github(world = {}, fail = {}) {
    const reads = [];
    const writes = [];
    const fetch = async (url, init) => {
        const { pathname } = new URL(url);
        const path = pathname.replace(`/repos/${REPO}`, '');
        const method = init.method ?? 'GET';
        const json = (data, status = 200) => ({ status, json: async () => data });
        if (method !== 'GET') {
            const body = init.body ? JSON.parse(init.body) : undefined;
            const status = fail[`${method} ${path}`];
            if (status === 0) throw new Error('network');
            if (status) return json({ message: 'Nope' }, status);
            writes.push({ method, path, body });
            return json({});
        }
        reads.push(path);
        if (path === '') return json(world.repo ?? { private: false, visibility: 'public', default_branch: 'main' });
        if (path === '/issues/39') return json(world.issue ?? issue_data());
        if (path === '/pulls/40') return world.pr ? json(world.pr) : json({}, 404);
        if (path === '/issues/39/comments') return json(world.comments ?? []);
        if (path === '/actions/runs') {
            const status = new URL(url).searchParams.get('status');
            return json({ workflow_runs: status === 'in_progress' ? (world.runs ?? []) : [] });
        }
        if (path === '/actions/workflows/agent-queue.yml') {
            return world.queue === null ? json({}, 404) : json(world.queue ?? { state: 'active' });
        }
        // Blockers: `world.issues` by number, or by a whole path for another repo's
        const other = world.issues?.[path.replace(/^\/issues\//, '')];
        return other ? json({ state: other }) : json({}, 404);
    };
    return { fetch, reads, writes };
}

const steps = writes => writes.map(w => `${w.method} ${w.path}`);

const give = async (gh, extra = {}, body = BODY) =>
    send_stuck({
        fetch: gh.fetch,
        token: 't',
        login: 'stevehetzl',
        repo: REPO,
        issue: 39,
        pr: null,
        number: 39,
        action: 'give',
        text: 'Leave the pictures out.',
        seen: await text_mark(body),
        ...extra
    });

const read = (gh, extra = {}) =>
    read_stuck({ fetch: gh.fetch, token: 't', repo: REPO, issue: 39, pr: null, actions: true, ...extra });

const GIVE = [
    'PATCH /issues/39',
    'POST /issues/39/comments',
    'POST /issues/39/labels',
    'DELETE /issues/39/labels/agent-stuck',
    'DELETE /issues/39/labels/you'
];
const stuck_world = { issue: issue_data(['you', 'agent-stuck']) };

test('local_session: only that line comes out, the rest as it was', () => {
    assert.deepEqual(local_session(BODY), { lines: [LINE], taken: [LINE], body: WITHOUT });
    // Last line without an ending
    assert.equal(local_session(`a\n${LINE}`).body, 'a\n');
    // Only at the start of a line, as written
    for (const body of ['It says: Needs a local session.', `  ${LINE}`, 'needs a local session, maybe', 'Needs a local sessions']) {
        assert.deepEqual(local_session(body), { lines: [], taken: [], body }, body);
    }
    assert.deepEqual(local_session(null), { lines: [], taken: [], body: '' });
});

test('local_session: the workflows line is shown and left in', () => {
    for (const line of [WORKFLOWS, `${WORKFLOWS}.`, 'Needs a local session: it only changes `.github/workflows/`.']) {
        const body = `${line}\n\nText.\n`;
        assert.deepEqual(local_session(body), { lines: [line], taken: [], body }, line);
    }
    // A line about more than the workflow files comes out
    const more = 'Needs a local session: it only changes .github/workflows/ci.yml on the Mac';
    assert.deepEqual(local_session(more).taken, [more]);
    assert.deepEqual(local_session(`${WORKFLOWS}\n${LINE}\n`).body, `${WORKFLOWS}\n`);
});

test('blockers_of: the lists on “Blocked by” lines, never itself or a bad name', () => {
    const body = [
        'Blocked by #5, #6 (the tables) and stevehetzl/invoke-db#7.',
        '- **Blocked by:** #5 & #8',
        'This is blocked by #9',
        'Blocked by #39, ../..#1, x/..#2'
    ].join('\r\n');
    assert.deepEqual(blockers_of(body, REPO, 39), [
        { repo: REPO, number: 5 },
        { repo: REPO, number: 6 },
        { repo: 'stevehetzl/invoke-db', number: 7 },
        { repo: REPO, number: 8 }
    ]);
    assert.deepEqual(blockers_of('Blocked by ../..#1', REPO, 39), []);
});

test('read_stuck: the reason for anyone, what to do only with actions', async () => {
    const visitor = await read(github(), { actions: false });
    assert.deepEqual(visitor.local, [LINE]);
    assert.equal(visitor.give, null);
    assert.equal(visitor.mine, false);
    assert.equal(visitor.plan, null);

    const owner = await read(github());
    assert.deepEqual(owner.give.lines, [LINE]);
    assert.equal(owner.give.reason, null);
    assert.match(owner.give.says, /^The queue starts Implement on it, in its turn\./);
    assert.equal(owner.give.seen, await text_mark(BODY));

    const none = await read(github({ issue: issue_data(['you'], { body: 'Just text.' }) }));
    assert.deepEqual(none.local, []);
    assert.deepEqual(none.give.lines, []);
});

test('read_stuck: a private repo’s text is never read', async () => {
    const gh = github({ repo: { private: true } });
    assert.deepEqual(await read(gh), { public: false });
    assert.deepEqual(gh.reads, ['']);
});

test('read_stuck: open blockers are named, closed ones aren’t', async () => {
    const body = 'Blocked by #5, #6, #7 and stevehetzl/private#8\n';
    const world = { issue: issue_data(['you'], { body }), issues: { 5: 'open', 6: 'closed', 7: 'open' } };
    const { give: plan } = await read(github(world));
    assert.match(plan.says, /waits for #5 and #7 \(open\), then starts it/);
    assert.match(plan.says, /Couldn’t check stevehetzl\/private#8/);
    assert.ok(!plan.says.includes('#6'));
    assert.equal(plan.reason, null);
});

test('read_stuck: not offered where the queue wouldn’t take it', async () => {
    for (const [world, extra, said] of [
        [{ pr: { number: 40, state: 'open', labels: [] } }, { pr: 40 }, /PR #40 is open/],
        [{ issue: issue_data(['you'], { user: { login: 'someone' } }) }, {}, /only works issues/],
        [{ queue: null }, {}, /queue is off or missing/],
        [{ queue: { state: 'disabled_manually' } }, {}, /queue is off or missing/]
    ]) {
        const gh = github(world);
        assert.match((await read(gh, extra)).give.reason, said);
        const out = await give(github(world), extra);
        assert.equal(out.ok, false);
        assert.match(out.error, said);
    }
    const gh = github({ queue: null });
    await give(gh);
    assert.deepEqual(gh.writes, []);
});

test('give: the line out, the note, agent, agent-stuck off, and you last', async () => {
    const gh = github(stuck_world);
    const out = await give(gh);
    assert.equal(out.ok, true);
    assert.deepEqual(steps(gh.writes), GIVE);
    assert.deepEqual(gh.writes[0].body, { body: WITHOUT });
    assert.deepEqual(gh.writes[1].body, { body: 'Leave the pictures out.' });
    assert.deepEqual(gh.writes[2].body, { labels: ['agent'] });
    assert.match(out.next, /starts Implement/);
});

test('give: only the steps there’s something to do for', async () => {
    const plain = github({ issue: issue_data(['you', 'agent'], { body: 'Just text.' }) });
    assert.equal((await give(plain, { text: '' }, 'Just text.')).ok, true);
    assert.deepEqual(steps(plain.writes), ['DELETE /issues/39/labels/you']);

    const workflows = github({ issue: issue_data(['you'], { body: WORKFLOWS }) });
    assert.equal((await give(workflows, { text: '' }, WORKFLOWS)).ok, true);
    assert.deepEqual(steps(workflows.writes), ['POST /issues/39/labels', 'DELETE /issues/39/labels/you']);
});

test('give: each step failing stops there and leaves you on', async () => {
    const names = [
        'take the “Needs a local session” line out of the text',
        'post your comment',
        'add agent',
        'remove agent-stuck',
        'remove you'
    ];
    for (let i = 0; i < GIVE.length; i++) {
        for (const status of [403, 0]) {
            const gh = github(stuck_world, { [GIVE[i]]: status });
            const out = await give(gh);
            assert.equal(out.ok, false);
            assert.deepEqual(steps(gh.writes), GIVE.slice(0, i), GIVE[i]);
            assert.equal(out.done.length, i);
            assert.deepEqual(out.left, names.slice(i));
            // Unsure only about `you` itself
            assert.equal(out.error.includes('you is still on it'), !(status === 0 && i === GIVE.length - 1));
        }
    }
});

test('give: a text that changed since the page was read is refused', async () => {
    const gh = github({ issue: issue_data(['you'], { body: `${BODY}One more thing.\n` }) });
    const out = await give(gh);
    assert.equal(out.ok, false);
    assert.match(out.error, /text has changed/);
    assert.deepEqual(gh.writes, []);
});

test('give: sent again after a failure, the note isn’t posted twice', async () => {
    const comments = [{ user: { login: 'stevehetzl' }, body: 'Leave the pictures out.' }];
    const gh = github({ issue: issue_data(['you', 'agent'], { body: WITHOUT }), comments });
    const out = await give(gh, {}, WITHOUT);
    assert.equal(out.ok, true);
    assert.deepEqual(steps(gh.writes), ['DELETE /issues/39/labels/you']);
});

test('give: refused for another number, or an issue no longer yours', async () => {
    for (const [world, extra] of [
        [{}, { number: 40 }],
        [{ issue: issue_data(['agent']) }, {}],
        [{ issue: issue_data(['you'], { state: 'closed' }) }, {}]
    ]) {
        const gh = github(world);
        assert.equal((await give(gh, extra)).ok, false, JSON.stringify(extra));
        assert.deepEqual(gh.writes, []);
    }
});

test('a visitor is refused before anything is read or written', () => {
    const row = { kind: 'issue', state: 'open', repo: REPO, number: 39, labels: 'you' };
    for (const session of [null, { login: 'someone', token: 't' }]) {
        const out = check_stuck_request({ session, owner: 'stevehetzl', rows: [row], repo: REPO, ticket: 39 });
        assert.equal(out.ok, false);
    }
});

const run = (title, extra = {}) => ({
    id: 1,
    path: '.github/workflows/implement.yml',
    status: 'in_progress',
    head_branch: 'main',
    display_title: title,
    ...extra
});

test('can_take_back: an issue the agents have, no PR, nothing working on it', () => {
    const can = (labels, extra = {}) =>
        can_take_back({ repo: REPO, issue: issue_data(labels), pr: null, runs: [], ...extra });
    assert.equal(can(['agent']), true);
    assert.equal(can(['agent', 'you']), true);
    assert.equal(can(['you']), false);
    assert.equal(can([]), false);
    assert.equal(can(['agent'], { pr: { number: 40, state: 'open' } }), false);
    assert.equal(can(['agent'], { pr: { number: 40, state: 'closed' } }), true);
    assert.equal(can(['agent'], { runs: [run('Implement #39')] }), false);
    assert.equal(can(['agent'], { runs: [run('Implement #41')] }), true);
});

test('I’ll do it myself on an issue that isn’t stuck: you, then agent off', async () => {
    const mine = gh => give(gh, { action: 'mine', text: '', seen: '' });
    const gh = github({ issue: issue_data(['agent']) });
    assert.equal((await read(gh)).mine, true);
    assert.equal((await mine(gh)).ok, true);
    assert.deepEqual(steps(gh.writes), ['POST /issues/39/labels', 'DELETE /issues/39/labels/agent']);
    assert.deepEqual(gh.writes[0].body, { labels: ['you'] });

    const failing = github({ issue: issue_data(['agent']) }, { 'DELETE /issues/39/labels/agent': 403 });
    const out = await mine(failing);
    assert.equal(out.ok, false);
    assert.deepEqual(out.done, ['added you']);
    assert.deepEqual(out.left, ['remove agent']);

    const busy = github({ issue: issue_data(['agent']), runs: [run('Implement #39')] });
    assert.equal((await mine(busy)).ok, false);
    assert.deepEqual(busy.writes, []);
});

test('offers_take_back: by the stored copy', () => {
    const item = { kind: 'issue', state: 'open', repo: REPO, number: 39, labels: 'agent' };
    assert.equal(offers_take_back(item, { runs: [], prs: {} }), true);
    assert.equal(offers_take_back({ ...item, labels: null }), false);
    assert.equal(offers_take_back({ ...item, state: 'closed' }), false);
    assert.equal(offers_take_back({ ...item, kind: 'pr' }), false);
    assert.equal(offers_take_back({ ...item, pr: 40, pr_state: 'open' }), false);
    assert.equal(offers_take_back(item, { runs: [{ repo: REPO, issue: 39, pr: null }] }), false);
});

test('give_href: only an issue labelled you goes to its panel', () => {
    const item = { kind: 'issue', repo: REPO, number: 39, labels: 'you' };
    assert.equal(give_href(item), '/boards/agent-console/39#owner-panel');
    assert.equal(give_href({ ...item, labels: 'bug' }), null);
});

test('add_refusal: no agent beside you, by what GitHub says now', async () => {
    const ask = (status, data) =>
        add_refusal({
            fetch: async () => {
                if (!status) throw new Error('network');
                return { status, json: async () => data };
            },
            token: 't',
            repo: REPO,
            number: 39
        });
    assert.equal(await ask(200, { labels: [{ name: 'bug' }] }), null);
    assert.match(await ask(200, { labels: [{ name: 'you' }] }), /labelled you/);
    assert.match(await ask(200, { labels: [{ name: 'in-session' }] }), /labelled in-session/);
    assert.match(await ask(403, {}), /no write access/);
    assert.match(await ask(200, {}), /Couldn’t check/);
    assert.match(await ask(0), /Couldn’t check/);
});

test('a repo without an agent queue: giving is refused, whatever workflow files it has (#462)', async () => {
    const gh = github();
    assert.match((await read(gh, { has_queue: false })).give.reason, /agent queue is off or missing/);
    const out = await give(gh, { has_queue: false });
    assert.equal(out.ok, false);
    assert.deepEqual(gh.writes, []);
    assert.equal((await read(gh)).give.reason, null);
});

test('an issue a chat session is on: giving is refused (#468)', async () => {
    const gh = github({ issue: issue_data(['you', 'in-session']) });
    assert.match((await read(gh)).give.reason, /labelled in-session/);
    const out = await give(gh);
    assert.equal(out.ok, false);
    assert.deepEqual(gh.writes, []);
});
