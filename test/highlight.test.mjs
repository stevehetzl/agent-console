import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MAX_CODE, MAX_MARKDOWN, highlight_code, language_of } from '../lib/highlight.mjs';

const html = (code, lang) => renderToStaticMarkup(highlight_code(code, lang));

/** The text an element tree shows. */
const shown = node => {
    if (typeof node === 'string') return node;
    if (Array.isArray(node)) return node.map(shown).join('');
    return shown(node.props.children ?? '');
};

/** Each span's class and text, outermost first. */
const spans = node => {
    if (typeof node === 'string') return [];
    if (Array.isArray(node)) return node.flatMap(spans);
    return [[node.props.className, shown(node)], ...spans(node.props.children ?? '')];
};

const has = (code, lang, className, text) =>
    spans(highlight_code(code, lang)).some(([c, t]) => c === className && t === text);

test('highlight_code: sh and json blocks are coloured', () => {
    assert.ok(has('echo "hi" # say it', 'sh', 'hljs-built_in', 'echo'));
    assert.ok(has('echo "hi" # say it', 'sh', 'hljs-string', '"hi"'));
    assert.ok(has('echo "hi" # say it', 'sh', 'hljs-comment', '# say it'));
    assert.ok(has('{ "plums": 3 }', 'json', 'hljs-attr', '"plums"'));
    assert.ok(has('{ "plums": 3 }', 'json', 'hljs-number', '3'));
});

test('highlight_code: every language asked for, by its usual names', () => {
    const samples = {
        'sh bash': 'if true; then echo; fi',
        json: '{ "a": 1 }',
        'js mjs jsx javascript': 'const a = 1;',
        'ts tsx typescript': 'const a: number = 1;',
        'yaml yml': 'a: 1',
        css: 'a { color: red; }',
        'html xml': '<a href="x">y</a>',
        sql: 'SELECT 1 FROM plums;',
        'python py': 'def f():\n    return 1',
        'diff patch': '-old\n+new',
        'md markdown': '# Plums'
    };
    for (const [names, code] of Object.entries(samples)) {
        for (const name of names.split(' ')) {
            assert.ok(spans(highlight_code(code, name)).length > 0, name);
            assert.equal(shown(highlight_code(code, name)), code, name);
        }
    }
    assert.equal(language_of('JSON'), 'json');
});

test('highlight_code: no language, or an unknown one, stays plain', () => {
    const code = 'const a = "b"; # not guessed';
    for (const lang of ['', 'text', 'ruby', 'console', 'constructor', '__proto__', 'js{1}', undefined]) {
        assert.equal(highlight_code(code, lang), code, String(lang));
    }
});

test('highlight_code: HTML in code shows as text', () => {
    const code = '<script>alert("x")</script>\n<img src=x onerror=alert(1)>';
    for (const lang of ['html', 'js', 'md', 'sh', 'yaml', 'ruby', '']) {
        const out = renderToStaticMarkup(highlight_code(`${code}`, lang));
        assert.doesNotMatch(out, /<script|<img/, lang);
        assert.match(out, /&lt;/, lang);
    }
    assert.match(html('a < b && c', 'ruby'), /a &lt; b &amp;&amp; c/);
});

test('highlight_code: over the size limit, plain; a long Markdown file is still coloured', () => {
    const at = '1;'.repeat(MAX_CODE / 2);
    assert.ok(Array.isArray(highlight_code(at, 'js')));
    assert.equal(highlight_code(`${at}1`, 'js'), `${at}1`);
    const long = `# Plums\n${'A line.\n'.repeat(MAX_CODE / 4)}`;
    assert.ok(Array.isArray(highlight_code(long, 'md')));
    const over = `# Plums\n${'x'.repeat(MAX_MARKDOWN)}`;
    assert.equal(highlight_code(over, 'md'), over);
});

const document = `---
name: plum-jam
---

# Plum jam

Uses the plum_count column and *.md files.
Some **bold
words**, *soft ones* and _these_.

Method
------

- Wash
    1. Dry \`a_b\`
> Sweet enough?

[The pot](pots/big.md) and [the lid][lid]: **https://plums.test/x**.

[lid]: https://plums.test/lid

\`\`\`\`md
\`\`\`
# not a heading
\`\`\`
\`\`\`\`

<!-- a note -->
<b>done</b>
`;

