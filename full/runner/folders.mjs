// Where a chat may run (full/README.md). Tested in test/full-runner.test.mjs.

import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';

/** The usual folder first, then every repo next to it, as a Map of names to paths. */
export function project_folders(usual) {
    const beside = path.dirname(usual);
    const is_repo = name => {
        try {
            // A worktree's `.git` is a file: not a project of its own
            return statSync(path.join(beside, name, '.git')).isDirectory();
        } catch {
            return false;
        }
    };
    const names = [path.basename(usual), ...readdirSync(beside).filter(is_repo).sort()];
    return new Map(names.map(name => [name, path.join(beside, name)]));
}
