// Pure rules for the Changes section of a ticket's page (#232): which PR is shown, its patches
// read into lines, the limits on what is rendered, the totals, and the read itself (given a
// `get`, so the public-repo rule is tested). app/boards/[repo]/[number]/page.tsx renders it,
// lib/github-live.ts caches the read. A patch is untrusted text: it stays plain strings here and
// React renders them as text.

import { createHash } from 'node:crypto';
import { pr_of } from './boards.mjs';
import { is_public_repo, ticket_prs } from './ticket.mjs';

/**
 * What the section renders at most: files listed, lines of one file and of all files together,
 * characters of one line and of all lines together (which also keeps the cached read small).
 */
export const LIMITS = {
    files: 100,
    file_lines: 800,
    lines: 3000,
    line_chars: 1000,
    chars: 500_000
};

/** GitHub's file statuses, in the page's words. */
const STATUS_WORD = { removed: 'deleted' };

/**
 * @typedef {{ kind: 'hunk' | 'add' | 'del' | 'context' | 'note', sign: string, text: string }} PatchLine
 * @typedef {{
 *   name: string, from: string | null, status: string, additions: number, deletions: number,
 *   lines: PatchLine[] | null, note: string | null, left_out: number, clipped: boolean, url: string
 * }} ChangedFile
 * @typedef {{
 *   ok: true, url: string, state: 'open' | 'merged' | 'closed', body: string, changed_files: number,
 *   additions: number, deletions: number, files: ChangedFile[], files_left_out: number
 * }} PrChanges
 */

/**
 * The PR whose changes the ticket's page shows, and the ticket's others: the board's linked PR
 * (`pr_of`; a PR's page, itself), else the newest one a work item names.
 * @param {{ kind?: string, repo?: string | null, number?: number | null, pr?: number | null }} ticket
 * @param {{ issue: number | null, pr: number }[]} items the project's work items
 * @returns {{ pr: number | null, others: number[] }}
 */
export function changes_prs(ticket, items = []) {
    const all = ticket_prs(ticket, items);
    const pr = pr_of(ticket)?.number ?? all.at(-1) ?? null;
    return { pr, others: all.filter(n => n !== pr) };
}

/**
 * A file's patch as GitHub gives it (hunks only, no file header), one entry a line with its
 * sign apart from its text.
 * @param {unknown} patch
 * @returns {PatchLine[]}
 */
export function parse_patch(patch) {
    if (typeof patch !== 'string' || !patch) return [];
    const raw = patch.split('\n');
    if (raw.at(-1) === '') raw.pop();
    return raw.map(line => {
        if (line.startsWith('@@')) return { kind: 'hunk', sign: '', text: line };
        if (line.startsWith('+')) return { kind: 'add', sign: '+', text: line.slice(1) };
        if (line.startsWith('-')) return { kind: 'del', sign: '-', text: line.slice(1) };
        // "\ No newline at end of file"
        if (line.startsWith('\\')) return { kind: 'note', sign: '', text: line.slice(1).trim() };
        return { kind: 'context', sign: ' ', text: line.slice(1) };
    });
}

/** Why a file has no diff to show: GitHub gives no patch for it. */
function no_patch_note(file) {
    if (!file.additions && !file.deletions) {
        return file.status === 'renamed'
            ? 'Renamed, with no changes to its lines.'
            : 'No diff for this file: it’s binary or empty, or none of its lines changed.';
    }
    return 'No diff for this file: it’s too large for GitHub to give one.';
}

/**
 * The files to render, within the limits: at most `files` of them, each with its first lines
 * while its own and the page's limits last. `left_out` counts a file's lines not shown,
 * `clipped` says a shown line was cut short.
 * @param {Array<Record<string, any>>} files GET /repos/{repo}/pulls/{n}/files
 * @param {string} url the PR's address, for each file's link to its diff on GitHub
 * @returns {ChangedFile[]}
 */
export function limit_files(files, url, limits = LIMITS) {
    let lines_left = limits.lines;
    let chars_left = limits.chars;
    return files.slice(0, limits.files).map(file => {
        const name = String(file.filename ?? '');
        const out = {
            name,
            from: file.previous_filename ? String(file.previous_filename) : null,
            status: STATUS_WORD[file.status] ?? String(file.status ?? 'modified'),
            additions: Number(file.additions) || 0,
            deletions: Number(file.deletions) || 0,
            lines: null,
            note: null,
            left_out: 0,
            clipped: false,
            // GitHub's anchor for a file on the Files tab: the SHA-256 of its path
            url: `${url}/files#diff-${createHash('sha256').update(name).digest('hex')}`
        };
        const parsed = parse_patch(file.patch);
        if (!parsed.length) return { ...out, note: no_patch_note(file) };
        const shown = [];
        for (const line of parsed) {
            if (shown.length >= limits.file_lines || lines_left <= 0 || chars_left <= 0) break;
            const long = line.text.length > limits.line_chars;
            const text = long ? line.text.slice(0, limits.line_chars) : line.text;
            if (long) out.clipped = true;
            shown.push({ ...line, text });
            lines_left -= 1;
            chars_left -= text.length;
        }
        return { ...out, lines: shown, left_out: parsed.length - shown.length };
    });
}

/**
 * The size of a change: `13 files · +928 −232`.
 * @param {{ changed_files: number, additions: number, deletions: number }} totals
 */
export function size_text({ changed_files, additions, deletions }) {
    return `${changed_files} ${changed_files === 1 ? 'file' : 'files'} · +${additions} −${deletions}`;
}

/**
 * The section's data from GitHub's PR and files. The totals are the PR's own, so they stay
 * right when not every file was read or listed.
 * @param {Record<string, any>} pr GET /repos/{repo}/pulls/{n}
 * @param {Array<Record<string, any>>} files GET /repos/{repo}/pulls/{n}/files
 * @param {string} url the PR's address
 * @returns {PrChanges}
 */
export function pr_changes(pr, files, url, limits = LIMITS) {
    const shown = limit_files(files, url, limits);
    const sum = key => files.reduce((n, f) => n + (Number(f[key]) || 0), 0);
    const changed_files = typeof pr.changed_files === 'number' ? pr.changed_files : files.length;
    return {
        ok: true,
        url,
        state: pr.merged || pr.merged_at ? 'merged' : pr.state === 'closed' ? 'closed' : 'open',
        body: String(pr.body ?? ''),
        changed_files,
        additions: typeof pr.additions === 'number' ? pr.additions : sum('additions'),
        deletions: typeof pr.deletions === 'number' ? pr.deletions : sum('deletions'),
        files: shown,
        files_left_out: Math.max(0, changed_files - shown.length)
    };
}

/**
 * Reads a PR's changes. The page is public and its token reads private repos, so the repo is
 * read first and the PR and its files only when GitHub says it's public (`is_public_repo`): a
 * private repo's PR is never read. One page of files is enough: it holds what is listed.
 * Throws what `get` throws.
 * @param {(path: string) => Promise<any>} get a GitHub GET by path
 * @param {string} repo owner/name
 * @param {number} number the PR's
 * @returns {Promise<PrChanges | { ok: false, reason: 'private' }>}
 */
export async function read_pr_changes(get, repo, number) {
    const meta = await get(`/repos/${repo}`);
    if (!is_public_repo(meta)) return { ok: false, reason: 'private' };
    const path = `/repos/${repo}/pulls/${Number(number)}`;
    const [pr, files] = await Promise.all([get(path), get(`${path}/files?per_page=${LIMITS.files}`)]);
    return pr_changes(pr, files, `https://github.com/${repo}/pull/${Number(number)}`);
}