test('Raw: Markdown is coloured, its characters unchanged', () => {
    const out = highlight_code(document, 'markdown');
    assert.equal(shown(out), document);
    const found = spans(out);
    const of = className => found.filter(([c]) => c === className).map(([, t]) => t);
    assert.deepEqual(of('hljs-section'), ['# Plum jam', 'Method\n------']);
    assert.deepEqual(of('hljs-strong'), ['**bold\nwords**', '**https://plums.test/x**']);
    assert.deepEqual(of('hljs-emphasis'), ['*soft ones*', '_these_']);
    assert.deepEqual(of('hljs-bullet'), ['-', '    1.']);
    assert.deepEqual(of('hljs-code'), ['`a_b`', '````md\n```\n# not a heading\n```\n````']);
    assert.deepEqual(of('hljs-quote'), ['> Sweet enough?']);
    assert.deepEqual(of('hljs-string'), ['The pot', 'the lid']);
    assert.deepEqual(of('hljs-link'), ['pots/big.md', 'https://plums.test/x', 'https://plums.test/lid']);
    assert.deepEqual(of('hljs-attr'), ['name']);
    assert.deepEqual(of('hljs-comment'), ['<!-- a note -->']);
});

test('Raw: a closing mark inside code, a link, a tag or a comment doesn’t leave bold open', () => {
    const lines = [
        'Pass **kwargs on, as in `f(**kwargs)`.',
        'Match **/*.md, not `lib/**`.',
        'Set __name and `x__`.',
        'Set __name and ``x__``.',
        'a **b [c](d**)',
        'a **b [x**][r]',
        'a **b <i title="x**">',
        'a **b <!-- x** -->',
        'a __b <!-- c__ --> d',
        'a **b\\**',
        '__see https://a.test/x__',
        'a **`x**`'
    ];
    for (const line of lines) {
        for (const text of [`${line}\n# Next`, `${line}\r\n# Next`]) {
            const found = spans(highlight_code(text, 'md'));
            assert.ok(!found.some(([c]) => c === 'hljs-strong'), text);
            assert.ok(
                found.some(([c, t]) => c === 'hljs-section' && t.startsWith('# Next')),
                text
            );
        }
    }
});

test('Raw: bold steps over a mark inside code, a link or a comment to its own closing one', () => {
    const bolds = [
        '**a `**` b**',
        '**see [the](x**y) pot**',
        '**a <!-- ** --> b**',
        '__a `x__` b__',
        '**a `x`**',
        '**over\r\ntwo lines**'
    ];
    for (const bold of bolds) {
        const found = spans(highlight_code(`${bold} after\n# Next`, 'md'));
        const strong = found.filter(([c]) => c === 'hljs-strong').map(([, t]) => t);
        assert.deepEqual(strong, [bold]);
        assert.ok(
            found.some(([c]) => c === 'hljs-section'),
            bold
        );
    }
});

