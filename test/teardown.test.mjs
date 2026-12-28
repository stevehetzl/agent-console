import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DISCOVER_MS } from '../bridge/lib.mjs';
import {
    BRIDGE_CLONE_MINUTES,
    checkout_folder,
    has_vercel,
    is_protected,
    match_row,
    name_matches,
    parse_links,
    pick_board,
    PROTECTED_REPOS,
    read_repo_state,
    read_teardown,
    remove_project,
    repo_answer,
    teardown_href
} from '../lib/teardown.mjs';

const me = { login: 'stevehetzl', token: 'own' };
const REPO = 'stevehetzl/my-app';
const REPO_KEY = `GET /repos/${REPO}`;
const rows = () => [
    { _id: '1', project: 'invokedb', repo: 'stevehetzl/invoke-db' },
    { _id: '2', project: 'my-app', repo: REPO },
    { _id: '3', project: 'replay', repo: 'stevehetzl/pipeline-sandbox' }
];

/**
 * A made-up GitHub: `routes` answers `METHOD path` with `[status, data]`, a function of the
 * token giving that, or 0 to fail; anything else is a 404. Records every call.
 */
function github(routes = {}) {
    const calls = [];
    const fetch = async (url, init) => {
        const key = `${init.method} ${new URL(url).pathname}`;
        const token = init.headers.authorization.replace('Bearer ', '');
        calls.push({ key, token });
        let answer = routes[key] ?? [404, { message: 'Not Found' }];
        if (typeof answer === 'function') answer = answer(token);
        if (answer === 0) throw new Error('network');
        const [status, data] = answer;
        return { status, json: async () => data };
    };
    return { fetch, calls };
}

/** `remove_project` over `table`, recording the ids deleted. */
function remove(gh, extra = {}, table = rows()) {
    const deleted = [];
    const result = remove_project({
        fetch: gh.fetch,
        session: me,
        owner: 'stevehetzl',
        read_token: 'read',
        slug: 'my-app',
        repo: REPO,
        typed: 'my-app',
        read_rows: async () => table,
        delete_row: async id => {
            deleted.push(id);
        },
        ...extra
    });
    return result.then(r => ({ ...r, deleted }));
}

test('the protected repos, whoever owns them and however they’re written', () => {
    assert.deepEqual(PROTECTED_REPOS, [
        'invoke-db',
        'agent-console',
        'agent-pipeline',
        'dash',
        'docket',
        'pipeline-sandbox'
    ]);
    for (const name of PROTECTED_REPOS) assert.ok(is_protected(`stevehetzl/${name}`), name);
    assert.ok(is_protected(' SomeoneElse/Invoke-DB '));
    for (const bad of ['', null, undefined, 'dash', 'a/b/c', 'stevehetzl/..']) assert.ok(is_protected(bad), String(bad));
    assert.equal(is_protected(REPO), false);
    // the repo decides, not the slug
    assert.equal(is_protected('stevehetzl/invokedb-demo'), false);
});

test('the local checkout’s folder is named after the repo, as written', () => {
    assert.equal(checkout_folder(REPO), '~/dev/my-app');
    assert.equal(checkout_folder('someone/My.App_2'), '~/dev/My.App_2');
});

test('the wait said for the bridge’s clone is the bridge’s lookup interval', () => {
    assert.equal(BRIDGE_CLONE_MINUTES * 60_000, DISCOVER_MS);
});

test('the name check takes only the project’s name', () => {
    assert.ok(name_matches('my-app', 'my-app'));
    assert.ok(name_matches(' my-app ', 'my-app'));
    for (const typed of ['', 'My-App', 'my-ap', 'my-app2', REPO, null, undefined]) {
        assert.equal(name_matches(typed, 'my-app'), false, String(typed));
    }
});

test('the repo check’s three answers', async () => {
    assert.equal(repo_answer([404, 404]), 'gone');
    assert.equal(repo_answer([404, 200]), 'exists');
    assert.equal(repo_answer([200, 0]), 'exists');
    for (const s of [[0], [401, 404], [404, 403], [500, 500], [429], []]) assert.equal(repo_answer(s), 'unknown', String(s));

    const read = async (routes, read_token = 'read') => {
        const gh = github(routes);
        return read_repo_state({ fetch: gh.fetch, token: 'own', read_token, repo: REPO });
    };
    assert.deepEqual(await read({}), { state: 'gone', error: null });
    // a private repo: the sign-in gets a 404, the read token sees it
    const hidden = token => (token === 'read' ? [200, {}] : [404, {}]);
    assert.deepEqual(await read({ [REPO_KEY]: hidden }), { state: 'exists', error: null });
    assert.equal((await read({ [REPO_KEY]: 0 })).state, 'unknown');
    assert.match((await read({ [REPO_KEY]: [403, { message: 'rate limit' }] })).error, /403: rate limit/);
    const blind = await read({}, '');
    assert.equal(blind.state, 'unknown');
    assert.match(blind.error, /GITHUB_READ_TOKEN/);
});

