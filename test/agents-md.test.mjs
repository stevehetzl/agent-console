import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Every coding agent reads AGENTS.md before each job, so it stays short: an area's detail is in a
// file of its own, which AGENTS.md's map names.
const MAX_BYTES = 12_288;

const root = new URL('../', import.meta.url);
const text = readFileSync(new URL('AGENTS.md', root), 'utf8');

test('AGENTS.md stays short', () => {
    const bytes = Buffer.byteLength(text);
    assert.ok(
        bytes <= MAX_BYTES,
        `AGENTS.md is ${bytes} bytes, over ${MAX_BYTES}: put detail in docs/<area>.md, and keep here only what every agent needs`
    );
});

test('every file AGENTS.md’s map names exists', () => {
    const linked = [...text.matchAll(/\]\((?!https?:)([^)#]+)[^)]*\)/g)].map(m => m[1]);
    const named = [...text.matchAll(/\bdocs\/[\w-]+\.md\b/g)].map(m => m[0]);
    assert.ok(linked.filter(path => path.startsWith('docs/')).length > 1, 'the map links its docs files');
    for (const path of new Set([...linked, ...named])) {
        assert.ok(existsSync(fileURLToPath(new URL(path, root))), `AGENTS.md names ${path}, which doesn't exist`);
    }
});
