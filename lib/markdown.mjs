// A small Markdown reader for Claude's replies in the Agent panel (#84): the text becomes plain
// data (blocks and inlines) that components/markdown.tsx renders as React elements, so nothing
// in a reply is ever HTML: a `<script>` in it is shown as the text it is. Links keep only
// http(s) and mailto addresses. Covers what Claude writes in a chat: paragraphs, headings,
// bullet and numbered lists (nested by indent), fenced code, quotes, rules, GFM pipe tables
// (#98: a header row, a `| --- | :-: | --: |` delimiter row giving each column's alignment,
// then body rows; outer pipes optional, `\|` a literal pipe), and inline code, bold, italic,
// strikethrough and links. Tested in test/markdown.test.mjs.
//
// The Library's documents (a resolver given, #228) read more (#274): images, checklists, front
// matter, reference links and an id on each heading. A chat message has none of these.

/**
 * @typedef {{ type: 'text', text: string }
 *   | { type: 'code', text: string }
 *   | { type: 'strong' | 'em' | 'del', children: Inline[] }
 *   | { type: 'link', href: string, children: Inline[], auto?: boolean, ticket?: boolean, local?: boolean, image?: boolean }
 *   | { type: 'image', src: string, alt: string }
 *   | { type: 'br' }} Inline
 * @typedef {{ type: 'paragraph', children: Inline[] }
 *   | { type: 'heading', level: number, children: Inline[], id?: string }
 *   | { type: 'code', lang: string, text: string }
 *   | { type: 'quote', children: Block[] }
 *   | { type: 'list', ordered: boolean, start: number, items: Block[][], checked?: (boolean | null)[] }
 *   | { type: 'table', align: Align[], head: Inline[][], rows: Inline[][][] }
 *   | { type: 'front_matter', rows: { name: string, value: string }[] }
 *   | { type: 'hr' }} Block
 * @typedef {'left' | 'center' | 'right' | null} Align
 * @typedef {(href: string) => string | null} Resolve
 * @typedef {{ resolve: Resolve, image: Resolve, refs: Map<string, string>, slugs: Map<string, number> }} Doc
 *   what reading a document needs: where its links and images go, the addresses its reference
 *   links name and the heading ids taken
 */

/** A link's address if it's safe to follow (http, https, mailto), else null. */
export function safe_href(href) {
    const h = String(href || '').trim();
    if (/^https?:\/\/[^\s]+$/i.test(h)) return h;
    if (/^mailto:[^\s]+$/i.test(h)) return h;
    return null;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const HR = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^ {0,3}> ?(.*)$/;
const ITEM = /^( *)([-*+]|\d{1,9}[.)])\s+(.*)$/;

/**
 * Markdown text → blocks. `resolve` (#228, the Library) is asked about a link that isn't
 * http(s) or mailto, such as a relative one: the address it gives makes a `local` link, null
 * leaves the link's text alone, as without it.
 *
 * With `resolve` the text is a document, usually wrapped by hand: a newline inside a paragraph
 * or list item is a space, as on GitHub, and only a line ending in two spaces or a backslash
 * breaks. Without it (a chat message) every newline breaks.
 *
 * A document also has (#274) a leading front matter block, `- [ ]` checklists, reference links,
 * an id on each heading and images: an http(s) one is a link with its alt text, and of another
 * `image` says where its bytes are, or null to show only the alt text.
 * @param {string} text
 * @param {Resolve} [resolve]
 * @param {Resolve} [image]
 * @returns {Block[]}
 */
export function parse_markdown(text, resolve, image) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    if (!resolve) return blocks(lines);
    const front = read_front_matter(lines);
    const { refs, body } = take_definitions(front ? lines.slice(front.end) : lines);
    const doc = { resolve, image: image ?? (() => null), refs, slugs: new Map() };
    const rest = blocks(body, doc);
    return front ? [{ type: 'front_matter', rows: front.rows }, ...rest] : rest;
}

const FRONT_KEY = /^([\p{L}\p{N}_][\p{L}\p{N}_ .-]*?)\s*:(?:\s+(.*))?$/u;

