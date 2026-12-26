// The Library's reads from GitHub (#228), with GITHUB_READ_TOKEN. Server-only, and the repos
// include private ones while the console is public: every caller checks `session()` first,
// nothing here is `'use cache'` or stored (`cache: 'no-store'`; React's `cache` lasts one
// request), nothing is logged, and an error says only GitHub's status, never a path.
import 'server-only';
import { cache } from 'react';
import { docs_of_tree, images_of_tree, parse_times, times_query, type Doc, type Readers } from './library.mjs';

const API = 'https://api.github.com';

/** How long the request for the documents' times may take before the tree shows without them. */
const TIMES_TIMEOUT_MS = 8000;

/** How long a tree or a document may take, so one repo that hangs doesn't hold the rest. */
const READ_TIMEOUT_MS = 10_000;

/** A read GitHub refused: its status is all it says (lib/library.mjs `github_failure`). */
export class GitHubError extends Error {
    constructor(readonly status: number) {
        super(`GitHub answered HTTP ${status}`);
    }
}

/** Whether there's a token to read the private repos with. */
export function can_read_library(): boolean {
    return Boolean(process.env.GITHUB_READ_TOKEN);
}

async function github(path: string, init: RequestInit & { accept?: string } = {}): Promise<Response> {
    const { accept = 'application/vnd.github+json', ...rest } = init;
    const res = await fetch(`${API}${path}`, {
        signal: AbortSignal.timeout(READ_TIMEOUT_MS),
        ...rest,
        cache: 'no-store',
        headers: {
            accept,
            authorization: `Bearer ${process.env.GITHUB_READ_TOKEN}`,
            'x-github-api-version': '2022-11-28'
        }
    });
    if (!res.ok) throw new GitHubError(res.status);
    return res;
}

/** A repo's documents and pictures, from its own tree; `truncated` when GitHub cut it short. */
export const library_tree = cache(async (repo: string): Promise<{ docs: Doc[]; images: Doc[]; truncated: boolean }> => {
    const res = await github(`/repos/${repo}/git/trees/HEAD?recursive=1`);
    const tree = (await res.json()) as { tree: Parameters<typeof docs_of_tree>[0]; truncated?: boolean };
    return { docs: docs_of_tree(tree.tree), images: images_of_tree(tree.tree), truncated: Boolean(tree.truncated) };
});

/** When each of a repo's documents last changed, in one request; none when that read fails. */
export async function library_times(repo: string, paths: string[]): Promise<Record<string, string>> {
    if (!paths.length) return {};
    try {
        const res = await github('/graphql', {
            method: 'POST',
            body: JSON.stringify(times_query(paths, repo)),
            signal: AbortSignal.timeout(TIMES_TIMEOUT_MS)
        });
        const answer = (await res.json()) as { data?: unknown };
        return parse_times(answer.data, paths);
    } catch {
        return {};
    }
}

/** A document's text, by the blob the tree names (so only a file of the tree is ever read). */
export async function library_text(repo: string, sha: string): Promise<string> {
    const res = await github(`/repos/${repo}/git/blobs/${encodeURIComponent(sha)}`, {
        accept: 'application/vnd.github.raw+json'
    });
    return res.text();
}

/**
 * A picture's bytes, by the blob the tree names (#274). Read whole here: the timeout covers the
 * body too, so passing GitHub's stream on would also time the browser's download and cut it off.
 */
export async function library_bytes(repo: string, sha: string): Promise<ArrayBuffer> {
    const res = await github(`/repos/${repo}/git/blobs/${encodeURIComponent(sha)}`, {
        accept: 'application/vnd.github.raw+json'
    });
    return res.arrayBuffer();
}

/** When one document last changed, or null when that read fails. */
export async function library_changed(repo: string, path: string): Promise<string | null> {
    try {
        const res = await github(`/repos/${repo}/commits?per_page=1&path=${encodeURIComponent(path)}`);
        const commits = (await res.json()) as { commit?: { committer?: { date?: string } } }[];
        return commits[0]?.commit?.committer?.date ?? null;
    } catch {
        return null;
    }
}

/** What the two tabs' trees are read with (lib/library.mjs `context_side`, `instructions_side`). */
export const library_readers: Readers = { tree: library_tree, text: library_text, times: library_times };
