// Markdown as a highlight.js grammar, for the Library's Raw view and `markdown` code blocks
// (#325, lib/highlight.mjs). Not the package's own: there any `_` or `*`, such as the ones in
// `work_items` or `*.md`, starts italics that run over the headings below, and some text (many
// `[a](` in a row) takes minutes. Here emphasis follows Markdown's rules about the words and
// spaces around it, and every pattern stops at the next mark of its own kind, so time grows
// with the text's length. It only colours: nothing is added to or taken from the text.

/** What may follow in a run of text that wraps: a newline, but not into a blank line. */
const WRAP = String.raw`\n(?![ \t\r]*\n)`;

/** A link's label: it may hold one pair of brackets and wrap. */
const LABEL = new RegExp(String.raw`(?:[^[\]\n]|\[[^[\]\n]*\]|${WRAP})+`);

/** A link's address, which may hold one pair of brackets. */
const ADDRESS = /(?:[^()\n]|\([^()\n]*\))*/;

/** A highlight.js `LanguageFn`. @returns {import('highlight.js').Language} */
export function markdown_grammar() {
    // The `---` block a document may start with; only one that's closed
    const front_matter = {
        begin: /(?<![\s\S])---[ \t\r]*$(?=[\s\S]*?\n(?:---|\.\.\.)[ \t\r]*$)/,
        end: /^(?:---|\.\.\.)[ \t\r]*$/,
        beginScope: 'meta',
        endScope: 'meta',
        contains: [{ scope: 'attr', match: /^\w[^:\n]*(?=:(?:\s|$))/ }]
    };
    // Closed by a fence of the same mark, at least as long; else it runs to the end
    const fence = {
        scope: 'code',
        begin: /^[ \t]*(`{3,}(?=[^`\n]*$)|~{3,})/,
        end: /^[ \t]*(`{3,}|~{3,})[ \t\r]*$/,
        /** @type {import('highlight.js').ModeCallback} */
        'on:begin': (match, response) => {
            response.data.mark = match[1];
        },
        /** @type {import('highlight.js').ModeCallback} */
        'on:end': (match, response) => {
            if (!match[1].startsWith(response.data.mark)) response.ignoreMatch();
        }
    };
    const code = {
        scope: 'code',
        match: new RegExp(String.raw`(?<!\`)(\`{1,2})(?!\`)(?:(?!\`)[^\n]|${WRAP})+\1(?!\`)`)
    };
    const comment = { scope: 'comment', begin: /<!--/, end: /-->/ };
    const escaped = { match: /\\[\\`*_~[\]()#<>!|-]/ };
    const link = {
        match: [/\[/, LABEL, /\]\(/, ADDRESS, /\)/],
        scope: { 2: 'string', 4: 'link' }
    };
    const reference = {
        match: [/\[/, LABEL, /\]\[/, /[^[\]\n]*/, /\]/],
        scope: { 2: 'string', 4: 'symbol' }
    };
    const definition = {
        match: [/^ {0,3}\[/, /[^[\]\n]+/, /\]:[ \t]*/, /\S+/],
        scope: { 2: 'symbol', 4: 'link' }
    };
    // No `*`: the bold around a bare address has to close
    const url = { scope: 'link', match: /https?:\/\/[^\s<>()[\]`*]+/ };
    const tag = { scope: 'tag', match: /<\/?[A-Za-z][^<>\n]*>/ };
    const inline = [escaped, code, comment, link, reference, url, tag];

    // `begin` looks ahead for the closing mark: highlight.js tests `end` without what's before
    // it, so no lookbehind there
    const strong = {
        scope: 'strong',
        variants: [
            {
                begin: new RegExp(String.raw`\*\*(?=[^\s*](?:[^*\n]|\*(?!\*)|${WRAP})*?(?<=\S)\*\*)`),
                end: /\*\*/
            },
            {
                begin: new RegExp(String.raw`(?<!\w)__(?=[^\s_](?:[^_\n]|_(?!_)|${WRAP})*?(?<=\S)__(?!\w))`),
                end: /__(?!\w)/
            }
        ],
        contains: inline
    };
    const emphasis = {
        scope: 'emphasis',
        variants: [
            { match: new RegExp(String.raw`(?<![\w*])\*(?![\s*])(?:[^*\n]|${WRAP})+(?<!\s)\*(?![\w*])`) },
            {
                match: new RegExp(
                    String.raw`(?<!\w)_(?![\s_])(?:[^_\n]|(?<=\w)_(?=\w)|${WRAP})+(?<!\s)_(?!\w)`
                )
            }
        ]
    };

    return {
        name: 'Markdown',
        contains: [
            front_matter,
            fence,
            { scope: 'section', match: /^ {0,3}#{1,6}(?:[ \t][^\n]*)?$/ },
            // A heading underlined with = or -
            {
                scope: 'section',
                match: /^(?![ \t]*(?:[-*+>|#`~]|\d{1,9}[.)]))[ \t]{0,3}[^\s|][^\n]*\n {0,3}(?:=+|-{2,})[ \t\r]*$/
            },
            // A rule, before the list mark it may look like
            { scope: 'bullet', match: /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t\r]*$/ },
            { scope: 'bullet', match: /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?=[ \t])/ },
            { scope: 'quote', match: /^ {0,3}>[^\n]*/ },
            definition,
            ...inline,
            strong,
            emphasis
        ]
    };
}