/**
 * The front matter a document starts with: a `---` line, `name: value` lines (a value may run
 * on, indented or as a `- ` list) and a closing `---`. null when the start isn't that, so a
 * rule above a paragraph stays one.
 * @param {string[]} lines
 * @returns {{ rows: { name: string, value: string }[], end: number } | null}
 */
function read_front_matter(lines) {
    if (lines[0]?.trimEnd() !== '---') return null;
    const end = lines.findIndex((line, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(line));
    if (end < 0) return null;
    /** @type {{ name: string, first: string, more: string[] }[]} */
    const rows = [];
    for (const line of lines.slice(1, end)) {
        const key = line.match(FRONT_KEY);
        const row = rows.at(-1);
        if (key) rows.push({ name: key[1], first: (key[2] ?? '').trim(), more: [] });
        else if (!line.trim()) row?.more.push('');
        else if (line.startsWith('#')) continue;
        else if (row && /^(\s|-(\s|$))/.test(line)) row.more.push(line);
        else return null;
    }
    if (!rows.length) return null;
    return { rows: rows.map(r => ({ name: r.name, value: front_value(r.first, r.more) })), end: end + 1 };
}

/**
 * A front matter value as text: what follows its name, with the lines under it (a block after
 * `|` or `>`, a list, or more of the same value).
 * @param {string} first
 * @param {string[]} more
 */
function front_value(first, more) {
    while (more.length && !more[more.length - 1].trim()) more.pop();
    const indent = Math.min(...more.filter(l => l.trim()).map(lead));
    const inner = more.map(l => l.slice(indent));
    const fold = (/** @type {string[]} */ list) => list.join('\n').replace(/([^\n])\n(?=[^\n])/g, '$1 ');
    const block = first.match(/^([|>])[+-]?\d?$/);
    if (block) return block[1] === '|' ? inner.join('\n') : fold(inner);
    if (first) return unquote(fold([first, ...more.map(l => l.trim())]));
    const set = inner.filter(l => l.trim());
    if (set.every(l => /^-\s/.test(l))) return set.map(l => unquote(l.slice(1).trim())).join(', ');
    return inner.join('\n');
}

/** A quoted YAML value without its quotes; anything else as it is. */
function unquote(value) {
    if (/^"(?:[^"\\]|\\.)*"$/.test(value)) return value.slice(1, -1).replace(/\\(["\\])/g, '$1');
    if (/^'(?:[^']|'')*'$/.test(value)) return value.slice(1, -1).replace(/''/g, "'");
    return value;
}

/** A `[ref]: address "title"` line; not a footnote's (`[^1]:`). */
const DEFINITION =
    /^ {0,3}\[(?!\^)((?:[^[\]\\]|\\.)+)\]:[ \t]*(<[^<>]*>|[^\s<>]+)(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^()]*\)))?[ \t]*$/;
/** A fence's opening line, also one inside a quote or a list item. */
const ANY_FENCE = /^(?:\s|>|[-*+] |\d{1,9}[.)] )*(`{3,}(?=[^`]*$)|~{3,})/;

/** A reference's name as it's looked up: any case, any run of spaces one. */
const ref_name = (/** @type {string} */ name) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** An address without the angle brackets it may be written in. */
const bare_address = (/** @type {string} */ address) => address.replace(/^<(.*)>$/, '$1');

/**
 * A document's reference definitions, and its lines with theirs left empty. One can't
 * interrupt a paragraph, and nothing in a fenced block is one. The first of a name counts.
 * @param {string[]} lines
 */
function take_definitions(lines) {
    /** @type {Map<string, string>} */
    const refs = new Map();
    /** @type {string[]} */
    const body = [];
    /** @type {RegExp | null} the line closing the fence we're in */
    let closing = null;
    let free = true;
    for (const line of lines) {
        const found = !closing && free ? line.match(DEFINITION) : null;
        if (found) {
            const name = ref_name(found[1]);
            if (!refs.has(name)) refs.set(name, bare_address(found[2]));
            body.push('');
            continue;
        }
        body.push(line);
        if (closing) {
            free = closing.test(line);
            if (free) closing = null;
            continue;
        }
        const fence = line.match(ANY_FENCE);
        if (fence) closing = new RegExp(`^(?:\\s|>)*${fence[1][0]}{${fence[1].length},}\\s*$`);
        free = !fence && (!line.trim() || HEADING.test(line) || HR.test(line));
    }
    return { refs, body };
}

