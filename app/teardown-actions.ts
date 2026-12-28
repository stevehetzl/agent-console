'use server';

// The last step of tearing a project down (#373): removes its `projects` row. It checks the
// session again (never the page's word), the protected repos, the typed name and that GitHub
// answers 404 for the repo, then deletes that one row. The rules are lib/teardown.mjs.
import { updateTag } from 'next/cache';
import { project_row_deleter, project_rows, PROJECTS_TAG } from '@/lib/data';
import { session, sign_in_config } from '@/lib/session';
import { remove_project, type RemoveResult } from '@/lib/teardown.mjs';

export async function remove_torn_down_project(slug: string, repo: string, typed: string): Promise<RemoveResult> {
    const result = await remove_project({
        session: await session(),
        owner: sign_in_config()?.owner ?? '',
        read_token: process.env.GITHUB_READ_TOKEN || '',
        slug,
        repo,
        typed,
        read_rows: project_rows,
        delete_row: project_row_deleter()
    });
    // Evals, Runs and the rest drop it at once rather than in a few minutes
    if (result.ok) updateTag(PROJECTS_TAG);
    return result;
}
