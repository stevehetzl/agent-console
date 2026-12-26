// What a Library document has that a chat message doesn't (#274). Every text here is made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse_markdown } from '../lib/markdown.mjs';

const text = t => ({ type: 'text', text: t });
const paragraph = (...children) => ({ type: 'paragraph', children });

const resolve = href => (href.startsWith('#') || href.endsWith('.md') ? `local:${href}` : null);
const image = src => (src.startsWith('pics/') ? `/img?${src}` : null);
const doc = value => parse_markdown(value, resolve, image);
const inline = value => doc(value)[0].children;

/** Every node of a type in some blocks, in order. */
function all(node, type, found = []) {
    if (Array.isArray(node)) node.forEach(n => all(n, type, found));
    else if (node && typeof node === 'object') {
        if (node.type === type) found.push(node);
        Object.values(node).forEach(n => all(n, type, found));
    }
    return found;
}

test('images: one of the repo’s shows, one on another site is a link, a missing one its alt', () => {
    assert.deepEqual(inline('![A pear](pics/pear.png)'), [{ type: 'image', src: '/img?pics/pear.png', alt: 'A pear' }]);
    assert.deepEqual(inline('![](<pics/two words.svg> "Title")'), [
        { type: 'image', src: '/img?pics/two words.svg', alt: '' }
    ]);
    assert.deepEqual(inline('![A plum](https://example.com/plum.png)'), [
        { type: 'link', href: 'https://example.com/plum.png', children: [text('A plum')], image: true }
    ]);
    assert.deepEqual(inline('![](http://example.com/x.png)')[0].children, [text('http://example.com/x.png')]);
    assert.deepEqual(inline('See ![the fig](gone/fig.png).'), [text('See '), text('the fig'), text('.')]);
    for (const bad of ['data:image/png;base64,AAAA', 'javascript:alert', 'mailto:a@example.com']) {
        assert.deepEqual(inline(`![alt](${bad})`), [text('alt')], bad);
    }
    // In code it's only text
    assert.deepEqual(inline('`![a](pics/pear.png)`'), [{ type: 'code', text: '![a](pics/pear.png)' }]);
});

test('images inside a link: the picture or the alt text, never a link in a link', () => {
    assert.deepEqual(inline('[![A pear](pics/pear.png)](other.md)'), [
        {
            type: 'link',
            href: 'local:other.md',
            local: true,
            children: [{ type: 'image', src: '/img?pics/pear.png', alt: 'A pear' }]
        }
    ]);
    assert.deepEqual(inline('[![badge](https://example.com/b.svg)](https://example.com)'), [
        { type: 'link', href: 'https://example.com', children: [text('badge')] }
    ]);
});

test('checklists: a ticked or empty box per item, none for a plain one', () => {
    const [list] = doc('- [x] done\n- [ ] to do\n- [X] also\n- plain\n- [x](other.md)\n  - [ ] nested\n- [ ]');
    assert.deepEqual(list.checked, [true, false, true, null, null, false]);
    assert.deepEqual(list.items[0], [paragraph(text('done'))]);
    assert.deepEqual(list.items[1], [paragraph(text('to do'))]);
    assert.deepEqual(list.items[4][1].checked, [false]);
    assert.deepEqual(list.items[5], []);
    assert.equal(doc('1. [ ] first')[0].checked[0], false);
    assert.equal('checked' in doc('- one\n- [y] two')[0], false);
});

test('front matter: a leading --- block is names and values', () => {
    const [front, ...rest] = doc(
        [
            '---',
            'name: tidy',
            'description: "Tidy the \\"shed\\""',
            'when: >',
            '  After the harvest,',
            '  before the frost.',
            'note: |',
            '  one',
            '  two',
            'tools:',
            '  - rake',
            "  - 'hoe'",
            '# a comment',
            'long: a value that',
            '  runs on',
            'tag: <b>x</b>',
            '---',
            '# Tidy'
        ].join('\n')
    );
    assert.equal(front.type, 'front_matter');
    assert.deepEqual(front.rows, [
        { name: 'name', value: 'tidy' },
        { name: 'description', value: 'Tidy the "shed"' },
        { name: 'when', value: 'After the harvest, before the frost.' },
        { name: 'note', value: 'one\ntwo' },
        { name: 'tools', value: 'rake, hoe' },
        { name: 'long', value: 'a value that runs on' },
        { name: 'tag', value: '<b>x</b>' }
    ]);
    assert.deepEqual(
        rest.map(b => b.type),
        ['heading']
    );
});