/** @param {Inline[]} list @returns {string} the words of some inlines, without their marks */
function plain_text(list) {
    return list
        .map(n => {
            if (n.type === 'text' || n.type === 'code') return n.text;
            if (n.type === 'image' || n.type === 'br' || (n.type === 'link' && n.image)) return '';
            return plain_text(n.children);
        })
        .join('');
}

/**
 * A heading's id, as GitHub makes it: its words in lower case, punctuation dropped, spaces to
 * hyphens, and `-1`, `-2` for one already taken.
 * @param {Inline[]} children
 * @param {Map<string, number>} taken
 */
function heading_id(children, taken) {
    const base = plain_text(children)
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
        .replace(/ /g, '-');
    let id = base;
    while (taken.has(id)) {
        const n = (taken.get(base) ?? 0) + 1;
        taken.set(base, n);
        id = `${base}-${n}`;
    }
    taken.set(id, 0);
    return id;
}

/** @param {string[]} lines @param {Doc} [doc] @returns {Block[]} */
function blocks(lines, doc) {
    /** @type {Block[]} */
    const out = [];
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        if (!line.trim()) {
            i++;
            continue;
        }
        const fence = line.match(FENCE);
        if (fence) {
            const mark = fence[1];
            const body = [];
            i++;
            while (i < lines.length && !new RegExp(`^ {0,3}${mark[0]}{${mark.length},}\\s*$`).test(lines[i])) {
                body.push(lines[i]);
                i++;
            }
            i++; // the closing fence (or the end: an unclosed fence runs to the end, as while streaming)
            out.push({ type: 'code', lang: fence[2] || '', text: body.join('\n') });
            continue;
        }
        const heading = line.match(HEADING);
        if (heading) {
            const children = parse_inline(heading[2], doc);
            const id = doc ? heading_id(children, doc.slugs) : '';
            out.push({ type: 'heading', level: heading[1].length, children, ...(id ? { id } : {}) });
            i++;
            continue;
        }
        if (HR.test(line)) {
            out.push({ type: 'hr' });
            i++;
            continue;
        }
        if (QUOTE.test(line)) {
            const body = [];
            while (i < lines.length && QUOTE.test(lines[i])) {
                body.push(/** @type {RegExpMatchArray} */ (lines[i].match(QUOTE))[1]);
                i++;
            }
            out.push({ type: 'quote', children: blocks(body, doc) });
            continue;
        }
        const item = line.match(ITEM);
        if (item) {
            const [list, next] = read_list(lines, i, doc);
            out.push(list);
            i = next;
            continue;
        }
        const table = read_table(lines, i, doc);
        if (table) {
            out.push(table[0]);
            i = table[1];
            continue;
        }
        // A paragraph: up to a blank line or the start of another block
        const body = [line];
        i++;
        while (i < lines.length && lines[i].trim() && !starts_block(lines, i)) {
            body.push(lines[i]);
            i++;
        }
        out.push({ type: 'paragraph', children: parse_inline(join_lines(body, Boolean(doc)), doc) });
    }
    return out;
}

/**
 * A paragraph's lines as one text for `parse_inline`, where a newline is a break: in a chat
 * message every line's end is one, in a `wrapped` document only a hard break's (two trailing
 * spaces, or a backslash that isn't itself escaped, which is dropped).
 * @param {string[]} lines
 * @param {boolean} wrapped
 */
function join_lines(lines, wrapped) {
    if (!wrapped) return lines.map(l => l.trim()).join('\n');
    return lines
        .map((line, n) => {
            const text = line.trim();
            if (n === lines.length - 1) return text;
            if (/(?<!\\)(\\\\)*\\$/.test(text)) return `${text.slice(0, -1)}\n`;
            return `${text}${/ {2}$/.test(line) ? '\n' : ' '}`;
        })
        .join('');
}

