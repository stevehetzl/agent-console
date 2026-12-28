import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    DEFAULT_THEME,
    THEMES,
    THEME_ATTR,
    THEME_KEY,
    parse_theme,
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
