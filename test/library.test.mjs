import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    CHAT_PATH,
    CHAT_REPO,
    LIBRARY_REPO,
    MAX_TIMED,
    PIPELINE_REPO,
    ago,
    allowed_docs,
    context_side,
    doc_github_url,
    doc_href,
    doc_ref,
    doc_size,
    docs_of_tree,
    filter_tree,
    find_doc,
    folder_tree,
    folders_of,
    github_failure,
    instructions_side,
    is_doc_path,
    is_instruction_path,
    library_sources,
    library_view,
    only_imports_agents,
    parse_times,
    path_of_href,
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
    assert.deepEqual(tree.files[1], {
        name: 'README.md',
        path: 'README.md',
        href: '/library?doc=README.md',
        at: '2026-06-28T12:00:00Z',
        ago: '2 d ago'
    });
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

    // An empty tab a ticket's chat left is reused without its repo
    const ticket = { tabs: [{ key: 't', id: null, draft: 'o/r#1', working: ['o/r'] }], active: 't' };
    assert.equal(doc_tab(ticket, 'README.md', make_key).tabs[0].working, undefined);

    // Not a document's path: nothing changes
    for (const bad of [null, '', '../x.md', 'x.txt', 'a\nb.md']) assert.equal(doc_tab(state, bad, make_key), state);
});

test('is_instruction_path: the root AGENTS.md and CLAUDE.md, and the skills’ Markdown', () => {
    for (const ok of ['AGENTS.md', 'CLAUDE.md', '.agents/skills/a.md', '.agents/skills/pick/SKILL.md']) {
        assert.equal(is_instruction_path(ok), true, ok);
    }
    for (const bad of ['README.md', 'projects/apple/AGENTS.md', '.agents/notes.md', '.agents/skills/a.sh', CHAT_PATH]) {
        assert.equal(is_instruction_path(bad), false, bad);
    }
});

test('only_imports_agents: a CLAUDE.md with nothing of its own', () => {
    for (const yes of ['@AGENTS.md', '@./AGENTS.md\n', '# Claude\n\n<!-- a\nnote -->\n@AGENTS.md\r\n']) {
        assert.equal(only_imports_agents(yes), true, yes);
    }
    for (const no of ['', '# Claude', '@AGENTS.md\nAlso be brief.', '@OTHER.md', 'See @AGENTS.md']) {
        assert.equal(only_imports_agents(no), false, no);
    }
});

test('library_sources: the workspace, each project but the sandbox, agent-pipeline and Chat’s repo', () => {
    const sources = library_sources([
        { project: 'apple', repo: 'made-up/apple' },
        { project: 'console', repo: CHAT_REPO },
        { project: 'replay', repo: 'made-up/bench' },
        { project: 'bench', repo: 'stevehetzl/pipeline-sandbox' },
        { project: 'other', repo: 'elsewhere/apple' }
    ]);
    assert.deepEqual(
        sources.map(s => [s.key, s.repo, s.instructions, s.chat]),
        [
            ['workspace', LIBRARY_REPO, true, false],
            ['apple', 'made-up/apple', true, false],
            ['agent-console', CHAT_REPO, true, true],
            ['elsewhere/apple', 'elsewhere/apple', true, false],
            ['agent-pipeline', PIPELINE_REPO, true, false]
        ]
    );
    // Without this repo as a project, only what Chat is told comes from it
    assert.deepEqual(
        library_sources([]).map(s => [s.key, s.instructions, s.chat]),
        [
            ['workspace', true, false],
            ['agent-pipeline', true, false],
            ['agent-console', false, true]
        ]
    );
});

const docs_of = paths => paths.map(path => ({ path, sha: `sha-${path}` }));

test('allowed_docs: all of the workspace, of another repo only its instructions and Chat’s', () => {
    const tree = docs_of(['README.md', 'AGENTS.md', '.agents/skills/x/SKILL.md', CHAT_PATH]);
    const paths = source => allowed_docs(source, tree).map(d => d.path);
    const [workspace, pipeline, chat] = library_sources([]);
    assert.equal(paths(workspace).length, 4);
    assert.deepEqual(paths(pipeline), ['AGENTS.md', '.agents/skills/x/SKILL.md']);
    assert.deepEqual(paths(chat), [CHAT_PATH]);
});