/** Whether line `i` starts a block other than a paragraph (a table's start takes two lines). */
function starts_block(lines, i) {
    const line = lines[i];
    return (
        FENCE.test(line) ||
        HEADING.test(line) ||
        HR.test(line) ||
        QUOTE.test(line) ||
        ITEM.test(line) ||
        table_align(lines, i) !== null
    );
}

/**
 * A table row's cells as raw text: split on unescaped pipes (`\|` becomes `|`; other escapes
 * are left for parse_inline), without the optional leading and trailing pipe. `pipes` is how
 * many unescaped pipes the row has.
 * @param {string} line
 * @returns {{ cells: string[], pipes: number }}
 */
function split_row(line) {
    const s = line.trim();
    const cells = [];
    let cell = '';
    let pipes = 0;
    let trailing = false;
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        trailing = false;
        if (c === '\\' && i + 1 < s.length) {
            cell += s[i + 1] === '|' ? '|' : c + s[i + 1];
            i++;
        } else if (c === '|') {
            pipes++;
            trailing = true;
            cells.push(cell);
            cell = '';
        } else cell += c;
    }
    if (!trailing) cells.push(cell);
    if (s.startsWith('|') && cells.length > 1) cells.shift();
    return { cells: cells.map(c => c.trim()), pipes };
}

const DELIMITER_CELL = /^:?-+:?$/;

/**
 * If line `i` is a table's header row (with a pipe) and the next line a delimiter row with as
 * many cells, each column's alignment; else null.
 * @returns {Align[] | null}
 */
function table_align(lines, i) {
    if (lines[i + 1] === undefined) return null;
    const header = split_row(lines[i]);
    const delimiter = split_row(lines[i + 1]);
    if (!header.pipes || !delimiter.pipes) return null;
    if (delimiter.cells.length !== header.cells.length) return null;
    if (!delimiter.cells.every(c => DELIMITER_CELL.test(c))) return null;
    return delimiter.cells.map(c => {
        const left = c.startsWith(':');
        const right = c.endsWith(':');
        return left && right ? 'center' : right ? 'right' : left ? 'left' : null;
    });
}

/**
 * A table starting at line `i`, or null when it isn't one. Its rows run to a blank line or the
 * start of another block (so a table cut off while streaming shows the rows that came), each
 * padded or cut to the header's width. Returns the table and the line after it.
 * @returns {[Block, number] | null}
 */
function read_table(lines, i, doc) {
    const align = table_align(lines, i);
    if (!align) return null;
    const width = align.length;
    /** @param {string} line @returns {Inline[][]} */
    const row = line => {
        const cells = split_row(line).cells.slice(0, width);
        while (cells.length < width) cells.push('');
        return cells.map(c => parse_inline(c, doc));
    };
    const head = row(lines[i]);
    i += 2;
    const rows = [];
    while (i < lines.length && lines[i].trim() && !starts_block(lines, i)) {
        rows.push(row(lines[i]));
        i++;
    }
    return [{ type: 'table', align, head, rows }, i];
}

/**
 * A list starting at line `i`: its items, each the lines indented under it read as blocks
 * (so a deeper item starts a nested list). Returns the list and the line after it.
 * @returns {[Block, number]}
 */
