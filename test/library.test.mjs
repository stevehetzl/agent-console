import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    MAX_TIMED,
    ago,
    doc_github_url,
    doc_href,
    doc_ref,
    docs_of_tree,
    filter_tree,
    find_doc,
    folder_tree,
    folders_of,
    is_doc_path,
    parse_times,
    resolve_doc_link,
    times_query
} from '../lib/library.mjs';
import { parse_markdown } from '../lib/markdown.mjs';
import { chat_doc_href, doc_tab, fresh_tabs } from '../lib/chat-tabs.mjs';

// Every document here is made up: the real repo is private, this one is public

const blob = (path, mode = '100644') => ({ path, mode, type: 'blob', sha: `sha-${path}` });

const DOCS = [
    'README.md',
    'NOTES.md',
    'projects/apple/PLAN.md',
    'projects/apple/APPLE_HANDOFF.md',
    'projects/pear/notes/first idea.md',
    'projects/pear/PLAN.md'
].map(path => ({ path, sha: `sha-${path}` }));
const PATHS = new Set(DOCS.map(d => d.path));

test('is_doc_path: a relative .md path with no empty, . or .. part', () => {
    for (const ok of ['README.md', 'a/b/c.md', 'a/b c.MD', 'a..b.md', '.hidden/x.md']) assert.equal(is_doc_path(ok), true, ok);
    for (const bad of [
        '',
        '.',
        '..',
        '../x.md',
        'a/../x.md',
        'a/./x.md',
        '/x.md',
        'a//x.md',
        'x.md/',
        'x.txt',
        'xmd',
        '.env',
        'a\\x.md',
        'a\nx.md',
        `${'a'.repeat(600)}.md`,
        null,
        undefined,
        ['a.md', 'b.md']
    ]) {
        assert.equal(is_doc_path(bad), false, String(bad));
    }
});

test('docs_of_tree: only the tree’s own .md files, no folder, symlink or submodule', () => {
    const docs = docs_of_tree([
        blob('a.md'),
        blob('run.md', '100755'),
        blob('link.md', '120000'),
        blob('script.sh'),
        { path: 'folder.md', mode: '040000', type: 'tree', sha: 's' },
        { path: 'module.md', mode: '160000', type: 'commit', sha: 's' }
    ]);
    assert.deepEqual(
        docs.map(d => d.path),
        ['a.md', 'run.md']
    );
    assert.deepEqual(docs_of_tree(undefined), []);
});

test('find_doc: exactly a path of the tree, else null', () => {
    assert.equal(find_doc(DOCS, 'projects/apple/PLAN.md')?.sha, 'sha-projects/apple/PLAN.md');
    assert.equal(find_doc(DOCS, 'projects/apple/plan.md'), null);
    assert.equal(find_doc(DOCS, 'projects/apple/../apple/PLAN.md'), null);
    assert.equal(find_doc(DOCS, 'nope.md'), null);
    assert.equal(find_doc(DOCS, undefined), null);
});

test('doc_href, doc_github_url and doc_ref', () => {
    assert.equal(doc_href('projects/pear/notes/first idea.md'), '/library?doc=projects/pear/notes/first%20idea.md');
    assert.equal(doc_href('a & b#1.md'), '/library?doc=a%20%26%20b%231.md');
    assert.equal(new URL(doc_href('x/a+b.md'), 'https://c.test').searchParams.get('doc'), 'x/a+b.md');
    assert.equal(
        doc_github_url('projects/a#1.md'),
        'https://github.com/stevehetzl/workspace/blob/HEAD/projects/a%231.md'
    );
    assert.equal(doc_ref('projects/apple/PLAN.md'), 'workspace/projects/apple/PLAN.md');
});

test('resolve_doc_link: relative links between documents, from the document’s folder', () => {
    const from = 'projects/apple/PLAN.md';
    const to = href => resolve_doc_link(from, href, PATHS);
    assert.equal(to('APPLE_HANDOFF.md'), 'projects/apple/APPLE_HANDOFF.md');
    assert.equal(to('./APPLE_HANDOFF.md#next'), 'projects/apple/APPLE_HANDOFF.md');
    assert.equal(to('../pear/PLAN.md?plain=1'), 'projects/pear/PLAN.md');
    assert.equal(to('../pear/notes/first%20idea.md'), 'projects/pear/notes/first idea.md');
    assert.equal(to('../../README.md'), 'README.md');
    assert.equal(to('/NOTES.md'), 'NOTES.md');
});