test('an address holds the tab and the document, so a reload shows the same', () => {
    const view = href => library_view(Object.fromEntries(new URL(href, 'https://c.test').searchParams));
    const cases = [
        ['projects/apple/PLAN.md', 'workspace', 'context'],
        ['AGENTS.md', 'workspace', 'instructions'],
        ['.agents/skills/pick a/SKILL.md', 'workspace', 'instructions'],
        ['AGENTS.md', 'apple', 'instructions'],
        [CHAT_PATH, 'agent-console', 'instructions'],
        ['AGENTS.md', 'elsewhere/apple', 'instructions']
    ];
    for (const [doc, repo, tab] of cases) {
        assert.deepEqual(view(doc_href(doc, repo)), { tab, repo, doc }, `${repo} ${doc}`);
    }
});

test('library_view: old ?doc= links land on their document’s tab', () => {
    assert.deepEqual(library_view({ doc: 'AGENTS.md' }), { tab: 'instructions', repo: 'workspace', doc: 'AGENTS.md' });
    assert.equal(library_view({ doc: 'NOTES.md' }).tab, 'context');
    // The document decides, not the tab written beside it
    assert.equal(library_view({ tab: 'instructions', doc: 'NOTES.md' }).tab, 'context');
    assert.equal(library_view({}).tab, 'context');
    assert.equal(library_view({ tab: 'instructions' }).tab, 'instructions');
    assert.equal(library_view({ tab: ['instructions', 'x'], doc: ['a.md'] }).tab, 'context');
});

test('another repo’s document: its own GitHub address, Chat name and Chat box', () => {
    assert.equal(
        doc_github_url('.agents/skills/a.md', 'made-up/apple'),
        'https://github.com/made-up/apple/blob/HEAD/.agents/skills/a.md'
    );
    assert.equal(doc_ref('AGENTS.md', 'made-up/apple'), 'apple/AGENTS.md');
    const params = new URL(chat_doc_href(CHAT_PATH, CHAT_REPO), 'https://c.test').searchParams;
    assert.deepEqual([params.get('repo'), params.get('doc')], ['agent-console', CHAT_PATH]);
    assert.equal(chat_doc_href('AGENTS.md'), '/chat?doc=AGENTS.md');

    let n = 0;
    const make_key = () => `k${n++}`;
    const state = fresh_tabs(make_key);
    const next = doc_tab(state, CHAT_PATH, make_key, null, 'agent-console');
    assert.equal(next.tabs[0].draft, `agent-console/${CHAT_PATH}`);
    for (const bad of ['..', 'a/b', 'a b', '.']) assert.equal(doc_tab(state, 'a.md', make_key, null, bad), state, bad);
});

test('times_query: of the repo asked about', () => {
    const { variables } = times_query(['AGENTS.md'], 'made-up/apple');
    assert.deepEqual([variables.owner, variables.name], ['made-up', 'apple']);
});

test('github_failure: a 401, 403, 404 and another failure each say their own thing', () => {
    const said = [401, 403, 404, 500, null].map(status => github_failure(status));
    assert.equal(new Set(said).size, 5);
    assert.match(said[0], /401.*wrong or expired/);
    assert.match(said[1], /403.*rate limit.*allowed/);
    assert.match(said[2], /404.*GITHUB_READ_TOKEN can’t see the workspace repo.*classic “repo” scope/);
    assert.match(said[2], /404 for a private repo/);
    assert.equal(said[3], 'GitHub answered HTTP 500. Try again.');
    assert.match(said[4], /Try again/);
    assert.match(github_failure(404, 'made-up/apple'), /can’t see made-up\/apple\./);
});

/** GitHub as the two tabs read it: each repo's files, or the status it refuses with. */
function readers(repos, texts = {}) {
    return {
        tree: async repo => {
            const files = repos[repo] ?? [];
            if (typeof files === 'number') throw Object.assign(new Error('refused'), { status: files });
            return { docs: docs_of(files), truncated: false };
        },
        text: async (repo, sha) => texts[`${repo} ${sha}`] ?? '@AGENTS.md\n',
        times: async (repo, paths) => Object.fromEntries(paths.map(p => [p, '2026-06-28T12:00:00Z']))
    };
}

/** Every file of a tree as `path`, folders' first. */
const tree_paths = node => [...node.folders.flatMap(tree_paths), ...node.files.map(f => f.path)];

const WORKSPACE_FILES = ['AGENTS.md', 'CLAUDE.md', 'NOTES.md', '.agents/skills/tidy.md', 'projects/pear/PLAN.md'];

