// The files attached to messages (full/README.md): the gate keeps each in a folder of its own, and Claude is
// told where it is, as when a file is dropped on a terminal. Tested in test/full-files.test.mjs.

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const MAX_FILE = 50 * 1024 * 1024;
export const MAX_FILES = 20;
/** As long as Claude Code keeps a chat, unless it's told otherwise. */
export const KEEP_MS = 30 * 24 * 60 * 60_000;
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** A name that's safe in a path, and that Claude can type: a screenshot's has a space that isn't one. */
export function safe_name(name) {
    const plain = String(name ?? '').normalize('NFC').replace(/[^\p{L}\p{M}\p{N}._-]+/gu, '-').replace(/^[.-]+/, '');
    const end = /\.\w{1,10}$/.exec(plain)?.[0] ?? '';
    let start = plain.slice(0, plain.length - end.length);
    // The disk's limit is in bytes
    while (Buffer.byteLength(start) > 150) start = [...start].slice(0, -1).join('');
    return start + end || 'file';
}

export function file_store(data) {
    const root = path.join(data, 'files');
    mkdirSync(root, { recursive: true, mode: 0o700 });
    return {
        root,
        save(name, bytes) {
            if (!bytes.length) throw new Error('That file is empty.');
            const file = { id: randomUUID(), name: safe_name(name) };
            mkdirSync(path.join(root, file.id), { mode: 0o700 });
            writeFileSync(path.join(root, file.id, file.name), bytes, { mode: 0o600 });
            return file;
        },
        /** Where a file is. */
        find(id) {
            const folder = path.join(root, ID.test(id) ? id : 'none');
            const name = existsSync(folder) && readdirSync(folder)[0];
            if (!name) throw new Error('That file is no longer on the mini.');
            return path.join(folder, name);
        },
        /** Removes those past their time. */
        sweep(now = Date.now()) {
            for (const id of readdirSync(root)) {
                const folder = path.join(root, id);
                if (ID.test(id) && now - statSync(folder).mtimeMs > KEEP_MS) rmSync(folder, { recursive: true, force: true });
            }
        }
    };
}

const LEAD = 'Files the owner attached to this message, on this Mac:';

/** What Claude is told: the owner's words, then where the files are. */
export const with_files = (text, paths) =>
    paths.length ? [text.trim(), `<attached-files>\n${LEAD}\n${paths.join('\n')}\n</attached-files>`].filter(Boolean).join('\n\n') : text;

/** The other way round, for a chat that's read back: `{ text, files }`, each file `{ id, name }`. */
export function read_files(said) {
    const at = said.lastIndexOf(`<attached-files>\n${LEAD}\n`);
    if (at < 0 || !said.endsWith('\n</attached-files>')) return { text: said, files: [] };
    const paths = said.slice(at).split('\n').slice(2, -1);
    return { text: said.slice(0, at).trim(), files: paths.map(as_file) };
}
export const as_file = where => ({ id: path.basename(path.dirname(where)), name: path.basename(where) });