test('resolve_doc_link: anything else is no document', () => {
    const from = 'projects/apple/PLAN.md';
    for (const href of [
        '',
        '#top',
        'missing.md',
        '../pear',
        'image.png',
        '../../../README.md',
        'https://example.com/README.md',
        'javascript:alert(1)',
        'mailto:a@example.com',
        '//example.com/README.md',
        '%E0%A4%A.md'
    ]) {
        assert.equal(resolve_doc_link(from, href, PATHS), null, href);
    }
});

test('parse_markdown with a resolver: relative links become local ones, others are as before', () => {
    const resolve = href => (href === 'b.md' ? '/library?doc=b.md' : null);
    const text = [
        '# [Head](b.md)',
        '',
        '- [item](b.md)',
        '',
        '> [quote](b.md)',
        '',
        '| [th](b.md) |',
        '| --- |',
        '| **[td](b.md)** |',
        '',
        '*[em](b.md)* [web](https://example.com) [gone](c.md) [bad](javascript:alert(1))'
    ].join('\n');
    const links = [];
    const walk = node => {
        if (Array.isArray(node)) return node.forEach(walk);
        if (!node || typeof node !== 'object') return;
        if (node.type === 'link') links.push([node.href, Boolean(node.local)]);
        Object.values(node).forEach(walk);
    };
    walk(parse_markdown(text, resolve));
    assert.deepEqual(links, [
        ...Array(6).fill(['/library?doc=b.md', true]),
        ['https://example.com', false]
    ]);
    // Without a resolver a relative link is only its text
    links.length = 0;
    walk(parse_markdown(text));
    assert.deepEqual(links, [['https://example.com', false]]);
});

test('parse_markdown with a resolver: a wrapped document’s lines are joined, hard breaks kept', () => {
    const resolve = href => (href === 'b.md' ? '/library?doc=b.md' : null);
    const text = value => ({ type: 'text', text: value });
    const paragraph = (...children) => ({ type: 'paragraph', children });
    const br = { type: 'br' };
    const doc = value => parse_markdown(value, resolve);

    assert.deepEqual(doc('A sentence wrapped\n   over **two\nlines**.'), [
        paragraph(text('A sentence wrapped over '), { type: 'strong', children: [text('two lines')] }, text('.'))
    ]);
    assert.deepEqual(doc('See [the other\nplan](b.md)')[0].children[1], {
        type: 'link',
        href: '/library?doc=b.md',
        children: [text('the other plan')],
        local: true
    });
    // List items, indented or lazily continued, and quotes
    assert.deepEqual(doc('- one\n  more\n- two\nmore')[0].items, [
        [paragraph(text('one more'))],
        [paragraph(text('two more'))]
    ]);
    assert.deepEqual(doc('> quoted\n> more'), [{ type: 'quote', children: [paragraph(text('quoted more'))] }]);
    // Two trailing spaces or a backslash break the line; an escaped backslash doesn't
    assert.deepEqual(doc('one  \ntwo\\\nthree'), [paragraph(text('one'), br, text('two'), br, text('three'))]);
    assert.deepEqual(doc('- item\nlazy  \nnext')[0].items, [[paragraph(text('item lazy'), br, text('next'))]]);
    assert.deepEqual(doc('one\\\\\ntwo'), [paragraph(text('one\\ two'))]);
    // A chat message keeps every line break
    assert.deepEqual(parse_markdown('first\nsecond'), [paragraph(text('first'), br, text('second'))]);
});

test('times_query: one request, the paths as variables', () => {
    const paths = ['a.md', 'b/"quoted".md'];
    const { query, variables } = times_query(paths);
    assert.deepEqual(variables, { owner: 'stevehetzl', name: 'workspace', p0: 'a.md', p1: 'b/"quoted".md' });
    assert.match(query, /\$p0: String!, \$p1: String!\)/);
    assert.match(query, /f1: history\(first: 1, path: \$p1\)/);
    assert.ok(!query.includes('a.md') && !query.includes('quoted'));
    const many = Array.from({ length: MAX_TIMED + 5 }, (_, i) => `${i}.md`);
    assert.equal(Object.keys(times_query(many).variables).length, MAX_TIMED + 2);
});

test('parse_times: the times GitHub answered for', () => {
    const answer = target => ({ repository: { defaultBranchRef: { target } } });
    const data = answer({ f0: { nodes: [{ committedDate: '2026-01-02T03:04:05Z' }] }, f1: { nodes: [] } });
    assert.deepEqual(parse_times(data, ['a.md', 'b.md', 'c.md']), { 'a.md': '2026-01-02T03:04:05Z' });
    assert.deepEqual(parse_times(undefined, ['a.md']), {});
    assert.deepEqual(parse_times({ repository: null }, ['a.md']), {});
});

