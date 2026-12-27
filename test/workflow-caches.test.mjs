import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../.github/workflows', import.meta.url));

// Its one secret only lets it view previews
const READ_ONLY = new Set(['e2e.yml:e2e']);

/** Each job of each workflow, and whether it holds a secret or a write permission. */
function jobs() {
    return readdirSync(dir).flatMap(file => {
        const code = readFileSync(join(dir, file), 'utf8').replace(/^\s*#.*$/gm, '');
        const [head, body] = code.split(/^jobs:$/m);
        return body
            .split(/^ {2}(?=[\w-]+:$)/m)
            .slice(1)
            .map(text => {
                const id = `${file}:${text.slice(0, text.indexOf(':'))}`;
                // A job's own permissions replace the workflow's
                const permissions = /^ {4}permissions:$/m.test(text) ? text : `${head}${text}`;
                const writes = /secrets\./.test(text) || /: write$/m.test(permissions);
                return { id, text, writes: writes && !READ_ONLY.has(id) };
            });
    });
}

test('a job with a write key or token restores no Actions cache', () => {
    const holders = jobs().filter(j => j.writes && /actions\/(setup-node|cache)/.test(j.text));
    const ids = holders.map(j => j.id);
    for (const id of ['collect.yml:collect', 'replay.yml:replay', 'new-project.yml:create', 'e2e.yml:report']) {
        assert.ok(ids.includes(id), id);
    }
    for (const { id, text } of holders) {
        assert.doesNotMatch(text, /actions\/cache|^\s*cache:/m, id);
        const setups = text.match(/uses: actions\/setup-node@/g)?.length;
        assert.equal(text.match(/^\s*package-manager-cache: false$/gm)?.length, setups, id);
    }
});
