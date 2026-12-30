// Colours for code. The gate has no dependencies, so this knows only comments, strings, numbers and
// each family's words. `tokens` is pure (test/full-page.test.mjs): the pieces always join up to the code given.

const words = text => new Set(text.split(' '));
const C = {
    comment: String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`,
    words: words(
        'abstract any as async await boolean break case catch char class const continue def default delete do double else enum export extends false final finally float fn for from func function go if impl implements import in instanceof int interface let long match mod mut namespace new nil null number of package private protected pub public readonly return self static string struct super switch this throw true try type typeof undefined use var void while with yield'
    )
};
const HASH = {
    comment: String.raw`(?<![^\s;|&()<>])#[^\n]*`,
    words: words(
        'and as assert async await break case class continue def del do done echo elif else end esac except export exit false fi finally for from function if import in is lambda local None not or pass raise return set source then true True False try unset until while with yield'
    )
};
const SQL = {
    comment: String.raw`--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`,
    any_case: true,
    words: words(
        'add all alter and as asc between by case create cross delete desc distinct drop else end exists from group having in index inner insert into is join key left like limit not null on or order outer primary references right select set table then union unique update values view when where with'
    )
};
const FAMILIES = [
    [C, 'c cc cpp cs css go java javascript js json jsonc jsx kotlin kt luau lua mjs cjs php rs rust scss swift ts tsx typescript'],
    [HASH, 'bash dockerfile ini make py python rb ruby sh shell toml yaml yml zsh console'],
    [SQL, 'sql']
];
const LANGS = new Map(FAMILIES.flatMap(([family, names]) => names.split(' ').map(n => [n, family])));
/** Past this it's left plain: it's drawn again with each piece of a reply. */
const MAX = 40_000;

/** Pieces of code: a string, or `{ kind, text }`. */
export function tokens(code, lang = '') {
    const name = lang.toLowerCase();
    if (code.length > MAX) return [code];
    if (name === 'diff' || name === 'patch') {
        return code
            .split(/(?<=\n)/)
            .map(line => (line[0] === '+' ? { kind: 'added', text: line } : line[0] === '-' ? { kind: 'removed', text: line } : line));
    }
    const family = LANGS.get(name);
    if (!family) return [code];
    // A string that isn't closed ends with its line: looked for again from each quote, it would take too long.
    // Last, an escape outside a string is taken whole, so an escaped quote starts none.
    const rule = new RegExp(
        `(${family.comment})|("(?:\\\\[^]?|[^"\\\\\\n])*(?:"|(?=\\n)|$)|'(?:\\\\[^]?|[^'\\\\\\n])*(?:'|(?=\\n)|$)|\`(?:\\\\[^]?|[^\`\\\\])*(?:\`|$))|(\\b\\d[\\w.]*)|([A-Za-z_$][\\w$]*)|\\\\.`,
        'g'
    );
    const out = [];
    const plain = text => {
        if (!text) return;
        if (typeof out.at(-1) === 'string') out.push(out.pop() + text);
        else out.push(text);
    };
    let at = 0;
    for (const m of code.matchAll(rule)) {
        plain(code.slice(at, m.index));
        at = m.index + m[0].length;
        const kind = m[1] ? 'comment' : m[2] ? 'string' : m[3] ? 'number' : m[4] && family.words.has(family.any_case ? m[4].toLowerCase() : m[4]) ? 'keyword' : null;
        if (kind) out.push({ kind, text: m[0] });
        else plain(m[0]);
    }
    plain(code.slice(at));
    return out;
}
