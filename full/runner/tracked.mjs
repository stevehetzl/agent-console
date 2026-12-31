// The projects the page lists: those of Work's boards (full/README.md). Only what is listed: a chat still reaches
// any repo here. Tested in test/full-tracked.test.mjs.

import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { repo_of } from './find.mjs';

const FRESH_MS = 5 * 60_000;

/**
 * The repos on the boards, in the boards' order, from the console's copy of them (`board_items`), with the key in `file`. The key isn't
 * put in the environment, which Claude's comes from. Nothing of the console's `lib/` is imported: only `full/` waits for the owner.
 */
export const read_repos = file => async () => {
    const { INVOKEDB_API_KEY: key, INVOKEDB_BASE: base } = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
    // Without a key all are listed, as when it can't be read
    if (!key) return null;
    const res = await fetch(`${base || 'https://api.invokedb.com'}/api/v1/aggregate?table=board_items`, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ group_by: ['repo'], aggregates: [{ op: 'min', column: 'board' }], limit: 100 }),
        signal: AbortSignal.timeout(20_000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return in_board_order((await res.json()).data);
};
/** A PR that waits on the owner has no board of its own. */
export const in_board_order = groups =>
    groups
        .map(({ group, values }) => ({ repo: group.repo, board: values.min_board }))
        .filter(({ repo, board }) => repo && board !== null)
        .sort((a, b) => a.board - b.board)
        .map(({ repo }) => repo);

/**
 * Returns `listed(folders)`: the names to list of `folders` (a Map of names to paths), the usual one first, then the boards' in
 * their order. Never waits for `read()`, those repos: until it first answers all are listed, and later its last answer counts.
 */
export function tracked({ read, now = Date.now }) {
    let repos = null;
    let asked = -Infinity;
    function refresh() {
        if (now() - asked < FRESH_MS) return;
        asked = now();
        read()
            .then(found => {
                if (found?.length) repos = found.map(repo => repo.toLowerCase());
            })
            .catch(e => console.error(`projects: ${e.message}`));
    }
    refresh();
    return folders => {
        refresh();
        const [usual, ...names] = folders.keys();
        if (!repos) return [usual, ...names];
        const here = new Map(names.map(name => [repo_of(folders.get(name))?.toLowerCase(), name]));
        return [usual, ...repos.flatMap(repo => here.get(repo) ?? [])];
    };
}
