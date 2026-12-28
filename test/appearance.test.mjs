import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    DEFAULT_SIZE,
    DEFAULT_THEME,
    SIZES,
    SIZE_ATTR,
    SIZE_KEY,
    THEMES,
    THEME_ATTR,
    THEME_KEY,
    parse_size,
    parse_theme,
    size_of_storage_event,
    size_script,
    theme_of_storage_event,
    theme_script
} from '../lib/appearance.mjs';

test('the themes: Dark (the default), Light and System', () => {
    assert.deepEqual(
        THEMES.map(t => [t.value, t.label, t.note]),
        [
            ['dark', 'Dark', ''],
            ['light', 'Light', ''],
            ['system', 'System', 'Follows this device']
        ]
    );
    assert.equal(DEFAULT_THEME, 'dark');
});

test('parse_theme: a stored choice; missing or unknown means dark', () => {
    for (const { value } of THEMES) assert.equal(parse_theme(value), value);
    for (const raw of [null, undefined, '', 'Light', 'auto', '"light"']) {
        assert.equal(parse_theme(raw), 'dark');
    }
});

test('theme_of_storage_event: only the theme’s key, or a cleared storage', () => {
    assert.equal(theme_of_storage_event({ key: THEME_KEY, newValue: 'light' }), 'light');
    assert.equal(theme_of_storage_event({ key: THEME_KEY, newValue: 'system' }), 'system');
    assert.equal(theme_of_storage_event({ key: THEME_KEY, newValue: null }), 'dark');
    assert.equal(theme_of_storage_event({ key: null, newValue: null }), 'dark');
    assert.equal(theme_of_storage_event({ key: 'sidebar-collapsed', newValue: '1' }), null);
});

/** The attribute on <html> after the script ran over the server's dark. */
function run(get_item) {
    const attrs = { [THEME_ATTR]: DEFAULT_THEME };
    new Function('localStorage', 'document', theme_script())(
        { getItem: get_item },
        { documentElement: { setAttribute: (k, v) => (attrs[k] = v) } }
    );
    return attrs[THEME_ATTR];
}
const saved = value => run(key => (key === THEME_KEY ? value : null));

test('theme_script: each saved choice is on <html> before paint', () => {
    assert.equal(saved('light'), 'light');
    assert.equal(saved('system'), 'system');
    assert.equal(saved('dark'), 'dark');
});

test('theme_script: nothing saved or an unknown value stays dark', () => {
    assert.equal(saved(null), 'dark');
    assert.equal(saved('sepia'), 'dark');
});

test('theme_script: storage that refuses, or none at all, stays dark', () => {
    assert.equal(
        run(() => {
            throw new Error('no');
        }),
        'dark'
    );
    assert.doesNotThrow(() => new Function('document', theme_script())({}));
});

const source = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('the server renders the default theme, with the script in <head>', () => {
    const layout = source('app/layout.tsx');
    assert.match(layout, /<html lang="en" data-theme=\{DEFAULT_THEME\} suppressHydrationWarning>/);
    assert.match(layout, /<head>[\s\S]*theme_script\(\)[\s\S]*<\/head>/);
});

test('the sizes: Comfortable (the default) and Compact', () => {
    assert.deepEqual(
        SIZES.map(s => [s.value, s.label]),
        [
            ['comfortable', 'Comfortable'],
            ['compact', 'Compact']
        ]
    );
    assert.equal(DEFAULT_SIZE, 'comfortable');
});

test('parse_size: a stored choice; missing or unknown means comfortable', () => {
    for (const { value } of SIZES) assert.equal(parse_size(value), value);
    for (const raw of [null, undefined, '', 'Compact', 'small', '"compact"']) {
        assert.equal(parse_size(raw), 'comfortable');
    }
});

test('size_of_storage_event: only the size’s key, or a cleared storage', () => {
    assert.equal(size_of_storage_event({ key: SIZE_KEY, newValue: 'compact' }), 'compact');
    assert.equal(size_of_storage_event({ key: SIZE_KEY, newValue: null }), 'comfortable');
    assert.equal(size_of_storage_event({ key: null, newValue: null }), 'comfortable');
    assert.equal(size_of_storage_event({ key: THEME_KEY, newValue: 'light' }), null);
});