function read_list(lines, i, doc) {
    const first = /** @type {RegExpMatchArray} */ (lines[i].match(ITEM));
    const indent = first[1].length;
    const ordered = /\d/.test(first[2]);
    /** @type {Block[][]} */
    const items = [];
    let body = /** @type {string[] | null} */ (null);
    /** @type {(boolean | null)[]} each item's box: ticked, empty or none (a document's) */
    const checked = [];
    const close = () => {
        if (!body) return;
        const task = doc ? body[0].match(TASK) : null;
        if (task) body[0] = body[0].slice(task[0].length);
        checked.push(task ? task[1] !== ' ' : null);
        items.push(blocks(body, doc));
    };
    while (i < lines.length) {
        const line = lines[i];
        const m = line.match(ITEM);
        if (m && m[1].length === indent && /\d/.test(m[2]) === ordered) {
            close();
            body = [m[3]];
            i++;
            continue;
        }
        if (!line.trim()) {
            // A blank line ends the list unless the next line is still part of it
            const next = lines[i + 1];
            if (next === undefined || (lead(next) <= indent && next.match(ITEM)?.[1].length !== indent)) break;
            body?.push('');
            i++;
            continue;
        }
        if (lead(line) > indent) {
            // A nested item or a continuation, relative to this item
            body?.push(line.slice(Math.min(lead(line), indent + 2)));
            i++;
            continue;
        }
        if (m || starts_block(lines, i)) break;
        // A lazy continuation of the item's text
        body?.push(line.trimStart());
        i++;
    }
    close();
    const start = ordered ? parseInt(first[2], 10) : 1;
    const boxes = checked.some(c => c !== null) ? { checked } : {};
    return [{ type: 'list', ordered, start, items, ...boxes }, i];
}

const TASK = /^\[([ xX])\](?:\s+|$)/;

const lead = line => line.length - line.trimStart().length;

/**
 * One line's (or paragraph's) inline Markdown → inlines. A newline is a line break (a
 * document's wrapped lines are joined before they get here). Unmatched markers stay as text.
 * @param {string} text
 * @param {Doc} [doc] a document's, for its images and reference links
 * @returns {Inline[]}
 */