test('the row match is slug and repo', () => {
    assert.equal(match_row(rows(), 'my-app', REPO)._id, '2');
    assert.equal(match_row(rows(), 'my-app', 'SteveHetzl/My-App')._id, '2');
    assert.equal(match_row(rows(), 'my-app', 'stevehetzl/other'), null);
    assert.equal(match_row(rows(), 'other', REPO), null);
});

test('removes exactly one row once the repo is gone and the name is typed', async () => {
    const table = [...rows(), { _id: '4', project: 'my-app', repo: REPO }];
    const done = await remove(github(), {}, table);
    assert.equal(done.ok, true);
    assert.deepEqual(done.deleted, ['2']);
});

test('a row already gone is a success', async () => {
    const done = await remove(github(), {}, []);
    assert.deepEqual(done, { ok: true, deleted: [] });
});

test('refused while the repo exists or GitHub can’t be read', async () => {
    for (const [routes, extra, error] of [
        [{ [REPO_KEY]: [200, {}] }, {}, /still exists/],
        [{ [REPO_KEY]: 0 }, {}, /didn’t answer/],
        [{ [REPO_KEY]: [500, {}] }, {}, /HTTP 500/],
        [{ [REPO_KEY]: [401, {}] }, {}, /Couldn’t check/],
        [{}, { read_token: '' }, /GITHUB_READ_TOKEN/]
    ]) {
        const done = await remove(github(routes), extra);
        assert.equal(done.ok, false);
        assert.match(done.error, error);
        assert.deepEqual(done.deleted, []);
    }
});

test('a protected project is refused on a direct call, before GitHub is read', async () => {
    for (const extra of [
        { slug: 'invokedb', repo: 'stevehetzl/invoke-db', typed: 'invokedb' },
        { slug: 'replay', repo: 'stevehetzl/pipeline-sandbox', typed: 'replay' },
        // a made-up repo for a protected project's slug
        { slug: 'invokedb', repo: 'stevehetzl/nothing', typed: 'invokedb' }
    ]) {
        const gh = github();
        const done = await remove(gh, extra);
        assert.equal(done.ok, false);
        assert.match(done.error, /protected/);
        assert.deepEqual(done.deleted, []);
        assert.equal(gh.calls.length, 0);
    }
});

test('signed out or not the owner: refused before anything is read', async () => {
    for (const session of [null, { login: 'someone', token: 't' }]) {
        let read = false;
        const gh = github();
        const done = await remove(gh, {
            session,
            read_rows: async () => {
                read = true;
                return rows();
            }
        });
        assert.equal(done.ok, false);
        assert.match(done.error, /Sign in/);
        assert.equal(read, false);
        assert.equal(gh.calls.length, 0);
    }
});

test('refused without the typed name, a readable table, a writing key or a matching repo', async () => {
    const wrong = await remove(github(), { typed: 'my' });
    assert.match(wrong.error, /Type my-app/);
    const down = await remove(github(), {
        read_rows: async () => {
            throw new Error('down');
        }
    });
    assert.match(down.error, /Couldn’t read the projects/);
    const keyless = await remove(github(), { delete_row: null });
    assert.match(keyless.error, /INVOKEDB_PROJECTS_KEY/);
    const other = await remove(github(), { repo: 'stevehetzl/other' });
    assert.match(other.error, /another repo/);
    for (const r of [wrong, down, keyless, other]) assert.deepEqual(r.deleted, []);
});

test('a failed delete is a success only if the row went anyway', async () => {
    const fail = async () => {
        throw new Error('lost');
    };
    assert.equal((await remove(github(), { delete_row: fail })).ok, false);
    let reads = 0;
    const gone = await remove(github(), { delete_row: fail, read_rows: async () => (reads++ ? [] : rows()) });
    assert.equal(gone.ok, true);
});

