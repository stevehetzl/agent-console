// The chats of the read-only chat that came before this one (`bridge/`), to read back (full/README.md). Nothing
// here writes: its files are the owner's history. Tested in test/full-old.test.mjs.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { tickets_in } from '../page/words.js';

const list_of = value => (Array.isArray(value) ? value : []);
/** The issues Claude drafted, as JSON at the end of a reply: shown as text instead. */
const DRAFTS = /`{3,}issue-drafts\s*\n[\s\S]*?(?:(?<=\n)[ \t]*`{3,}[ \t\r]*(?![^\n])|(?![\s\S]))/g;
const as_text = d => `**Draft for ${d.repo}: ${d.title}**\n\n${d.body}`;

/** The page's items for one turn. `at`: its place in the chat. */
function read_turn({ role, text = '', tools, drafts, error, images, files }, at) {
    if (role === 'you') {
        const sent = [...list_of(files), ...(images ? [`${images} picture${images === 1 ? '' : 's'}`] : [])];
        return [{ kind: 'you', text }, ...(sent.length ? [{ kind: 'note', text: `Sent with it, not kept: ${sent.join(', ')}` }] : [])];
    }
    const drafted = list_of(drafts);
    const words = [drafted.length ? text.replace(DRAFTS, '').trim() : text, ...drafted.map(as_text)].filter(w => w.trim());
    return [
        ...list_of(tools).map((tool, i) => {
            const [, name, about] = /^([^\s:]*):?\s*([\s\S]*)$/.exec(tool);
            return { kind: 'tool', id: `${at}-${i}`, name, about };
        }),
        ...words.map(w => ({ kind: 'text', text: w })),
        ...(error ? [{ kind: 'note', failed: error !== 'Stopped.', text: error }] : [])
    ];
}

/** `folder`: where they are, one JSON file each. */
export function old_chats(folder) {
    /** Those read already, by file name, until the file changes: `{ changed, chat }`. */
    let known = new Map();
    function read(name) {
        const file = path.join(folder, name);
        try {
            const changed = statSync(file).mtimeMs;
            if (known.get(name)?.changed === changed) return known.get(name);
            const chat = JSON.parse(readFileSync(file, 'utf8'));
            const at = Date.parse(chat.updated_at);
            const whole = typeof chat.id === 'string' && Array.isArray(chat.turns) && at;
            return { changed, chat: whole ? { ...chat, at } : null };
        } catch {
            return { chat: null };
        }
    }
    function all() {
        let names = [];
        try {
            names = readdirSync(folder).filter(n => n.endsWith('.json'));
        } catch {
            // There never was an old chat here
        }
        known = new Map(names.map(n => [n, read(n)]));
        return [...known.values()].flatMap(k => k.chat ?? []);
    }
    return {
        /** As the runner lists its own, and `old`. */
        list: () =>
            all().map(({ id, title, at, turns, created_tickets }) => ({
                id,
                title: title || 'Untitled',
                at,
                folder: null,
                tickets: [
                    ...new Set([...turns.filter(t => t.role === 'you').flatMap(t => tickets_in(t.text ?? '')), ...list_of(created_tickets).map(t => t.toLowerCase())])
                ],
                projects: [],
                working: false,
                waiting: false,
                old: true
            })),
        /** All that was said in one, or null when it isn't one of these. */
        items: id => all().find(c => c.id === id)?.turns.flatMap(read_turn) ?? null
    };
}