test('ago: short words for how long ago', () => {
    const now = Date.parse('2026-06-30T12:00:00Z');
    const before = ms => new Date(now - ms).toISOString();
    const minute = 60_000;
    const day = 24 * 60 * minute;
    assert.equal(ago(before(10_000), now), 'just now');
    assert.equal(ago(before(-minute), now), 'just now');
    assert.equal(ago(before(5 * minute), now), '5 min ago');
    assert.equal(ago(before(3 * 60 * minute), now), '3 h ago');
    assert.equal(ago(before(4 * day), now), '4 d ago');
    assert.equal(ago(before(100 * day), now), '3 mo ago');
    assert.equal(ago(before(800 * day), now), '2 y ago');
    assert.equal(ago(null, now), null);
    assert.equal(ago('soon', now), null);
});

test('folder_tree: folders and files by name, each folder counting all its documents', () => {
    const now = Date.parse('2026-06-30T12:00:00Z');
    const tree = folder_tree(DOCS, { 'README.md': '2026-06-28T12:00:00Z' }, now);
    assert.equal(tree.count, 6);
    assert.deepEqual(
        tree.files.map(f => f.name),
        ['NOTES.md', 'README.md']
    );
    assert.deepEqual(
        tree.folders.map(f => [f.name, f.count]),
        [['projects', 4]]
    );
    const [apple, pear] = tree.folders[0].folders;
    assert.deepEqual([apple.path, apple.count, pear.path, pear.count], ['projects/apple', 2, 'projects/pear', 2]);
    assert.deepEqual(tree.files[1], { name: 'README.md', path: 'README.md', at: '2026-06-28T12:00:00Z', ago: '2 d ago' });
    // No time read for it: none shown
    assert.deepEqual([tree.files[0].at, tree.files[0].ago], [null, null]);
});

test('filter_tree: by name, a matching folder keeping all of its documents', () => {
    const tree = folder_tree(DOCS);
    assert.equal(filter_tree(tree, '  '), tree);

    const plans = filter_tree(tree, 'plan');
    assert.equal(plans.count, 2);
    assert.deepEqual(plans.files, []);
    assert.deepEqual(
        plans.folders[0].folders.map(f => [f.name, f.files.map(x => x.name)]),
        [
            ['apple', ['PLAN.md']],
            ['pear', ['PLAN.md']]
        ]
    );

    const pear = filter_tree(tree, 'PEAR');
    assert.equal(pear.count, 2);
    assert.deepEqual(
        pear.folders[0].folders.map(f => [f.name, f.count]),
        [['pear', 2]]
    );

    const none = filter_tree(tree, 'zebra');
    assert.deepEqual([none.count, none.folders, none.files], [0, [], []]);
});

test('folders_of: a document’s folders, outermost first', () => {
    assert.deepEqual(folders_of('projects/pear/notes/first idea.md'), ['projects', 'projects/pear', 'projects/pear/notes']);
    assert.deepEqual(folders_of('README.md'), []);
    assert.deepEqual(folders_of(null), []);
});

test('Chat about this: a new tab with workspace/<path> in the box', () => {
    let n = 0;
    const make_key = () => `k${n++}`;
    const path = 'projects/pear/notes/first idea.md';
    const href = chat_doc_href(path);
    const param = new URL(href, 'https://c.test').searchParams.get('doc');
    assert.equal(param, path);

    const state = fresh_tabs(make_key);
    const next = doc_tab(state, param, make_key);
    assert.equal(next.tabs.length, 1);
    assert.equal(next.tabs[0].draft, `workspace/${path}`);
    assert.equal(next.tabs[0].id, null);

    // A tab with a conversation is left alone; a busy new chat isn't taken either
    const open = { tabs: [{ key: 'a', id: 'abc' }], active: 'a' };
    const added = doc_tab(open, 'README.md', make_key);
    assert.equal(added.tabs.length, 2);
    assert.equal(added.tabs[0].draft, undefined);
    assert.equal(added.tabs.find(t => t.key === added.active)?.draft, 'workspace/README.md');
    assert.equal(doc_tab(state, 'README.md', make_key, [state.active]).tabs.length, 2);

    // Not a document's path: nothing changes
    for (const bad of [null, '', '../x.md', 'x.txt', 'a\nb.md']) assert.equal(doc_tab(state, bad, make_key), state);
});