test('the URL keeps the links over a reload', () => {
    const links = { repo: REPO, board: 7, site: 'https://my-app.vercel.app', vercel: true };
    const href = teardown_href('my-app', links);
    assert.ok(href.startsWith('/admin/projects/my-app/teardown?'));
    assert.deepEqual(parse_links(Object.fromEntries(new URL(href, 'https://x').searchParams)), links);
    const none = { repo: null, board: null, site: null, vercel: null };
    assert.equal(teardown_href('my-app', none), '/admin/projects/my-app/teardown');
    assert.deepEqual(parse_links({ repo: '../x', board: '1/settings', site: 'javascript:alert(1)', vercel: 'yes' }), none);
    assert.deepEqual(parse_links({ board: ['1', '2'] }), none);
});

test('the board: titled like the repo, else the only one linked', () => {
    const board = (number, title, closed = false) => ({ number, title, closed });
    const data = (linked, owned = []) => ({
        repository: { projectsV2: { nodes: linked } },
        user: { projectsV2: { nodes: owned } }
    });
    assert.equal(pick_board(data([board(1, 'shared'), board(2, 'My-App')]), 'my-app').number, 2);
    assert.equal(pick_board(data([board(1, 'shared')], [board(3, 'my-app')]), 'my-app').number, 3);
    assert.equal(pick_board(data([board(1, 'roadmap')]), 'my-app').number, 1);
    assert.equal(pick_board(data([board(1, 'a'), board(2, 'b')]), 'my-app'), null);
    assert.equal(pick_board(data([board(1, 'my-app', true)], [board(2, 'my-app-2')]), 'my-app'), null);
    // the repo is gone: the owner's board of that name is left
    assert.equal(pick_board({ repository: null, user: { projectsV2: { nodes: [board(4, 'my-app')] } } }, 'my-app').number, 4);
});

test('Vercel: its deployments or a vercel.app site', () => {
    assert.ok(has_vercel({ deployments: { nodes: [{ creator: { login: 'vercel' } }] } }));
    assert.ok(has_vercel({ homepageUrl: 'my-app.vercel.app' }));
    assert.equal(has_vercel({ homepageUrl: 'https://example.com', deployments: { nodes: [{ creator: null }] } }), false);
});

const count = totalCount => ({ totalCount });
const found = {
    data: {
        repository: {
            homepageUrl: 'https://my-app.vercel.app',
            defaultBranchRef: { name: 'main', target: { history: count(12) } },
            openIssues: count(1),
            closedIssues: count(2),
            openPrs: count(3),
            closedPrs: count(4),
            deployments: { nodes: [] },
            projectsV2: { nodes: [{ number: 7, title: 'my-app', closed: false }] }
        },
        user: { projectsV2: { nodes: [] } }
    }
};

test('reads what would be lost, and keeps the links once the repo is gone', async () => {
    const empty = parse_links({});
    const there = github({ [REPO_KEY]: [200, {}], 'POST /graphql': [200, found] });
    const view = await read_teardown({ fetch: there.fetch, token: 'own', read_token: 'read', repo: REPO, url: empty });
    assert.equal(view.state, 'exists');
    assert.deepEqual(view.losses, {
        branch: 'main',
        commits: 12,
        open_issues: 1,
        closed_issues: 2,
        open_prs: 3,
        closed_prs: 4
    });
    assert.deepEqual(view.board, { number: 7, title: 'my-app' });
    assert.deepEqual(view.links, { repo: REPO, board: 7, site: 'https://my-app.vercel.app', vercel: true });

    const gone = github({
        'POST /graphql': [200, { data: { repository: null, user: { projectsV2: { nodes: [] } } }, errors: [{}] }]
    });
    const after = await read_teardown({
        fetch: gone.fetch,
        token: 'own',
        read_token: 'read',
        repo: REPO,
        url: view.links
    });
    assert.equal(after.state, 'gone');
    assert.equal(after.losses, null);
    assert.equal(after.losses_error, null);
    assert.deepEqual(after.board, { number: 7, title: null });
    assert.deepEqual(after.links, view.links);

    // another repo's links in the URL are dropped
    const other = await read_teardown({
        fetch: gone.fetch,
        token: 'own',
        read_token: 'read',
        repo: REPO,
        url: { ...view.links, repo: 'stevehetzl/other' }
    });
    assert.deepEqual(other.links, { repo: REPO, board: null, site: null, vercel: null });
});
