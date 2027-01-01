// The files the owner edits in the chat (full/README.md). Claude names one (runner/edit.mjs), which makes a card; the gate opens and
// saves it, with the unlock, so no value passes the runner. Where a file's original is in the secrets folder, both are written.
// Tested in test/full-edit.test.mjs. No error here may hold any of a file.

import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { change_env, is_env, read_env } from './env-file.mjs';
import { KEEP_MS } from './files.mjs';
import { project_folders } from './runner/folders.mjs';

/** A request to the gate holds twice this, for what JSON adds. */
export const MAX_TEXT = 200 * 1024;
/** Dropbox may not answer. */
const WAIT_MS = 10_000;
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** Folders of the secrets folder that aren't called what their project is. */
const CALLED = { invokedb: 'invoke-db' };

export const secrets_folder = () => path.join(os.homedir(), 'Library/CloudStorage/Dropbox/dropbox/secret');

export async function in_time(work, wait, late_words = 'The file didn’t open in time. Is Dropbox running on the mini?') {
    let late;
    const limit = new Promise((_, no) => (late = setTimeout(() => no(new Error(late_words)), wait)));
    try {
        return await Promise.race([work, limit]);
    } finally {
        clearTimeout(late);
    }
}
/** Where a path really is, links followed, or null when nothing is there. */
const real = where =>
    fs.realpath(where).catch(e => {
        if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null;
        throw new Error(`The mini couldn’t look at that file (${e.code}).`);
    });
/** The parts of `where` below `root`, or null when it isn't in it. */
function below(root, where) {
    const rest = root && path.relative(root, where);
    return rest && !path.isAbsolute(rest) && rest.split(path.sep)[0] !== '..' ? rest.split(path.sep) : null;
}

/** Whether git leaves a file out, so that a value in it can't be committed. False for a tracked one, and when git doesn't say. */
const is_ignored = where =>
    new Promise(done => execFile('git', ['-C', path.dirname(where), 'check-ignore', '-q', where], { timeout: 10_000 }, e => done(!e)));

/** What nobody edits here, by a real path below its project. Asked of both files: either may be a link. */
function refuse(parts, is_secret) {
    if (parts.includes('.git')) throw new Error('Not a file of git’s own.');
    if (is_secret && parts[0] === 'home') throw new Error('Not a file of the home folder.');
    if (parts.some(p => /(^|[^a-z])prod(uction)?([^a-z]|$)/i.test(p))) throw new Error('Not a production file: the owner edits those by hand.');
}