test('Raw: nothing before a fence takes its opening line', () => {
    const texts = [
        'Delete the *.log files:\n```sh\nrm logs*\n```',
        'Globs like **/*.md match:\n```sh\nls lib/**\n```',
        'Names like _tmp:\n```sh\nls a_\n```',
        'Set __name:\n```py\nx__\n```',
        'A stray ` here:\n~~~\na ` b\n~~~',
        'A [stray\n~~~\nx](y)\n~~~',
        '**a `x`\n  ```sh\n  ls **\n  ```',
        '- ```sh\n  ls\n  ```',
        '1. ```sh\n   ls\n   ```',
        'The *.log files:\n- ```sh\n  ls a*\n  ```'
    ];
    for (const written of texts) {
        for (const text of [`${written}\n\n# Next`, `${written}\n\n# Next`.replaceAll('\n', '\r\n')]) {
            const found = spans(highlight_code(text, 'md'));
            const fences = found.filter(([c, t]) => c === 'hljs-code' && /^(```|~~~)/.test(t));
            assert.equal(fences.length, 1, text);
            assert.ok(!found.some(([c]) => c === 'hljs-strong' || c === 'hljs-emphasis'), text);
            assert.ok(
                found.some(([c, t]) => c === 'hljs-section' && t.startsWith('# Next')),
                text
            );
        }
    }
});

test('Raw: CRLF, leading and trailing blank lines and tabs are kept', () => {
    for (const text of ['\n\n# A\n\n', '---\r\na: 1\r\n---\r\n\r\n## B\r\n', '\t- x  \n', '```\nunclosed']) {
        assert.equal(shown(highlight_code(text, 'md')), text);
    }
});

test('Raw: awkward Markdown of the largest size is quick', () => {
    const units = ['[a](', '[', '*a ', ' _a', 'a_b ', '**a ', '__a ', '`', '``a`', '<!--', '<a ', '(', '> ', 'a\n'];
    // And what bold's lookahead steps over, or can't
    units.push('**a ](', '**a [x](', '**a [', '**a <!--', '**a <a ', '**a `', '__a https://', '**a\\');
    // And what a fence's line is looked for in
    units.push('- ', '1. ', '```', '- ``` ` ', ' ', '*a\n- - ');
    const repeat = unit =>unit.repeat(Math.ceil(MAX_MARKDOWN / unit.length)).slice(0, MAX_MARKDOWN);
    // One long bold span, and one that never closes
    const open = ['a `b` [c](d) <e> ', 'word '].map(unit => `**${repeat(unit).slice(0, MAX_MARKDOWN - 5)}`);
    const texts = [...units.map(repeat), ...open, ...open.map(text => `${text}x**`)];
    for (const text of texts) {
        const unit = text.slice(0, 20);
        const start = performance.now();
        highlight_code(text, 'md');
        assert.ok(performance.now() - start < 5000, unit);
    }
});

test('only the Library’s page imports the highlighter, so it stays on the server', () => {
    const importers = ['app', 'components', 'lib'].flatMap(dir =>
        readdirSync(new URL(`../${dir}`, import.meta.url), { recursive: true })
            .filter(file => /\.(tsx?|mjs)$/.test(file))
            .map(file => `${dir}/${file}`)
            .filter(path =>
                /from '[^']*(\/highlight\.mjs|\/markdown-grammar\.mjs|lowlight|highlight\.js)[^']*'/.test(
                    readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
                )
            )
    );
    assert.deepEqual(importers.sort(), ['app/library/page.tsx', 'lib/highlight.mjs']);
    const page = readFileSync(new URL('../app/library/page.tsx', import.meta.url), 'utf8');
    assert.doesNotMatch(page, /^'use client'/);
});

const styles = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');

/** The tokens of the rule whose selector is `selector`. */
const tokens = selector => {
    const start = styles.indexOf(`${selector} {`);
    assert.ok(start >= 0, selector);
    const rule = styles.slice(start, styles.indexOf('}', start));
    return Object.fromEntries([...rule.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/g)].map(m => [m[1], m[2]]));
};

const luminance = hex => {
    const [r, g, b] = [1, 3, 5].map(i => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (a, b) => {
    const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
};

test('the syntax colours read at 4.5:1 or more, light and dark, and both dark blocks agree', () => {
    const light = tokens('\n:root');
    const device = tokens(":root[data-theme='system']");
    const chosen = tokens("\n:root[data-theme='dark']");
    const names = Object.keys(light).filter(n => n.startsWith('syn-'));
    assert.equal(names.length, 6);
    for (const name of names) assert.equal(device[name], chosen[name], name);
    for (const theme of [light, device, chosen]) {
        for (const name of names) {
            for (const background of [theme.page, theme.surface]) {
                assert.ok(contrast(theme[name], background) >= 4.5, `${name} ${theme[name]} on ${background}`);
            }
        }
    }
});

test('both dark blocks smooth the text and have the same --ink, at 4.5:1 or more', () => {
    const selectors = [":root[data-theme='system']", "\n:root[data-theme='dark']"];
    const [device, chosen] = selectors.map(tokens);
    assert.equal(device.ink, chosen.ink);
    for (const theme of [device, chosen]) {
        for (const background of [theme.page, theme.surface]) {
            assert.ok(contrast(theme.ink, background) >= 4.5, `ink ${theme.ink} on ${background}`);
        }
    }
    for (const selector of selectors) {
        const start = styles.indexOf(`${selector} {`);
        const rule = styles.slice(start, styles.indexOf('}', start));
        assert.match(rule, /^\s*-webkit-font-smoothing: antialiased;$/m, selector);
        assert.match(rule, /^\s*-moz-osx-font-smoothing: grayscale;$/m, selector);
    }
});
