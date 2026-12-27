// Syntax highlighting for the Library (#325): a code block of a known language, or a document's
// Markdown in the Raw view, as React elements (`<span className="hljs-…">`), never as HTML.
// Only the Library's page imports it, on the server, so none of it reaches the browser: the
// chat's Markdown (components/markdown.tsx) is given it as a prop and never imports it.
// Pure; tested in test/highlight.test.mjs.
import bash from 'highlight.js/lib/languages/bash';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import python from 'highlight.js/lib/languages/python';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import { createLowlight } from 'lowlight';
import { createElement } from 'react';
import { markdown_grammar } from './markdown-grammar.mjs';

const lowlight = createLowlight({
    bash,
    css,
    diff,
    javascript,
    json,
    markdown: markdown_grammar,
    python,
    sql,
    typescript,
    xml,
    yaml
});

/** The most characters of code that are highlighted: some grammars slow down much past it. */
export const MAX_CODE = 30_000;

/** And of Markdown, whose grammar doesn't (lib/markdown-grammar.mjs): a long AGENTS.md fits. */
export const MAX_MARKDOWN = 200_000;

/** A fence's language, or its short name → the grammar. Nothing else is highlighted. */
const LANGUAGES = new Map(
    Object.entries({
        bash: ['sh', 'bash', 'shell', 'zsh'],
        css: ['css'],
        diff: ['diff', 'patch'],
        javascript: ['js', 'javascript', 'mjs', 'cjs', 'jsx'],
        json: ['json'],
        markdown: ['md', 'markdown'],
        python: ['py', 'python'],
        sql: ['sql'],
        typescript: ['ts', 'typescript', 'mts', 'cts', 'tsx'],
        xml: ['html', 'xml', 'xhtml', 'svg'],
        yaml: ['yaml', 'yml']
    }).flatMap(([language, names]) => names.map(name => /** @type {const} */ ([name, language])))
);

/** The grammar for a fence's language, or null: none and an unknown one are never guessed. */
export function language_of(/** @type {string} */ lang) {
    return LANGUAGES.get(String(lang || '').toLowerCase()) ?? null;
}

/** @typedef {ReturnType<typeof lowlight.highlight>['children'][number]} Node */

/** @param {Node[]} nodes @returns {string} */
const text_of = nodes =>
    nodes.map(n => (n.type === 'text' ? n.value : n.type === 'element' ? text_of(n.children) : '')).join('');

/**
 * lowlight's tree as React elements: its text as strings, its elements as spans with their
 * classes. Nothing else of a node is carried over.
 * @param {Node[]} nodes
 * @returns {import('react').ReactNode[]}
 */
export function tree_elements(nodes) {
    return nodes.map((n, i) => {
        if (n.type === 'text') return n.value;
        if (n.type !== 'element') return null;
        const classes = n.properties.className;
        const className = Array.isArray(classes) ? classes.join(' ') : undefined;
        return createElement('span', { key: i, className }, ...tree_elements(n.children));
    });
}

/**
 * A code block's text, coloured when its language is known. The text itself (a string) when it
 * isn't, when it's over the size limit, when highlighting fails or would change a character.
 * @param {string} code
 * @param {string} lang the fence's
 * @returns {import('react').ReactNode}
 */
export function highlight_code(code, lang) {
    const language = language_of(lang);
    if (!language || code.length > (language === 'markdown' ? MAX_MARKDOWN : MAX_CODE)) return code;
    try {
        const { children } = lowlight.highlight(language, code);
        return text_of(children) === code ? tree_elements(children) : code;
    } catch {
        return code;
    }
}
