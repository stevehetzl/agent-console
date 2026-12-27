'use server';

// Starts a new project from /projects/new (#334): dispatches this repo's New project workflow
// with the owner's own token. It checks the session again (never the page's word) and everything
// else before anything is dispatched. Nothing is written to InvokeDB here: the workflow adds the
// project. The rules are lib/new-project.mjs.
import { randomUUID } from 'node:crypto';
import { start_project, type StartResult } from '@/lib/new-project.mjs';
import { session, sign_in_config } from '@/lib/session';

export async function start_new_project(name: string, description: string, vercel: boolean): Promise<StartResult> {
    return start_project({
        session: await session(),
        owner: sign_in_config()?.owner ?? '',
        read_token: process.env.GITHUB_READ_TOKEN || '',
        name,
        description,
        vercel,
        request: randomUUID()
    });
}
