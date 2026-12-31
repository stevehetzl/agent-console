import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { read_projects, tracked } from '../full/runner/tracked.mjs';

const settle = () => new Promise(done => setImmediate(done));

test('the page lists the projects Evals shows, and all until it knows them', async () => {
    const dev = mkdtempSync(path.join(tmpdir(), 'full-tracked-'));
    const folders = new Map(['workspace', 'app', 'game', 'mine'].map(name => [name, path.join(dev, name)]));
    for (const [name, where] of folders) {
        mkdirSync(path.join(where, '.git'), { recursive: true });
        writeFileSync(path.join(where, '.git/config'), `[remote "origin"]\n\turl = https://github.com/Me/${name}.git\n`);
    }
    const row = (project, more) => ({ project, repo: `me/${project}`, agent_workflows: 'implement', ...more });
    let rows = [row('mine'), row('app'), row('gone'), row('game', { active: 0 }), row('replay', { repo: 'me/workspace' })];
    let clock = 0;
    let calls = 0;
    const read = async () => {
        calls++;
        if (rows instanceof Error) throw rows;
        return rows;
    };
    const listed = tracked({ read, now: () => clock });
    assert.deepEqual(listed(folders), ['workspace', 'app', 'game', 'mine']);
    await settle();
    assert.deepEqual(listed(folders), ['workspace', 'mine', 'app']);
    assert.equal(calls, 1);

    // Later: the new answer, and the last one when there is none
    clock += 6 * 60_000;
    rows = [row('app')];
    listed(folders);
    await settle();
    assert.deepEqual(listed(folders), ['workspace', 'app']);
    for (const none of [new Error('down'), null, []]) {
        clock += 6 * 60_000;
        rows = none;
        listed(folders);
        await settle();
        assert.deepEqual(listed(folders), ['workspace', 'app']);
    }
    assert.equal(await read_projects(path.join(dev, 'none'))(), null);
});
