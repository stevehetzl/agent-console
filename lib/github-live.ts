// Live reads from GitHub for the Admin page (#79): the hourly collect's runs, cached a minute;
// and a ticket's body (#222) and its PR's changes (#232) for its page on Work, only from a
// public repo.
// Server-only: GITHUB_READ_TOKEN (a classic token with `repo` and `read:project`, used only to
// read) must never reach the browser. Work's live runs and open PRs (#50) aren't read here any
// more: the boards' refresh copies them into InvokeDB (#81, lib/live-copy.mjs).
import 'server-only';
import { cacheLife } from 'next/cache';
import { read_pr_changes, type PrChanges } from './changes.mjs';
import { read_stuck, type StuckRead } from './stuck.mjs';
import { is_public_repo, ticket_body } from './ticket.mjs';

const API = 'https://api.github.com';

/** A GitHub GET; with an empty token it's unauthenticated (public repos only). */
async function get<T>(token: string, path: string): Promise<T> {
    const headers: Record<string, string> = {
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28'
    };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`${API}${path}`, { headers });
    if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`);
    return (await res.json()) as T;
}

interface CollectRun {
    id: number;
    status: string;
    conclusion: string | null;
    created_at: string;
    updated_at: string;
    html_url: string;
    event: string;
}

export interface CollectRuns {
    runs: CollectRun[];
    /** The steps of the newest finished run's first job, null when they couldn't be read. */
    steps: { name: string; status?: string; conclusion: string | null }[] | null;
}

/**
 * The Admin page's look at the hourly collect (#79): the last runs of `workflow` in `repo` and
 * the steps of the newest finished one (whether its Collect step ran or was skipped). Two
 * GitHub calls, cached a minute. The repo is public, so without GITHUB_READ_TOKEN it reads
 * GitHub unauthenticated. Throws on a GitHub error.
 */
export async function collect_runs(repo: string, workflow: string): Promise<CollectRuns> {
    'use cache';
    cacheLife({ stale: 60, revalidate: 60, expire: 300 });
    const token = process.env.GITHUB_READ_TOKEN || '';
    const answer = await get<{ workflow_runs: CollectRun[] }>(
        token,
        `/repos/${repo}/actions/workflows/${encodeURIComponent(workflow)}/runs?per_page=10`
    );
    const runs = answer.workflow_runs.map(r => ({
        id: r.id,
        status: r.status,
        conclusion: r.conclusion,
        created_at: r.created_at,
        updated_at: r.updated_at,
        html_url: r.html_url,
        event: r.event
    }));
    const last = runs.find(r => r.status === 'completed');
    let steps: CollectRuns['steps'] = null;
    if (last) {
        try {
            const jobs = await get<{ jobs: { steps?: NonNullable<CollectRuns['steps']> }[] }>(
                token,
                `/repos/${repo}/actions/runs/${last.id}/jobs`
            );
            steps = (jobs.jobs[0]?.steps || []).map(s => ({
                name: s.name,
                status: s.status,
                conclusion: s.conclusion
            }));
        } catch {
            // the runs alone still say how it went
        }
    }
    return { runs, steps };
}

export type TicketBody = { ok: true; body: string } | { ok: false; reason: 'private' | 'error' };

/**
 * A ticket's body for its page on Work (#222), cached a minute. The page is public and
 * GITHUB_READ_TOKEN reads private repos, so the repo is read first and the issue (a PR is an
 * issue here too) only when GitHub says the repo is public (`is_public_repo`): a private
 * repo's body is never read. Throws on a GitHub error, so a failure isn't cached.
 */
export async function ticket_body_read(repo: string, number: number): Promise<TicketBody> {
    'use cache';
    cacheLife({ stale: 60, revalidate: 60, expire: 300 });
    const token = process.env.GITHUB_READ_TOKEN || '';
    const meta = await get<{ private?: boolean; visibility?: string }>(token, `/repos/${repo}`);
    if (!is_public_repo(meta)) return { ok: false, reason: 'private' };
    const issue = await get<{ body?: string | null }>(token, `/repos/${repo}/issues/${number}`);
    return ticket_body(meta, issue) as TicketBody;
}

/**
 * Why a stuck ticket waits (#414), for its page's visitors, cached a minute. Like
 * `ticket_body_read`, a private repo's comments are never read (`read_stuck`). The signed-in
 * owner's read is uncached, with their own token (the page's read.ts). Throws on a GitHub error.
 */
export async function stuck_read(repo: string, issue: number | null, pr: number | null): Promise<StuckRead> {
    'use cache';
    cacheLife({ stale: 60, revalidate: 60, expire: 300 });
    const token = process.env.GITHUB_READ_TOKEN || '';
    // The cache above is the only one: `read_stuck`'s reads ask fetch for none of its own
    const plain = (url: string | URL | Request, init?: RequestInit) => fetch(url, { ...init, cache: undefined });
    const read = (await read_stuck({ fetch: plain as typeof fetch, token, repo, issue, pr })) as StuckRead;
    // The comments themselves aren't shown to a visitor, so they aren't kept
    return read.public ? { ...read, comments: [] } : read;
}

export type ChangesRead = PrChanges | { ok: false; reason: 'private' | 'error' };

/**
 * A PR's description, size and patches for the Changes section of a ticket's page (#232),
 * cached a minute, already cut to the page's limits. Like `ticket_body_read`, a private repo's
 * PR is never read (`read_pr_changes`). Throws on a GitHub error, so a failure isn't cached.
 */
export async function pr_changes_read(repo: string, number: number): Promise<ChangesRead> {
    'use cache';
    cacheLife({ stale: 60, revalidate: 60, expire: 300 });
    const token = process.env.GITHUB_READ_TOKEN || '';
    return read_pr_changes((path: string) => get(token, path), repo, number) as Promise<ChangesRead>;
}