/** The size attribute on <html> after the script ran, undefined when it set none. */
function run_size(get_item) {
    const attrs = {};
    new Function('localStorage', 'document', size_script())(
        { getItem: get_item },
        { documentElement: { setAttribute: (k, v) => (attrs[k] = v) } }
    );
    return attrs[SIZE_ATTR];
}
const saved_size = value => run_size(key => (key === SIZE_KEY ? value : null));

test('size_script: Compact is on <html> before paint; anything else sets nothing', () => {
    assert.equal(saved_size('compact'), 'compact');
    assert.equal(saved_size('comfortable'), undefined);
    assert.equal(saved_size(null), undefined);
    assert.equal(saved_size('tiny'), undefined);
    assert.equal(
        run_size(() => {
            throw new Error('no');
        }),
        undefined
    );
    assert.doesNotThrow(() => new Function('document', size_script())({}));
    assert.match(source('app/layout.tsx'), /<head>[\s\S]*size_script\(\)[\s\S]*<\/head>/);
});

// The stylesheet without its comments, and every declaration in it with its rule's selector
const css = source('app/globals.css').replace(/\/\*[\s\S]*?\*\//g, '');
const declarations = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selector, body]) =>
    body
        .split(';')
        .map(d => d.match(/^\s*([\w-]+)\s*:\s*([\s\S]+?)\s*$/))
        .filter(Boolean)
        .map(([, property, value]) => ({ selector: selector.trim(), property, value }))
);

test('the scale: 1.15, and 1 in Compact', () => {
    const scales = declarations.filter(d => d.property === '--scale').map(d => [d.selector, d.value]);
    assert.deepEqual(scales, [
        [':root', '1.15'],
        [":root[data-size='compact']", '1']
    ]);
});

test('every --pxN token is N scaled pixels, and every one used is defined', () => {
    const tokens = declarations.filter(d => /^--px\d+$/.test(d.property));
    for (const { property, value } of tokens) {
        assert.equal(value, `calc(${property.slice(4)}px * var(--scale))`, property);
    }
    const defined = new Set(tokens.map(d => d.property));
    const used = [...css.matchAll(/var\((--px\d+)\)/g)].map(m => m[1]);
    assert.ok(used.length > 0);
    assert.deepEqual([...new Set(used.filter(t => !defined.has(t)))], []);
});

test('no font size is a fixed px that skips the scale, but the charts’ own text', () => {
    // `font-size` and the `font` shorthand; 1px borders and the like don't matter here
    const fixed = declarations
        .filter(d => d.property === 'font-size' || d.property === 'font')
        .filter(d => /\d(px|pt|rem)\b/.test(d.value))
        .map(d => d.selector);
    assert.deepEqual(fixed, ['.chart .tick']);
});

test('each width that drops a chat hint has Comfortable’s, 1.15 times it', () => {
    const rules = [
        ...css.matchAll(/@container agent \(max-width: (\d+)px\) \{\s*([^{}]*?agent-keys[^{}]*?)\s*\{/g)
    ].map(([, width, selector]) => ({ width: Number(width), selector }));
    const comfortable = ":where(:root:not([data-size='compact'])) ";
    const compact = rules.filter(r => !r.selector.startsWith(comfortable));
    assert.equal(compact.length, 9);
    assert.equal(rules.length, 18);
    for (const { width, selector } of compact) {
        const larger = rules.find(r => r.selector === comfortable + selector);
        assert.equal(larger?.width, Math.ceil((width * 115) / 100), selector);
    }
});

test('the device’s dark colours apply only on System, and both dark blocks are the same', () => {
    const styles = source('app/globals.css');
    assert.match(styles, /@media \(prefers-color-scheme: dark\) \{\s*:root\[data-theme='system'\] \{/);
    assert.equal(styles.match(/prefers-color-scheme/g).length, 1);
    const block = selector => {
        const start = styles.indexOf(`${selector} {`);
        assert.ok(start >= 0, selector);
        const body = styles.slice(start + selector.length, styles.indexOf('}', start));
        return body.replace(/\s+/g, ' ').trim();
    };
    assert.equal(block(":root[data-theme='system']"), block(":root[data-theme='dark']"));
});
