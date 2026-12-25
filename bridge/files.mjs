// The reading behind `GET /files` (#229): the names of one clone's tracked files, and the first
// heading of each Markdown file in the owner's notes. The rules (which files, which repos, how
// they're searched) are bridge/lib.mjs's. git gets fixed arguments only, never the search text.

import { execFile } from 'node:child_process';
import { closeSync, existsSync, openSync, readSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { NOTES_REPOS, first_heading, tracked_files } from './lib.mjs';

/** How long a listing is kept (one is asked for as the owner types). */
const FRESH_MS = 15_000;
/** How much of a note is read for its heading. */
const HEAD_BYTES = 16 * 1024;

const ls_files = dir =>
    new Promise((resolve, reject) =>
        execFile(
            'git',
            ['-C', dir, 'ls-files', '-s', '-z'],
            { timeout: 30_000, maxBuffer: 32 * 1024 * 1024 },
            (e, out) => (e ? reject(e) : resolve(out))
        )
    );

/** A note's first heading, or null: never read through a link, which could lead anywhere. */
function heading_of(dir, file) {
    let fd;
    try {
        const full = path.join(realpathSync(dir), file);
        if (realpathSync(full) !== full) return null;
        fd = openSync(full, 'r');
        const buffer = Buffer.alloc(HEAD_BYTES);
        return first_heading(buffer.toString('utf8', 0, readSync(fd, buffer, 0, HEAD_BYTES, 0)));
    } catch {
        return null;
    } finally {
        if (fd !== undefined) closeSync(fd);
    }
}

/**
 * Lists clones' files, keeping each listing for a moment. `list` gives `[]` for a folder that
 * isn't a clone (yet) or can't be read; `forget` drops a repo's listing (after its sync).
 */
export function file_lister() {
    const kept = new Map();
    return {
        /** @returns {Promise<{ repo: string, path: string, title?: string }[]>} */
        async list(repo, dir, now = Date.now()) {
            const hit = kept.get(repo);
            if (hit && now - hit.at < FRESH_MS) return hit.files;
            // Only a folder that is itself a checkout: git would else look in the ones above
            if (!existsSync(path.join(dir, '.git'))) return [];
            let names;
            try {
                names = tracked_files(await ls_files(dir));
            } catch (e) {
                console.error(`${new Date().toISOString()} files ${repo}: ${e.message}`);
                return [];
            }
            const files = names.map(file => {
                const title = NOTES_REPOS.has(repo) && /\.md$/i.test(file) ? heading_of(dir, file) : null;
                return { repo, path: file, ...(title ? { title } : {}) };
            });
            kept.set(repo, { at: now, files });
            return files;
        },
        forget(repo) {
            kept.delete(repo);
        }
    };
}
