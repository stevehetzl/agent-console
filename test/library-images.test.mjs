// The Library's pictures and the links inside its documents (#274). Every repo's files here are
// made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    CHAT_REPO,
    IMAGE_CSP,
    LIBRARY_REPO,
    doc_link,
    image_href,
    image_response,
    image_type,
    images_of_tree
} from '../lib/library.mjs';

const blob = (path, mode = '100644', type = 'blob') => ({ path, mode, type, sha: `sha-${path}` });

test('image_type: PNG, JPEG, GIF, WebP and SVG, by a repo’s own relative path', () => {
    assert.equal(image_type('a/b.png'), 'image/png');
    assert.equal(image_type('a b.JPG'), 'image/jpeg');
    assert.equal(image_type('x.jpeg'), 'image/jpeg');
    assert.equal(image_type('x.gif'), 'image/gif');
    assert.equal(image_type('x.webp'), 'image/webp');
    assert.equal(image_type('x.svg'), 'image/svg+xml');
    for (const bad of ['x.md', 'x.html', 'png', 'x.png/y', '../x.png', '/x.png', 'a//x.png', 'a\\x.png', 'a\nx.png']) {
        assert.equal(image_type(bad), null, bad);
    }
    assert.equal(image_type(null), null);
    assert.equal(image_type(['a.png']), null);
});

test('images_of_tree: only the tree’s own pictures, no symlink, folder or submodule', () => {
    const entries = [
        blob('a.png'),
        blob('run.svg', '100755'),
        blob('link.png', '120000'),
        blob('dir.png', '040000', 'tree'),
        blob('sub.png', '160000', 'commit'),
        blob('a.md')
    ];
    assert.deepEqual(
        images_of_tree(entries).map(i => i.path),
        ['a.png', 'run.svg']
    );
});

test('image_href: the repo and path, however they’re written', () => {
    const params = new URL(image_href('pics/a b&c.png', 'apple'), 'https://c.test').searchParams;
    assert.deepEqual([params.get('repo'), params.get('path')], ['apple', 'pics/a b&c.png']);
    assert.match(image_href('a.png'), /^\/library\/image\?repo=workspace&path=a\.png$/);
});

test('doc_link: #section here, another document with its #section, nothing else', () => {
    const paths = new Set(['notes/a.md', 'notes/b.md', 'AGENTS.md']);
    assert.equal(doc_link('notes/a.md', '#done-when', paths), '#done-when');
    assert.equal(doc_link('notes/a.md', 'b.md', paths), '/library?doc=notes/b.md');
    assert.equal(doc_link('notes/a.md', 'b.md#done-when', paths), '/library?doc=notes/b.md#done-when');
    assert.equal(doc_link('notes/a.md', 'b.md#', paths), '/library?doc=notes/b.md');
    assert.equal(
        doc_link('notes/a.md', '/AGENTS.md#look', paths, 'apple'),
        '/library?tab=instructions&repo=apple&doc=AGENTS.md#look'
    );
    for (const none of ['#', '', 'gone.md#x', 'https://example.com/#x']) {
        assert.equal(doc_link('notes/a.md', none, paths), null, none);
    }
});

/** What the route is given, noting every read. */
function deps({ signed_in = true, can_read = true, projects = [], tree = ['pics/a.png', 'pics/a.svg'], fail } = {}) {
    const reads = [];
    return {
        reads,
        signed_in: async () => signed_in,
        can_read: () => can_read,
        projects: async () => {
            reads.push('projects');
            if (projects === null) throw new Error('down');
            return projects;
        },
        tree: async repo => {
            reads.push(`tree ${repo}`);
            if (fail === 'tree') throw new Error('refused');
            return { images: images_of_tree(tree.map(path => blob(path))) };
        },
        bytes: async (repo, sha) => {
            reads.push(`bytes ${repo} ${sha}`);
            if (fail === 'bytes') throw new Error('refused');
            return 'BYTES';
        }
    };
}

const ask = async (path, repo = null, given = {}) => {
    const d = deps(given);
    const res = await image_response({ repo, path }, d);
    return { res, reads: d.reads };
};

/** Every answer: never stored, never sniffed. */
function assert_private(res) {
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
}

test('image route: signed out, 401 without reading anything', async () => {
    for (const [path, repo] of [['pics/a.png'], ['pics/a.png', 'apple'], ['../x'], [null]]) {
        const { res, reads } = await ask(path, repo, { signed_in: false });
        assert.equal(res.status, 401);
        assert.deepEqual(reads, []);
        assert_private(res);
    }
});

test('image route: a picture of the tree, with its type and a policy that runs nothing', async () => {
    const png = await ask('pics/a.png');
    assert.equal(png.res.status, 200);
    assert.equal(png.res.headers.get('content-type'), 'image/png');
    assert.equal(await png.res.text(), 'BYTES');
    assert.deepEqual(png.reads, [`tree ${LIBRARY_REPO}`, `bytes ${LIBRARY_REPO} sha-pics/a.png`]);
    const svg = await ask('pics/a.svg', 'workspace');
    assert.equal(svg.res.headers.get('content-type'), 'image/svg+xml');
    for (const { res } of [png, svg]) {
        assert_private(res);
        assert.equal(res.headers.get('content-security-policy'), IMAGE_CSP);
    }
    assert.equal(IMAGE_CSP, "default-src 'none'; style-src 'unsafe-inline'; sandbox");
});

test('image route: another type or a path outside the tree is refused', async () => {
    for (const path of ['AGENTS.md', 'x.html', '../pics/a.png', '/pics/a.png', '', null]) {
        const { res, reads } = await ask(path);
        assert.equal(res.status, 404, String(path));
        assert.deepEqual(reads, [], String(path));
        assert_private(res);
    }
    const gone = await ask('pics/gone.png');
    assert.equal(gone.res.status, 404);
    assert.deepEqual(gone.reads, [`tree ${LIBRARY_REPO}`]);
});

test('image route: only the Library’s repos', async () => {
    const projects = [{ project: 'apple', repo: 'made-up/apple' }];
    const apple = await ask('pics/a.png', 'apple', { projects });
    assert.equal(apple.res.status, 200);
    assert.ok(apple.reads.includes('tree made-up/apple'));
    const chat = await ask('pics/a.png', 'agent-console', { projects });
    assert.ok(chat.reads.includes(`tree ${CHAT_REPO}`));

    for (const repo of ['other', 'made-up/other', '..']) {
        const { res, reads } = await ask('pics/a.png', repo, { projects });
        assert.equal(res.status, 404, repo);
        assert.deepEqual(reads, ['projects']);
    }
    // Without the projects, a project's repo can't be told apart from no repo
    assert.equal((await ask('pics/a.png', 'apple', { projects: null })).res.status, 503);
});

test('image route: without a token or when GitHub refuses, no picture', async () => {
    const none = await ask('pics/a.png', null, { can_read: false });
    assert.equal(none.res.status, 404);
    assert.deepEqual(none.reads, []);
    for (const fail of ['tree', 'bytes']) {
        const { res } = await ask('pics/a.png', null, { fail });
        assert.equal(res.status, 502);
        assert_private(res);
    }
});
