// Claude's Markdown as elements. Text only ever becomes text nodes, so nothing in a reply can run.
// `parse` is pure (test/full-runner.test.mjs): a node is a string or { tag, href?, lang?, children }.
import { button, make } from './dom.js';
import { tokens } from './highlight.js';

const el = (tag, children, more) => ({ tag, children, ...more });

export function inline(text) {
    const out = [];
    const rule = /`([^`]+)`|\*\*(.+?)\*\*|(?<![\w*])\*([^*\s][^*]*)\*(?![\w*])|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>)\]"'`]*[^\s<>)\]"'`.,;:!?*])/g;
    let at = 0;
    for (const m of text.matchAll(rule)) {
        if (m.index > at) out.push(text.slice(at, m.index));
        at = m.index + m[0].length;
        if (m[1]) out.push(el('code', [m[1]]));
        else if (m[2]) out.push(el('strong', inline(m[2])));
        else if (m[3]) out.push(el('em', inline(m[3])));
        else if (m[4]) out.push(el('a', [m[4]], { href: m[5] }));
        else out.push(el('a', [m[6]], { href: m[6] }));
    }
    if (at < text.length) out.push(text.slice(at));
    return out;
}

const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const cells = line => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
const is_block = (line, next) =>
    /^\s*(```|~~~)/.test(line) || /^#{1,6}\s/.test(line) || /^\s*>/.test(line) || ITEM.test(line) || /^\s*(---+|\*\*\*+)\s*$/.test(line) ||
    (line.includes('|') && /^[\s|:-]*-[\s|:-]*$/.test(next ?? '') && next.includes('|'));

export function parse(text) {
    const lines = text.replace(/\r/g, '').split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        if (!line.trim()) {
            i++;
            continue;
        }
        const fence = /^\s*(```|~~~)/.exec(line)?.[1];
        if (fence) {
            const lang = /^\s*(?:```|~~~)\s*([\w+#-]+)/.exec(line)?.[1];
            const code = [];
            while (++i < lines.length && !lines[i].trim().startsWith(fence)) code.push(lines[i]);
            i++;
            out.push(el('pre', [el('code', [code.join('\n')])], lang && { lang }));
        } else if (/^#{1,6}\s/.test(line)) {
            out.push(el('h3', inline(line.replace(/^#+\s+/, ''))));
            i++;
        } else if (/^\s*(---+|\*\*\*+)\s*$/.test(line)) {
            out.push(el('hr', []));
            i++;
        } else if (/^\s*>/.test(line)) {
            const quoted = [];
            while (i < lines.length && /^\s*>/.test(lines[i])) quoted.push(lines[i++].replace(/^\s*>\s?/, ''));
            out.push(el('blockquote', parse(quoted.join('\n'))));
        } else if (ITEM.test(line)) {
            const [, indent, mark] = ITEM.exec(line);
            const items = [];
            while (i < lines.length) {
                const m = ITEM.exec(lines[i]);
                if (m && m[1].length <= indent.length) {
                    if (m[1].length < indent.length || /\d/.test(m[2]) !== /\d/.test(mark)) break;
                    items.push([m[3]]);
                } else if (/^\s+\S/.test(lines[i])) items.at(-1).push(lines[i].slice(Math.min(indent.length + 2, /^\s*/.exec(lines[i])[0].length)));
                else if (lines[i].trim() || !/^\s+\S/.test(lines[i + 1] ?? '')) break;
                else items.at(-1).push('');
                i++;
            }
            out.push(
                el(
                    /\d/.test(mark) ? 'ol' : 'ul',
                    items.map(item => {
                        const [first, ...rest] = parse(item.join('\n'));
                        return el('li', first?.tag === 'p' ? [...first.children, ...rest] : first ? [first, ...rest] : []);
                    })
                )
            );
        } else if (is_block(line, lines[i + 1])) {
            const row = (l, tag) => el('tr', cells(l).map(c => el(tag, inline(c))));
            const rows = [row(line, 'th')];
            i += 2;
            while (i < lines.length && lines[i].includes('|')) rows.push(row(lines[i++], 'td'));
            out.push(el('table', rows));
        } else {
            const words = [line.trim()];
            while (++i < lines.length && lines[i].trim() && !is_block(lines[i], lines[i + 1])) words.push(lines[i].trim());
            out.push(el('p', inline(words.join('\n'))));
        }
    }
    return out;
}

/** Code in colour, with a button to copy it. */
export function code_block(code, lang) {
    const copy = button('Copy', { className: 'copy', title: '' });
    copy.addEventListener('click', async () => {
        copy.textContent = await navigator.clipboard.writeText(code).then(() => 'Copied', () => 'Couldn’t copy');
        setTimeout(() => (copy.textContent = 'Copy'), 1500);
    });
    const pieces = tokens(code, lang).map(t => (typeof t === 'string' ? t : make('span', { className: `is-${t.kind}`, textContent: t.text })));
    return make('div', { className: 'code' }, make('pre', {}, make('code', {}, ...pieces)), copy);
}

function build(node) {
    if (typeof node === 'string') return document.createTextNode(node);
    if (node.tag === 'pre') return code_block(node.children[0].children[0], node.lang);
    const e = document.createElement(node.tag);
    if (node.href) Object.assign(e, { href: node.href, target: '_blank', rel: 'noopener noreferrer' });
    e.append(...node.children.map(build));
    // A wide one scrolls in its own box
    return node.tag === 'table' ? make('div', { className: 'wide' }, e) : e;
}
export const render = text => parse(text).map(build);