test('context_side: the workspace’s documents but its instructions', async () => {
    const side = await context_side(readers({ [LIBRARY_REPO]: WORKSPACE_FILES }));
    assert.deepEqual(tree_paths(side.root), ['projects/pear/PLAN.md', 'NOTES.md']);
    assert.equal(side.root.count, 2);
    assert.ok(side.root.files[0].at);
    assert.deepEqual(side.failures, []);

    const refused = await context_side(readers({ [LIBRARY_REPO]: 401 }));
    assert.equal(refused.root, null);
    assert.deepEqual(refused.failures, [github_failure(401)]);
});

test('instructions_side: a folder per repo that has any, and Chat', async () => {
    const sources = library_sources([
        { project: 'apple', repo: 'made-up/apple' },
        { project: 'empty', repo: 'made-up/empty' }
    ]);
    const side = await instructions_side(
        sources,
        readers(
            {
                [LIBRARY_REPO]: WORKSPACE_FILES,
                'made-up/apple': ['README.md', 'AGENTS.md', 'CLAUDE.md', 'docs/PLAN.md'],
                'made-up/empty': ['README.md'],
                [PIPELINE_REPO]: ['.agents/skills/ship/SKILL.md'],
                [CHAT_REPO]: ['AGENTS.md', CHAT_PATH]
            },
            // This one says something of its own; the workspace's only imports
            { 'made-up/apple sha-CLAUDE.md': '@AGENTS.md\n\nBe brief.' }
        )
    );
    assert.deepEqual(tree_paths(side.root), [
        'agent-pipeline/.agents/skills/ship/SKILL.md',
        'apple/AGENTS.md',
        'apple/CLAUDE.md',
        'workspace/.agents/skills/tidy.md',
        'workspace/AGENTS.md',
        'Chat'
    ]);
    assert.deepEqual(
        side.root.folders.map(f => [f.name, f.count]),
        [
            ['agent-pipeline', 1],
            ['apple', 2],
            ['workspace', 2]
        ]
    );
    assert.equal(side.root.count, 6);
    assert.deepEqual(side.failures, []);

    // Each file's address finds it again, the Chat one included
    const chat = doc_href(CHAT_PATH, 'agent-console');
    assert.equal(side.root.files[0].href, chat);
    assert.ok(side.root.files[0].at);
    assert.equal(path_of_href(side.root, chat), 'Chat');
    assert.equal(path_of_href(side.root, doc_href('AGENTS.md')), 'workspace/AGENTS.md');
    assert.equal(path_of_href(side.root, doc_href('AGENTS.md', 'apple')), 'apple/AGENTS.md');
    assert.equal(path_of_href(side.root, null), null);
});

test('instructions_side: a repo that can’t be read says so and hides no other', async () => {
    const sources = library_sources([{ project: 'apple', repo: 'made-up/apple' }]);
    const side = await instructions_side(
        sources,
        readers({
            [LIBRARY_REPO]: ['AGENTS.md'],
            'made-up/apple': 404,
            [PIPELINE_REPO]: 500,
            [CHAT_REPO]: [CHAT_PATH]
        })
    );
    assert.deepEqual(tree_paths(side.root), ['workspace/AGENTS.md', 'Chat']);
    assert.deepEqual(side.failures, [
        `apple: ${github_failure(404, 'made-up/apple')}`,
        `agent-pipeline: ${github_failure(500)}`
    ]);
    const all = await instructions_side(library_sources([]), readers({ [LIBRARY_REPO]: 403 }));
    assert.deepEqual(all.failures, [`workspace: ${github_failure(403)}`]);
});

test('a document’s size is its UTF-8 bytes in KB and its length in characters (#449)', () => {
    assert.equal(doc_size('# Short\n'), '0.0 KB · 8 characters');
    assert.equal(doc_size(''), '0.0 KB · 0 characters');
    assert.equal(doc_size('a'), '0.0 KB · 1 character');
    assert.equal(doc_size('a'.repeat(1536)), '1.5 KB · 1,536 characters');
    // One decimal under 10 KB only, by the number as rounded
    assert.equal(doc_size('a'.repeat(10_188)), '9.9 KB · 10,188 characters');
    assert.equal(doc_size('a'.repeat(10_220)), '10 KB · 10,220 characters');
    assert.equal(doc_size('a'.repeat(132_016)), '129 KB · 132,016 characters');
    assert.equal(doc_size('a'.repeat(2_048_000)), '2,000 KB · 2,048,000 characters');
});

test('a non-ASCII character takes more bytes than one (#449)', () => {
    // é is 2 bytes and € is 3, each one character
    assert.equal(doc_size('é'.repeat(1024)), '2.0 KB · 1,024 characters');
    assert.equal(doc_size('€'.repeat(1024)), '3.0 KB · 1,024 characters');
});
