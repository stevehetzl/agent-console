// Deleting the clones of repos that are gone from GitHub (#374). Which folder may be deleted is
// bridge/lib.mjs's `removable_repo`; here are the reads, the question to GitHub and the delete.
// The server calls `remove` only between turns and syncs.

import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { is_gone, removable_repo, repo_args } from './lib.mjs';

/** Whether a path is a real folder, never a link to one. */
function is_folder(p) {
    try {
        return lstatSync(p).isDirectory();
    } catch {
        return false;
    }
}

/**
 * A clone's `remote.origin.url`, or null: for a link, or a folder without its own .git folder.
 * Only that folder's config is read, so git never looks in the folders above.
 */
function origin_of(dir) {
    const git_dir = path.join(dir, '.git');
    if (!is_folder(dir) || !is_folder(git_dir)) return null;
    const args = ['config', '--file', path.join(git_dir, 'config'), '--get', 'remote.origin.url'];
    try {
        return execFileSync('git', args, { timeout: 10_000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
        return null;
    }
}

/**
 * `check` (after a successful lookup) asks GitHub about each clone no default or found repo uses,
 * and `remove` deletes those it said don't exist.
 * @param {ReturnType<typeof import('./lib.mjs').settings>} s
 * @param {(args: string[]) => Promise<unknown>} gh runs `gh`, rejecting with what it printed
 */
export function clone_cleaner(s, gh) {
    /** Repos GitHub answered 404 for, each with its clone's folder. */
    const gone = new Map();
    return {
        /** @param {Map<string, string>} found from `found_mirrors` */
        async check(found) {
            if (!s.discover) return;
            for (const entry of readdirSync(s.mirrors, { withFileTypes: true })) {
                if (!entry.isDirectory()) continue;
                const dir = path.join(s.mirrors, entry.name);
                const repo = removable_repo(dir, origin_of(dir), found, s);
                if (!repo) continue;
                try {
                    await gh(repo_args(repo));
                    gone.delete(repo);
                } catch (e) {
                    if (is_gone(e.message)) gone.set(repo, dir);
                    else {
                        gone.delete(repo);
                        console.error(`${new Date().toISOString()} clone kept: ${repo}: ${e.message}`);
                    }
                }
            }
        },
        /** Whether a folder's clone is still to be deleted, so nothing may list or clone into it. */
        holds(dir) {
            return [...gone.values()].some(d => d.toLowerCase() === dir.toLowerCase());
        },
        /** Deletes what `check` found gone, looking at each folder again. Returns the repos. */
        remove() {
            const removed = [];
            for (const [repo, dir] of gone) {
                gone.delete(repo);
                if (removable_repo(dir, origin_of(dir), new Map(), s) !== repo) continue;
                try {
                    rmSync(dir, { recursive: true, force: true });
                    removed.push(repo);
                    console.log(`${new Date().toISOString()} clone deleted: ${repo} is gone from GitHub (${dir})`);
                } catch (e) {
                    console.error(`${new Date().toISOString()} couldn't delete the clone of ${repo}: ${e.message}`);
                }
            }
            return removed;
        }
    };
}
