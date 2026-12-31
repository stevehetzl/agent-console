import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { in_board_order, read_repos, tracked } from '../full/runner/tracked.mjs';

const settle = () => new Promise(done => setImmediate(done));

test('the page lists the projects of Work’s boards, and all until it knows them', async () => {
    const dev = mkdtempSync(path.join(tmpdir(), 'full-tracked-'));
    const folders = new Map(['workspace', 'app', 'game', 'mine'].map(name => [name, path.join(dev, name)]));
    for (const [name, where] of folders) {
        mkdirSync(path.join(where, '.git'), { recursive: true });
        writeFileSync(path.join(where, '.git/config'), `[remote "origin"]\n\turl = https://github.com/Me/${name}.git\n`);
    }
    let repos = ['me/mine', 'Me/app', 'me/gone', 'me/workspace'];
    let clock = 0;
    let calls = 0;
    const read = async () => {
        calls++;
        if (repos instanceof Error) throw repos;
        return repos;
    };
    const listed = tracked({ read, now: () => clock });
    assert.deepEqual(listed(folders), ['workspace', 'app', 'game', 'mine']);
    await settle();
    assert.deepEqual(listed(folders), ['workspace', 'mine', 'app']);
    assert.equal(calls, 1);

    // Later: the new answer, and the last one when there is none
    clock += 6 * 60_000;
    repos = ['me/app'];
    listed(folders);
    await settle();
    assert.deepEqual(listed(folders), ['workspace', 'app']);
    for (const none of [new Error('down'), null, []]) {
        clock += 6 * 60_000;
        repos = none;
        listed(folders);
        await settle();
        assert.deepEqual(listed(folders), ['workspace', 'app']);
    }
    assert.equal(await read_repos(path.join(dev, 'none'))(), null);
});

test('the boards’ repos, in the order of the boards', () => {
    const group = (repo, min_board) => ({ group: { repo }, values: { min_board } });
    assert.deepEqual(in_board_order([group('me/b', 10), group('me/a', 2), group(null, 1), group('me/held', null)]), ['me/a', 'me/b']);
});
