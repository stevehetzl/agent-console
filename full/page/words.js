// What's in the message box: a ticket, file or command being typed, and the tickets it names. No DOM: the runner
// uses it too. Tested in test/full-find.test.mjs.

/**
 * The `#ticket`, `@file` or `/command` being typed at the caret: the sign at a word's start, and what follows it. Null
 * inside a word (`a#b`, an email address) and for a heading (`# `). A command only counts as the message's first word. It ends at the
 * caret, as what follows may be text that was there before, such as the ticket a new chat starts with.
 * @returns {{ sign: string, words: string, start: number, end: number } | null}
 */
export function word_at(text, caret) {
    if (/^\/[^\s/]{0,200}$/.test(text.slice(0, caret))) return { sign: '/', words: text.slice(1, caret), start: 0, end: caret };
    const found = /(?:^|[\s([])([#@])([^\s#@]{0,200})$/.exec(text.slice(0, caret));
    if (!found) return null;
    const rest = /^\S*/.exec(text.slice(caret))[0];
    if (/[#@]/.test(rest)) return null;
    return { sign: found[1], words: found[2], start: caret - found[2].length - 1, end: caret + rest.length };
}

/** The text with `put` in that word's place, and where the caret goes. `more`: the word isn't finished. What follows the caret goes too only if it's the rest of `put`'s own start. */
export function put_in(text, { start, end }, put, more = false) {
    const rest = /^\S*/.exec(text.slice(end))[0];
    const after = text.slice(put.startsWith(text.slice(start, end) + rest) ? end + rest.length : end);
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

// In a ticket's Chats (`?ticket=` in the address). `ticket` is in lower case, as `tickets_in` gives it.

/** The chats about `ticket`, in their order; all of them without one. */
export const chats_about = (chats, ticket) => (ticket ? chats.filter(c => c.tickets.includes(ticket)) : chats);

/** A new chat's first message, with the ticket's name put in if it isn't there: a chat is linked by what its messages name. A command stays first. */
export function with_ticket(text, name) {
    if (tickets_in(text).includes(name.toLowerCase())) return text;
    return (text.startsWith('/') ? `${text.trimEnd()} ${name}` : `${name} ${text}`).trim();
}

/** Of a ticket's chats, how many open by themselves. The rest are under the clock. */
const MAX_OPEN = 4;
/**
 * The ids of `ticket`'s chats to have as tabs, newest first: on a first look (`before` null) the newest few, later only those
 * that weren't about it `before`. Some may be open already: they count, or each reload would open older ones.
 */
export function theirs_to_open(chats, ticket, before) {
    const had = new Set(chats_about(before ?? [], ticket).map(c => c.id));
    return chats_about(chats, ticket).filter(c => !c.old && !had.has(c.id)).slice(0, MAX_OPEN).map(c => c.id);
}
