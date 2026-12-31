// The projects the page lists: those Evals shows (full/README.md). Only what is listed: a chat still reaches
// any repo here. Tested in test/full-tracked.test.mjs.

import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { repo_of } from './find.mjs';

const FRESH_MS = 5 * 60_000;
// As lib/projects.mjs has it. Not imported: nothing outside full/ runs here, as only full/ waits for the owner
const SANDBOX = { project: 'replay', repo: 'stevehetzl/pipeline-sandbox' };

/** Reads the console's projects with the key in `file`. It isn't put in the environment, which Claude's comes from. */
export const read_projects = file => async () => {
    const { INVOKEDB_API_KEY: key, INVOKEDB_BASE: base } = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
    // Without a key all are listed, as when it can't be read
    if (!key) return null;
    const res = await fetch(`${base || 'https://api.invokedb.com'}/api/v1/query?table=projects`, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ limit: 100 }),
        signal: AbortSignal.timeout(20_000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()).data;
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
                // A row without `active` counts as active
                const found = rows.filter(p => p.repo && Number(p.active ?? 1) !== 0 && p.project !== SANDBOX.project).map(p => p.repo.trim().toLowerCase());
                const shown = [...new Set(found)].filter(repo => repo !== SANDBOX.repo);
                if (shown.length) repos = shown;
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