export function parse_inline(text, doc) {
    /** @type {Inline[]} */
    const out = [];
    let plain = '';
    const flush = () => {
        if (plain) out.push({ type: 'text', text: plain });
        plain = '';
    };
    let i = 0;
    while (i < text.length) {
        const c = text[i];
        if (c === '\\' && i + 1 < text.length && /[\\`*_~[\]()#>!-]/.test(text[i + 1])) {
            plain += text[i + 1];
            i += 2;
            continue;
        }
        if (c === '\n') {
            flush();
            out.push({ type: 'br' });
            i++;
            continue;
        }
        if (c === '`') {
            const ticks = text.slice(i).match(/^`+/)[0];
            const end = text.indexOf(ticks, i + ticks.length);
            if (end > 0) {
                flush();
                out.push({ type: 'code', text: text.slice(i + ticks.length, end).replace(/^ (.+) $/, '$1') });
                i = end + ticks.length;
                continue;
            }
        }
        if (doc && (c === '[' || (c === '!' && text[i + 1] === '['))) {
            const picture = c === '!';
            const found = read_reference(text, picture ? i + 1 : i, doc.refs);
            if (found && (picture || found.label)) {
                flush();
                out.push(...(picture ? image_inlines(found, doc) : link_inlines(found, doc)));
                i = found.end;
                continue;
            }
        }
        if (!doc && c === '[') {
            const link = text.slice(i).match(/^\[([^\]]+)\]\(([^)\s]+)\)/);
            if (link) {
                flush();
                const href = safe_href(link[2]);
                const children = parse_inline(link[1]);
                if (href) out.push({ type: 'link', href, children });
                else out.push(...children);
                i += link[0].length;
                continue;
            }
        }
        // A scheme with no address after it (`https://<host>`, "the http:// prefix") stays text
        const bare = c === 'h' && !/[\w/]$/.test(plain) ? text.slice(i).match(/^https?:\/\/[^\s<>()]+/) : null;
        const url = bare?.[0].replace(/[.,;:!?'"]+$/, '');
        if (url && !url.endsWith('//')) {
            flush();
            // `auto`: a bare address, not a Markdown link (#226: a ticket's address may link its page)
            out.push({ type: 'link', href: url, children: [{ type: 'text', text: url }], auto: true });
            i += url.length;
            continue;
        }
        const pair = text.slice(i, i + 2);
        if (pair === '**' || pair === '__' || pair === '~~') {
            const end = text.indexOf(pair, i + 2);
            if (end > i + 2) {
                flush();
                out.push({ type: pair === '~~' ? 'del' : 'strong', children: parse_inline(text.slice(i + 2, end), doc) });
                i = end + 2;
                continue;
            }
        }
        if (c === '*' || c === '_') {
            // An underscore inside a word (snake_case) isn't emphasis
            const inside = c === '_' && /\w$/.test(plain);
            const end = text.indexOf(c, i + 1);
            if (!inside && end > i + 1 && text[i + 1] !== ' ' && text[end - 1] !== ' ' && !(c === '_' && /\w/.test(text[end + 1] || ''))) {
                flush();
                out.push({ type: 'em', children: parse_inline(text.slice(i + 1, end), doc) });
                i = end + 1;
                continue;
            }
        }
        plain += c;
        i++;
    }
    flush();
    return out;
}

/** Where the `]` closing the `[` at `open` is, past nested pairs, escapes and code; else -1. */
function closing_bracket(text, open) {
    let depth = 0;
    for (let i = open; i < text.length; i++) {
        const c = text[i];
        if (c === '\\') i++;
        else if (c === '`') {
            const ticks = text.slice(i).match(/^`+/)[0];
            const end = text.indexOf(ticks, i + ticks.length);
            i = (end > 0 ? end : i) + ticks.length - 1;
        } else if (c === '[') depth++;
        else if (c === ']' && --depth === 0) return i;
    }
    return -1;
}

/** `(address "title")`: the address may be in `<>`, or hold balanced brackets. */
const DESTINATION =
    /^\(\s*(<[^<>\n]*>|[^()\s]*(?:\([^()\s]*\)[^()\s]*)*)(?:\s+(?:"[^"]*"|'[^']*'|\([^()]*\)))?\s*\)/;

/**
 * A document's link or image whose `[` is at `open`: `[text](address)`, or by reference
 * `[text][ref]`, `[text][]` or `[ref]` alone. null when it's none of them.
 * @param {string} text
 * @param {number} open
 * @param {Map<string, string>} refs
 * @returns {{ label: string, href: string, end: number } | null}
 */
function read_reference(text, open, refs) {
    const close = closing_bracket(text, open);
    if (close < 0) return null;
    const label = text.slice(open + 1, close);
    const rest = text.slice(close + 1);
    const inline = rest.match(DESTINATION);
    if (inline && inline[1]) return { label, href: bare_address(inline[1]), end: close + 1 + inline[0].length };
    const named = rest.match(/^\[((?:[^[\]\\]|\\.)*)\]/);
    const href = refs.get(ref_name(named?.[1] || label));
    if (href === undefined) return null;
    return { label, href, end: close + 1 + (named?.[0].length ?? 0) };
}

/** A link's text without links of its own (one can't hold another). @returns {Inline[]} */
function unlinked(/** @type {Inline[]} */ list) {
    return list.flatMap(n => {
        if (n.type === 'link') return unlinked(n.children);
        if (n.type === 'strong' || n.type === 'em' || n.type === 'del') {
            return [{ ...n, children: unlinked(n.children) }];
        }
        return [n];
    });
}

/** @param {{ label: string, href: string }} found @param {Doc} doc @returns {Inline[]} */
function link_inlines({ label, href }, doc) {
    const children = unlinked(parse_inline(label, doc));
    const remote = safe_href(href);
    if (remote) return [{ type: 'link', href: remote, children }];
    const local = doc.resolve(href);
    return local ? [{ type: 'link', href: local, children, local: true }] : children;
}

/**
 * An image: one on another site is a link with its alt text, so opening a document contacts
 * nothing else; one the repo doesn't have is only its alt text.
 * @param {{ label: string, href: string }} found
 * @param {Doc} doc
 * @returns {Inline[]}
 */
function image_inlines({ label, href }, doc) {
    const alt = plain_text(parse_inline(label, doc));
    const remote = /^https?:/i.test(href) ? safe_href(href) : null;
    if (remote) return [{ type: 'link', href: remote, children: [{ type: 'text', text: alt || remote }], image: true }];
    const src = doc.image(href);
    if (src) return [{ type: 'image', src, alt }];
    return alt ? [{ type: 'text', text: alt }] : [];
}
