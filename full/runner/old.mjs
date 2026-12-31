// The chats of the read-only chat that came before this one (`bridge/`), to read back (full/README.md). Nothing
// here writes: its files are the owner's history. Tested in test/full-old.test.mjs.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { tickets_in } from '../page/words.js';

const list_of = value => (Array.isArray(value) ? value : []);
/** The issues Claude drafted, as JSON at the end of a reply: shown as text instead. */
const DRAFTS = /`{3,}issue-drafts\s*\n[\s\S]*?(?:(?<=\n)[ \t]*`{3,}[ \t\r]*(?![^\n])|(?![\s\S]))/g;
const as_text = d => `**Draft${d.repo ? ` for ${d.repo}` : ''}: ${d.title || 'Untitled'}**\n\n${d.body ?? ''}`;

const strings = value => list_of(value).filter(v => typeof v === 'string');
/** The page's items for one turn. `at`: its place in the chat. */
function read_turn(turn, at) {
    const { role, tools, drafts, error, images, files } = turn ?? {};
    const text = String(turn?.text ?? '');
    if (role === 'you') {
        const sent = [...strings(files), ...(images ? [`${images} picture${images === 1 ? '' : 's'}`] : [])];
        return [{ kind: 'you', text }, ...(sent.length ? [{ kind: 'note', text: `Sent with it, not kept: ${sent.join(', ')}` }] : [])];
    }
    const drafted = list_of(drafts).filter(Boolean);
    const words = [drafted.length ? text.replace(DRAFTS, '').trim() : text, ...drafted.map(as_text)].filter(w => w.trim());
    return [
        ...strings(tools).map((tool, i) => {
            const [, name, about] = /^([^\s:]*):?\s*([\s\S]*)$/.exec(tool);
            return { kind: 'tool', id: `${at}-${i}`, name, about };
        }),
        ...words.map(w => ({ kind: 'text', text: w })),
        ...(error ? [{ kind: 'note', failed: error !== 'Stopped.', text: String(error) }] : [])
    ];
}

/** What's kept of one: `{ row, items }`, its row as the runner lists its own, and `old`. */
function as_listed({ id, title, turns, created_tickets }, at) {
    const said = turns.filter(t => t?.role === 'you').flatMap(t => tickets_in(String(t.text ?? '')));
    const tickets = [...new Set([...said, ...strings(created_tickets).map(t => t.toLowerCase())])];
    const row = { id, title: String(title || 'Untitled'), at, folder: null, tickets, projects: [], working: false, waiting: false, old: true };
    return { row, items: turns.flatMap(read_turn) };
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
            return { changed, chat: whole ? as_listed(chat, at) : null };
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
        list: () => all().map(c => c.row),
        /** All that was said in one, or null when it isn't one of these. */
        items: id => all().find(c => c.row.id === id)?.items ?? null
    };
}
