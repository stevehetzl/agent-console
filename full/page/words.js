// What's in the message box: a ticket or file being typed, and the tickets it names. No DOM: the runner
// uses it too. Tested in test/full-find.test.mjs.

/**
 * The `#ticket` or `@file` being typed at the caret: the sign at a word's start, and what follows it. Null
 * inside a word (`a#b`, an email address) and for a heading (`# `).
 * @returns {{ sign: string, words: string, start: number, end: number } | null}
 */
export function word_at(text, caret) {
    const found = /(?:^|[\s([])([#@])([^\s#@]{0,200})$/.exec(text.slice(0, caret));
    if (!found) return null;
    const rest = /^\S*/.exec(text.slice(caret))[0];
    if (/[#@]/.test(rest)) return null;
    return { sign: found[1], words: found[2], start: caret - found[2].length - 1, end: caret + rest.length };
}

/** The text with `put` in that word's place, and where the caret goes. `more`: the word isn't finished. */
export function put_in(text, { start, end }, put, more = false) {
    const after = text.slice(end);
    const space = more || /^\s/.test(after) ? '' : ' ';
    return { text: text.slice(0, start) + put + space + after, caret: start + put.length + (more ? 0 : 1) };
}

/** The text without that word, nor the space it leaves over, and where the caret goes. */
export function take_out(text, { start, end }) {
    const before = text.slice(0, start);
    const after = text.slice(end);
    return { text: before + (/(^|\s)$/.test(before) ? after.replace(/^ /, '') : after), caret: start };
}

/**
 * What an `@` finds: first the projects to add (`names`, those not ticked yet), then what the mini `found`. Its own row for
 * such a project, which goes on to its files, is left out: once ticked, or typed as `@name/`, it has them.
 */
export function with_projects(found, words, names) {
    const wanted = words.toLowerCase();
    const at = name => name.toLowerCase().indexOf(wanted);
    const fits = names.filter(name => at(name) >= 0).sort((a, b) => (at(a) > 0) - (at(b) > 0));
    return [...fits.map(name => ({ project: name, label: name, about: 'add project' })), ...found.filter(f => !f.more || !fits.some(name => f.put === `@${name}/`))];
}

const REF = /(?<![\w./#-])([a-z0-9][a-z0-9-]*\/[\w.-]+)#([1-9]\d{0,9})(?![\w#])/gi;
const LINK = /\bgithub\.com\/([a-z0-9][a-z0-9-]*\/[\w.-]+)\/(?:issues|pull)\/([1-9]\d{0,9})(?!\d)/gi;
/** The tickets a text names in full (`owner/name#12`) or links to, each once, in lower case. */
export const tickets_in = text => [...new Set([...text.matchAll(REF), ...text.matchAll(LINK)].map(([, repo, n]) => `${repo}#${n}`.toLowerCase()))];