test('front matter: only at the start, and only names and values', () => {
    for (const not of ['---\nA rule above words.\n---', '---\n\n---', '---\nname: x', 'Words\n\n---\nname: x\n---']) {
        assert.ok(!doc(not).some(b => b.type === 'front_matter'), not);
    }
});

test('headings have ids as GitHub makes them, taken ones numbered', () => {
    const blocks = doc(
        [
            '# Done when',
            '## `npm run` it, **now**!',
            '## Done when',
            '> ## Done when',
            '- ## Done when-1',
            '## Äpfel & Birnen – 2',
            '## snake_case [link](other.md) ![pic](pics/a.png)',
            '## ???'
        ].join('\n')
    );
    assert.deepEqual(
        all(blocks, 'heading').map(h => h.id),
        [
            'done-when',
            'npm-run-it-now',
            'done-when-1',
            'done-when-2',
            'done-when-1-1',
            'äpfel--birnen--2',
            'snake_case-link',
            undefined
        ]
    );
    // A link to one
    assert.deepEqual(inline('[up](#done-when)'), [
        { type: 'link', href: 'local:#done-when', children: [text('up')], local: true }
    ]);
});

test('reference links: by name, collapsed or alone, the definitions not shown', () => {
    const blocks = doc(
        [
            'A [plan][The  Plan], [web][], [other], ![a pear][pear], not [this][gone] or [that].',
            '',
            '[the plan]: plan.md "The plan"',
            '[web]: <https://example.com/a>',
            '[other]: other.md',
            '[pear]: pics/pear.png',
            '[web]: https://example.com/second'
        ].join('\n')
    );
    assert.equal(blocks.length, 1);
    assert.deepEqual(
        all(blocks, 'link').map(l => l.href),
        ['local:plan.md', 'https://example.com/a', 'local:other.md']
    );
    assert.deepEqual(all(blocks, 'image'), [{ type: 'image', src: '/img?pics/pear.png', alt: 'a pear' }]);
    const words = all(blocks, 'text')
        .map(n => n.text)
        .join('');
    assert.ok(words.endsWith('not [this][gone] or [that].'), words);
});

test('reference definitions: not in code, not inside a paragraph, not a footnote or a sentence', () => {
    for (const stays of [
        '```\n\n[a]: a.md\n```',
        '- item\n\n      ```\n\n      [a]: a.md\n      ```',
        'Words\n[a]: a.md',
        '[^1]: a-footnote',
        '[a]: this is a sentence.'
    ]) {
        assert.match(JSON.stringify(doc(stays)), /\[(a|\^1)\]:/, stays);
    }
    assert.deepEqual(
        doc('# T\n[a]: a.md\n[b]: b.md\n\n```\ncode\n```\n[c]: c.md').map(b => b.type),
        ['heading', 'code']
    );
});

test('links in a document: a title, brackets in the text or the address; a tag stays text', () => {
    assert.equal(
        all(inline('[see [1]](other.md "T")')[0], 'text')
            .map(n => n.text)
            .join(''),
        'see [1]'
    );
    assert.equal(inline('[w](https://example.com/a_(b))')[0].href, 'https://example.com/a_(b)');
    assert.deepEqual(inline('[https://example.com](https://example.com)')[0].children, [text('https://example.com')]);
    assert.deepEqual(inline('<img src=x onerror=alert(1)>'), [text('<img src=x onerror=alert(1)>')]);
});

test('a chat message has none of it', () => {
    const value = [
        '---',
        'name: x',
        '---',
        '## Head',
        '- [x] done',
        '![alt](pics/pear.png) [a][b] [up](#head)',
        '[b]: other.md'
    ].join('\n');
    assert.deepEqual(parse_markdown(value), [
        { type: 'hr' },
        paragraph(text('name: x')),
        { type: 'hr' },
        { type: 'heading', level: 2, children: [text('Head')] },
        {
            type: 'list',
            ordered: false,
            start: 1,
            items: [
                [
                    paragraph(
                        text('[x] done'),
                        { type: 'br' },
                        text('!'),
                        text('alt'),
                        text(' [a][b] '),
                        text('up'),
                        { type: 'br' },
                        text('[b]: other.md')
                    )
                ]
            ]
        }
    ]);
});
