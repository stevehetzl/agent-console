// Reading and changing a `.env` file by its names (full/README.md): only a value that changes is written, and every other byte stays.
// Pure, tested in test/full-edit.test.mjs. No error here may hold a value: Claude and the log could get it.

const NAME = '[A-Za-z_][\\w.-]*';
const START = new RegExp(`\\uFEFF?[ \\t]*(?:export[ \\t]+)?(${NAME})[ \\t]*=`, 'y');
const WHOLE_NAME = new RegExp(`^${NAME}$`);

/** Whether a file is read by its names: `.env`, `.env.local`, `stripe.env`. */
export const is_env = name => /^\.env(\..+)?$|\.env$/i.test(name);
export const is_name = name => typeof name === 'string' && name.length <= 200 && WHOLE_NAME.test(name);

/** Where a quoted value ends, or -1 when it never does, or when more than a comment follows. */
function closing(text, from, quote) {
    for (let i = from; i < text.length; i++) {
        if (quote === '"' && text[i] === '\\') i++;
        else if (text[i] === quote) return /^[ \t]*(#.*)?\r?$/.test(text.slice(i + 1, line_end(text, i))) ? i : -1;
    }
    return -1;
}
const line_end = (text, from) => {
    const at = text.indexOf('\n', from);
    return at < 0 ? text.length : at;
};

/** Every `NAME=value` in order: `{ name, value, quote, start, end }`, the last two around the value and its quotes. */
function entries(text) {
    const found = [];
    for (let at = 0; at < text.length; ) {
        START.lastIndex = at;
        const m = START.exec(text);
        const end = line_end(text, at);
        at = end + 1;
        if (!m) continue;
        const after = START.lastIndex;
        const start = after + /^[ \t]*/.exec(text.slice(after, end))[0].length;
        const quote = text[start];
        const close = quote === '"' || quote === "'" || quote === '`' ? closing(text, start + 1, quote) : -1;
        if (close >= 0) {
            found.push({ name: m[1], value: text.slice(start + 1, close), quote, start, end: close + 1 });
            // Its lines are no names, whatever they look like
            at = line_end(text, close) + 1;
            continue;
        }
        const rest = text.slice(start, end).replace(/\r$/, '');
        // Nothing but a comment: the value goes before the space
        if (start > after && rest.startsWith('#')) found.push({ name: m[1], value: '', quote: '', start: after, end: after });
        else {
            const value = rest.replace(/[ \t]+#.*$/, '').trimEnd();
            found.push({ name: m[1], value, quote: '', start, end: start + value.length });
        }
    }
    return found;
}

/** The names and their values, as a Map. Of a name that's there twice the last counts, as for what reads the file. */
export const read_env = text => new Map(entries(text).map(e => [e.name, e.value]));

/** A value as it's written: in the quotes it had where they still fit. */
function quoted(name, value, was) {
    const plain = !/[\s'"`#$\\&;|<>()]/.test(value);
    const literal = !/["\\$`]/.test(value);
    // In double quotes a `\` or `$` means something: only where the old value had one is it meant
    const fits = { '': plain, "'": !value.includes("'"), '"': literal || (!/(^|[^\\])"/.test(value) && /[\\$`]/.test(was?.value ?? '')), '`': false };
    const quote = [was?.quote ?? '', '', "'", '"'].find(q => fits[q]);
    if (quote === undefined) throw new Error(`The value of ${name} has both kinds of quotes, so it can’t be written safely here.`);
    return quote + value + quote;
}

/** The text with `changes` (names to values) made, and which names changed and were added. New ones go at the end. */
export function change_env(text, changes) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const last = new Map(entries(text).map(e => [e.name, e]));
    const [changed, added, edits] = [[], [], []];
    let tail = '';
    const want = new Map();
    for (const [name, given] of Object.entries(changes)) {
        if (!is_name(name)) throw new Error('That isn’t a name for a value.');
        if (typeof given !== 'string' || /[^\P{Cc}\t\r\n]/u.test(given)) throw new Error(`The value of ${name} has a character that can’t be written.`);
        // What's pasted often brings a line end along
        const value = given.trim().replace(/\r?\n/g, eol);
        const was = last.get(name);
        want.set(name, value);
        if (was?.value === value) continue;
        (was ? changed : added).push(name);
        if (was) edits.push({ ...was, text: quoted(name, value, was) });
        else tail += `${name}=${quoted(name, value)}${eol}`;
    }
    let out = text;
    for (const e of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
    if (tail && out && !out.endsWith('\n')) out += eol;
    out += tail;
    // Read back before it's written: these names have these values, and no other changed
    const [before, after] = [read_env(text), read_env(out)];
    for (const name of new Set([...before.keys(), ...after.keys(), ...want.keys()])) {
        if (after.get(name) !== (want.has(name) ? want.get(name) : before.get(name))) throw new Error(`${name} can’t be changed safely here.`);
    }
    return { text: out, changed, added };
}
