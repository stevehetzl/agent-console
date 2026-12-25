import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    LIMITS,
    changes_prs,
    limit_files,
    parse_patch,
    pr_changes,
    read_pr_changes,
    size_text
} from '../lib/changes.mjs';

const URL_540 = 'https://github.com/stevehetzl/invoke-db/pull/540';
const file = (filename, patch, extra = {}) => ({
    filename,
    status: 'modified',
    additions: 1,
    deletions: 0,
    patch,
    ...extra
});
const patch_of = n => ['@@ -0,0 +1 @@', ...Array.from({ length: n - 1 }, (_, i) => `+line ${i}`)].join('\n');

test('changes_prs: the board’s linked PR, the others beside it; else the newest work item’s', () => {
    const issue = { kind: 'issue', repo: 'a/b', number: 531, pr: 540 };
    const items = [
        { issue: 531, pr: 545 },
        { issue: 531, pr: 535 },
        { issue: 12, pr: 13 }
    ];
    assert.deepEqual(changes_prs(issue, items), { pr: 540, others: [535, 545] });
    assert.deepEqual(changes_prs({ ...issue, pr: null }, items), { pr: 545, others: [535] });
    assert.deepEqual(changes_prs({ ...issue, pr: null }, []), { pr: null, others: [] });
    // A PR's own page shows that PR
    assert.deepEqual(changes_prs({ kind: 'pr', repo: 'a/b', number: 540 }, items), { pr: 540, others: [] });
});

test('parse_patch: hunks, added, removed and context lines, signs apart from text', () => {
    const lines = parse_patch('@@ -1,3 +1,3 @@ function x() {\n same\n-old\n+++new\n\n\\ No newline at end of file\n');
    assert.deepEqual(
        lines.map(l => [l.kind, l.sign, l.text]),
        [
            ['hunk', '', '@@ -1,3 +1,3 @@ function x() {'],
            ['context', ' ', 'same'],
            ['del', '-', 'old'],
            ['add', '+', '++new'],
            ['context', ' ', ''],
            ['note', '', 'No newline at end of file']
        ]
    );
    assert.deepEqual(parse_patch(undefined), []);
    assert.deepEqual(parse_patch(''), []);
});

test('parse_patch: markup in a diff stays plain text', () => {
    const [line] = parse_patch('+<script>alert(1)</script>');
    assert.equal(line.text, '<script>alert(1)</script>');
});

test('limit_files: a file without a patch says why and links its diff', () => {
    const [binary, large, renamed] = limit_files(
        [
            { filename: 'a.png', status: 'added', additions: 0, deletions: 0 },
            { filename: 'big.json', status: 'modified', additions: 9000, deletions: 2 },
            { filename: 'new.md', previous_filename: 'old.md', status: 'renamed', additions: 0, deletions: 0 }
        ],
        URL_540
    );
    assert.equal(binary.lines, null);
    assert.match(binary.note, /binary/);
    assert.match(binary.url, new RegExp(`^${URL_540}/files#diff-[0-9a-f]{64}$`));
    assert.match(large.note, /too large/);
    assert.equal(large.additions, 9000);
    assert.match(renamed.note, /Renamed/);
    assert.equal(renamed.from, 'old.md');
});

test('limit_files: a removed file is “deleted”', () => {
    const [f] = limit_files([file('x', '-gone', { status: 'removed' })], URL_540);
    assert.equal(f.status, 'deleted');
});

test('limit_files: at most so many files, lines a file, lines and characters in all', () => {
    const many = Array.from({ length: LIMITS.files + 5 }, (_, i) => file(`f${i}`, '+x'));
    assert.equal(limit_files(many, URL_540).length, LIMITS.files);

    const [long] = limit_files([file('long', patch_of(LIMITS.file_lines + 7))], URL_540);
    assert.equal(long.lines.length, LIMITS.file_lines);
    assert.equal(long.left_out, 7);

    const limits = { files: 10, file_lines: 4, lines: 6, line_chars: 100, chars: 1000 };
    const got = limit_files([file('a', patch_of(5)), file('b', patch_of(5)), file('c', patch_of(5))], URL_540, limits);
    assert.deepEqual(
        got.map(f => [f.lines.length, f.left_out]),
        [
            [4, 1],
            [2, 3],
            [0, 5]
        ]
    );

    const chars = { files: 10, file_lines: 10, lines: 10, line_chars: 5, chars: 8 };
    const [cut, after] = limit_files([file('a', '+1234567890\n+abcde\n+z'), file('b', '+y')], URL_540, chars);
    assert.deepEqual(
        cut.lines.map(l => l.text),
        ['12345', 'abcde']
    );
    assert.equal(cut.clipped, true);
    assert.equal(cut.left_out, 1);
    assert.deepEqual([after.lines.length, after.left_out], [0, 1]);
});

test('pr_changes: the PR’s own totals and state, and how many files aren’t listed', () => {
    const pr = { state: 'closed', merged_at: '2026-12-01T00:00:00Z', body: null, changed_files: 130, additions: 928, deletions: 232 };
    const got = pr_changes(pr, [file('a', '+x')], URL_540);
    assert.equal(got.state, 'merged');
    assert.equal(got.body, '');
    assert.equal(got.files_left_out, 129);
    assert.equal(size_text(got), '130 files · +928 −232');
    assert.equal(pr_changes({ state: 'closed' }, [], URL_540).state, 'closed');
    assert.equal(pr_changes({ state: 'open' }, [], URL_540).state, 'open');
    assert.equal(size_text({ changed_files: 1, additions: 1, deletions: 0 }), '1 file · +1 −0');
});

/** A GitHub that records what was asked of it. */
function github(meta, asked) {
    return async path => {
        asked.push(path);
        if (path === '/repos/o/r') return meta;
        if (path === '/repos/o/r/pulls/7') return { state: 'open', body: 'Secret plans', changed_files: 1 };
        return [file('secret.txt', '+the secret')];
    };
}

test('a private repo’s PR is never read or rendered', async () => {
    for (const meta of [
        { private: true, visibility: 'private' },
        { private: false, visibility: 'internal' },
        // An answer that doesn't say counts as private
        {},
        null
    ]) {
        const asked = [];
        assert.deepEqual(await read_pr_changes(github(meta, asked), 'o/r', 7), { ok: false, reason: 'private' });
        assert.deepEqual(asked, ['/repos/o/r']);
    }
});

test('read_pr_changes: a public repo’s PR and one page of its files', async () => {
    const asked = [];
    const got = await read_pr_changes(github({ private: false, visibility: 'public' }, asked), 'o/r', 7);
    assert.deepEqual(asked, ['/repos/o/r', '/repos/o/r/pulls/7', `/repos/o/r/pulls/7/files?per_page=${LIMITS.files}`]);
    assert.equal(got.body, 'Secret plans');
    assert.equal(got.url, 'https://github.com/o/r/pull/7');
    assert.equal(got.files[0].lines[0].text, 'the secret');
});

test('read_pr_changes: a failed read throws, so it isn’t cached', async () => {
    await assert.rejects(
        read_pr_changes(
            async () => {
                throw new Error('HTTP 502');
            },
            'o/r',
            7
        ),
        /502/
    );
});
