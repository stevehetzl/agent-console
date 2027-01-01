// Claude's way to have the owner edit a file in the chat (full/README.md): its tool makes a card, and the gate does the rest. Nothing of the
// file goes through here. Without the Agent SDK, which server.mjs adds. Tested in test/full-edit.test.mjs.

import { execFile } from 'node:child_process';
import path from 'node:path';
import { is_name } from '../env-file.mjs';
import { SERVER } from './show.mjs';

/** The tool as Claude Code names it: server.mjs makes it. */
export const TOOL = 'ask_for_edit';
export const EDIT = `mcp__${SERVER}__${TOOL}`;
export const MAX_NAMES = 20;
export const MAX_NOTE = 1000;
export const ABOUT =
    'Asks the owner to edit a text file on this Mac themselves, on a card in the chat they are reading that opens it beside the chat. Use it when a file needs a value ' +
    'only they have, such as a key in `.env.local`, in place of asking for it in the chat or sending them to a terminal. A `.env` file shows as its names, with the ' +
    'values hidden; the ones you name come first, also when they aren’t in the file yet. The file has to exist, in one of the projects or their secrets folder: where it has an original ' +
    'there, both are saved. Production files are refused. Say in `note` where they get each value. It only makes the card: end your turn or go on with other work, and a message tells you ' +
    'once they’ve saved, with the names that changed and never the values. Don’t then print the values or read them into the chat. Call it yourself, not from a subagent: its card isn’t shown.';

const LEAD = 'The owner has a card for it. They haven’t saved yet: a message says when they do.\n';

const git = (cwd, args) => new Promise(done => execFile('git', ['-C', cwd, ...args], { timeout: 10_000 }, e => done(e ? (e.code ?? 'failed') : 0)));
/** Whether git leaves a file out, so that a value in it can't be committed. */
export const is_ignored = async where => (await git(path.dirname(where), ['check-ignore', '-q', where])) === 0;

/** Makes the card, and returns what Claude is told, which `read_edit` reads. `edits`: edits.mjs's. */
export async function ask_for_edit({ path: where, names = [], line, note = '' }, edits, ignored = is_ignored) {
    if (names.length > MAX_NAMES || !names.every(is_name)) throw new Error(`at most ${MAX_NAMES} names, each as in NAME=value`);
    const { id, file, env, copy } = await edits.add(where);
    if (names.length && !env) throw new Error('names are for a .env file: give a line');
    if (env && copy && !(await ignored(copy))) throw new Error('git doesn’t ignore that file, so a value in it could be committed: see to that first');
    return LEAD + JSON.stringify({ id, file, names: [...new Set(names)], line: env ? null : (line ?? null), note: note.trim().slice(0, MAX_NOTE) });
}

/** The card a tool's result made, or null. Any tool's output could look like this: the page takes it only from `EDIT` (page/log.js). */
export function read_edit(said) {
    if (!said.startsWith(LEAD)) return null;
    try {
        const { id, file, names, line, note } = JSON.parse(said.slice(LEAD.length));
        return { id: String(id), file: String(file), names: names.map(String), line: Number.isInteger(line) ? line : null, note: String(note) };
    } catch {
        return null;
    }
}
