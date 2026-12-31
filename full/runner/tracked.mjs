// The projects the page lists: those Evals shows (full/README.md). Only what is listed: a chat still reaches
// any repo here. Tested in test/full-tracked.test.mjs.

import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { InvokeDB } from '../../lib/invokedb.mjs';
import { active_projects, is_sandbox_project } from '../../lib/projects.mjs';
import { TABLE } from '../../lib/schema.mjs';
import { repo_of } from './find.mjs';

const FRESH_MS = 5 * 60_000;

/** Reads the console's projects with the key in `file`. It isn't put in the environment, which Claude's comes from. */
export const read_projects = file => async () => {
    const { INVOKEDB_API_KEY: key, INVOKEDB_BASE: base } = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
    // Without a key all are listed, as when it can't be read
    return key ? new InvokeDB({ key, base }).query_all(TABLE.projects) : null;
};

/**
 * Returns `listed(folders)`: the names to list of `folders` (a Map of names to paths), the usual one first, then the console's in its
 * order. Never waits for `read()`, the table's rows: until it first answers all are listed, and later its last answer counts.
 */
export function tracked({ read, now = Date.now }) {
    let repos = null;
    let asked = -Infinity;
    function refresh() {
        if (now() - asked < FRESH_MS) return;
        asked = now();
        read()
            .then(rows => {
                if (!rows) return;
                const found = active_projects(rows).filter(p => !is_sandbox_project(p));
                if (found.length) repos = found.map(p => p.repo.toLowerCase());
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