/** `cwd`: the usual folder, whose neighbours are the projects. `secrets`: where the originals are, a folder for each project. */
export function edit_store(data, { cwd, secrets = secrets_folder(), wait = WAIT_MS }) {
    const root = path.join(data, 'edits');
    mkdirSync(root, { recursive: true, mode: 0o700 });

    /** Which file it is: `{ file, name, original, copy }`, its name for the owner and where it is, one of the two or both. */
    async function resolve(where) {
        if (typeof where !== 'string' || !path.isAbsolute(where)) throw new Error('Give the whole path.');
        const [found, projects, kept] = await Promise.all([real(where), real(path.dirname(cwd)), real(secrets)]);
        if (!found) throw new Error('No such file. Make it first, empty or with its other lines.');
        const secret = below(kept, found);
        const local = secret ? null : below(projects, found);
        const parts = secret ? [CALLED[secret[0]] ?? secret[0], ...secret.slice(1)] : local;
        if (!parts || parts.length < 2) throw new Error('Only a file in one of the projects or their secrets folder.');
        const [project, ...rest] = parts;
        const is_project = project_folders(cwd).has(project);
        if (local && !is_project) throw new Error('Only a file in one of the projects, not in a worktree or another folder.');
        const called = secret ? secret[0] : Object.keys(CALLED).find(k => CALLED[k] === project) ?? project;
        const original = secret ? found : kept && (await real(path.join(kept, called, ...rest)));
        if (original) {
            const at = below(path.join(kept, called), original);
            if (!at) throw new Error('Its original is a link to somewhere else.');
            refuse(at, true);
        }
        let copy = local ? found : is_project ? await real(path.join(projects, project, ...rest)) : null;
        // An old link to the original
        if (copy === original) copy = null;
        if (copy) {
            const at = below(path.join(projects, project), copy);
            if (!at) throw new Error('Its copy in the project is a link to somewhere else.');
            // What's saved there would go with the worktree
            const within = at.slice(0, -1).some((_, i) => existsSync(path.join(projects, project, ...at.slice(0, i + 1), '.git')));
            if (within) throw new Error('Not a file of a worktree, or of another repo within the project.');
            refuse(at, false);
        }
        return { file: parts.join('/'), name: rest.at(-1), original, copy };
    }

    async function load(where) {
        const found = await fs.stat(where);
        if (!found.isFile()) throw new Error('That isn’t a file.');
        if (found.size > MAX_TEXT) throw new Error(`That file is over ${MAX_TEXT / 1024} KB.`);
        const bytes = await fs.readFile(where);
        const text = bytes.toString('utf8');
        if (text.includes('\0') || !Buffer.from(text).equals(bytes)) throw new Error('That isn’t a text file.');
        return { where, mode: found.mode & 0o777, text };
    }
    async function look(where) {
        const at = await resolve(where);
        const env = is_env(at.name);
        // At each step: what git ignores may have changed since the card was made
        if (env && at.copy && !(await is_ignored(at.copy))) throw new Error('Git doesn’t ignore that file, so a value in it could be committed. See to that first.');
        const loaded = await Promise.all([at.original, at.copy].filter(Boolean).map(load));
        const version = createHash('sha256').update(JSON.stringify(loaded.map(f => [f.where, f.text]))).digest('hex');
        // The original first: it's the one that counts
        return { ...at, env, all: loaded, version };
    }
    const open = id => {
        const file = path.join(root, `${ID.test(id) ? id : 'none'}.json`);
        if (!existsSync(file)) throw new Error('That card is too old: ask Claude for a new one.');
        return in_time(look(JSON.parse(readFileSync(file, 'utf8')).where), wait);
    };

    /** In place at once or not at all. What's half written is never in a project, where git could pick it up. */
    async function write({ where, mode }, text, kept) {
        const half = path.join(below(kept, where) ? path.dirname(where) : root, `.${randomUUID()}.half`);
        try {
            await fs.writeFile(half, text, { mode: 0o600, flag: 'wx' });
            await fs.chmod(half, mode);
            await fs.rename(half, where);
        } catch (e) {
            await fs.rm(half, { force: true }).catch(() => {});
            throw new Error(`The mini couldn’t write it (${e.code}).`);
        }
    }

    return {
        /** A card's file, looked at now and again each time it's opened: its id, and its name for the owner. */
        async add(where) {
            const { file, name, env } = await in_time(look(where), wait);
            const id = randomUUID();
            writeFileSync(path.join(root, `${id}.json`), JSON.stringify({ where }), { mode: 0o600 });
            return { id, file, name, env };
        },
        /** What the page shows. Of a `.env` file only the names: a value is asked for by `value`. */
        async read(id) {
            const { file, env, all, original, version } = await open(id);
            const about = { file, version, original: !!original, copies: all.length };
            if (!env) {
                if (all.length > 1 && all[0].text !== all[1].text) throw new Error('The project’s copy and its original in the secrets folder differ. Make them the same first.');
                if (/\r/.test(all[0].text.replace(/\r\n/g, '')) || (all[0].text.includes('\r\n') && /(^|[^\r])\n/.test(all[0].text))) throw new Error('Its lines end in different ways, so it can’t be edited here.');
                return { ...about, kind: 'text', text: all[0].text };
            }
            const [main, copy] = all.map(f => read_env(f.text));
            const differ = copy ? [...new Set([...main.keys(), ...copy.keys()])].filter(name => main.get(name) !== copy.get(name)) : [];
            // One that only the copy has can be changed too
            const names = new Map([...main, ...[...(copy ?? [])].filter(([name]) => !main.has(name))]);
            return { ...about, kind: 'env', names: [...names].map(([name, value]) => ({ name, empty: !value })), differ };
        },
        /** One value, as it was when the page opened the file: `{ value }`, or `{ stale }`. */
        async value(id, name, version) {
            const now = await open(id);
            if (now.version !== version) return { stale: true };
            if (!now.env) throw new Error('That file has no names.');
            const [main, copy] = now.all.map(f => read_env(f.text));
            return { value: main.get(name) ?? copy?.get(name) ?? '' };
        },
        /**
         * Writes `changes` (names to values, of a `.env` file) or the whole `text`, unless the file changed since (`stale`).
         * Returns the names and never a value; `problem`: the original is saved, and the project's copy isn't.
         */
        async save(id, { version, changes, text }) {
            const now = await open(id);
            if (now.version !== version) return { stale: true };
            if (now.env ? !changes || typeof changes !== 'object' || Array.isArray(changes) : typeof text !== 'string') throw new Error('Nothing to save.');
            // All of it is worked out before any of it is written
            const made = now.all.map(f => {
                if (now.env) return change_env(f.text, changes);
                // A text box ends its lines one way
                const whole = text.replace(/\r?\n/g, f.text.includes('\r\n') ? '\r\n' : '\n');
                return { text: whole, changed: [], added: [] };
            });
            if (made.some(m => Buffer.byteLength(m.text) > MAX_TEXT)) throw new Error(`That would be over ${MAX_TEXT / 1024} KB.`);
            if (made.every((m, i) => m.text === now.all[i].text)) return { saved: false };
            const kept = await in_time(real(secrets), wait);
            // New in one of the two alone is a change
            const changed = [...new Set(made.flatMap(m => m.changed))];
            const names = { file: now.file, changed, added: [...new Set(made.flatMap(m => m.added))].filter(n => !changed.includes(n)) };
            for (const [i, f] of now.all.entries()) {
                if (made[i].text === f.text) continue;
                try {
                    await in_time(write(f, made[i].text, kept), wait, 'Writing it took too long: look at the file before you try again.');
                } catch (e) {
                    if (!i) throw e;
                    return { saved: true, ...names, problem: `The original is saved, but the copy in the project isn’t: ${e.message}` };
                }
            }
            return { saved: true, ...names };
        },
        /** Removes the cards past their time, as their chats are gone. */
        sweep(now = Date.now()) {
            for (const name of readdirSync(root)) {
                const file = path.join(root, name);
                if (now - statSync(file).mtimeMs > KEEP_MS) rmSync(file, { force: true });
            }
        }
    };
}

/** What Claude is told once it's saved, in the owner's name: which names, never a value, and what wasn't written. */
export function saved_words({ file, changed, added, problem }) {
    const list = (words, names) => (names.length ? [`${words}: ${names.join(', ')}.`] : []);
    return [`I saved ${file}.`, ...list('Changed', changed), ...list('Added', added), ...(problem ? [problem] : [])].join(' ');
}
