// The Library's reads from GitHub (#228), with GITHUB_READ_TOKEN. Server-only, and the repo is
// private while the console is public: every caller checks `session()` first, nothing here is
// `'use cache'` or stored (`cache: 'no-store'`; React's `cache` lasts one request), nothing is
// logged, and an error says only GitHub's status, never a path.
import 'server-only';
import { cache } from 'react';
import { LIBRARY_REPO, docs_of_tree, parse_times, times_query, type Doc } from './library.mjs';

const API = 'https://api.github.com';

/** How long the request for the documents' times may take before the tree shows without them. */
const TIMES_TIMEOUT_MS = 8000;

/** Whether there's a token to read the private repo with. */
export function can_read_library(): boolean {
    return Boolean(process.env.GITHUB_READ_TOKEN);
}

async function github(path: string, init: RequestInit & { accept?: string } = {}): Promise<Response> {
    const { accept = 'application/vnd.github+json', ...rest } = init;
    const res = await fetch(`${API}${path}`, {
        ...rest,
        cache: 'no-store',
        headers: {
            accept,
            authorization: `Bearer ${process.env.GITHUB_READ_TOKEN}`,
            'x-github-api-version': '2022-11-28'
        }
    });
    if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status}`);
    return res;
}

/** The repo's documents, from its own tree; `truncated` when GitHub cut the tree short. */
export const library_tree = cache(async (): Promise<{ docs: Doc[]; truncated: boolean }> => {
    const res = await github(`/repos/${LIBRARY_REPO}/git/trees/HEAD?recursive=1`);
    const tree = (await res.json()) as { tree: Parameters<typeof docs_of_tree>[0]; truncated?: boolean };
    return { docs: docs_of_tree(tree.tree), truncated: Boolean(tree.truncated) };
});

/** When each document last changed, in one request; none of them when that read fails. */
export async function library_times(paths: string[]): Promise<Record<string, string>> {
    if (!paths.length) return {};
    try {
        const res = await github('/graphql', {
            method: 'POST',
            body: JSON.stringify(times_query(paths)),
            signal: AbortSignal.timeout(TIMES_TIMEOUT_MS)
        });
        const answer = (await res.json()) as { data?: unknown };
        return parse_times(answer.data, paths);
    } catch {
        return {};
    }
}

/** A document's text, by the blob the tree names (so only a file of the tree is ever read). */
export async function library_text(sha: string): Promise<string> {
    const res = await github(`/repos/${LIBRARY_REPO}/git/blobs/${encodeURIComponent(sha)}`, {
        accept: 'application/vnd.github.raw+json'
    });
    return res.text();
}

/** When one document last changed, or null when that read fails. */
export async function library_changed(path: string): Promise<string | null> {
    try {
        const res = await github(`/repos/${LIBRARY_REPO}/commits?per_page=1&path=${encodeURIComponent(path)}`);
        const commits = (await res.json()) as { commit?: { committer?: { date?: string } } }[];
        return commits[0]?.commit?.committer?.date ?? null;
    } catch {
        return null;
    }
}
