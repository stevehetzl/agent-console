import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { ReplayCompare, ReplayNote } from '@/components/replay-compare';
import { project_path, repo_url } from '@/lib/format';
import { REPLAY_PROJECT, SLUG } from '@/lib/projects.mjs';
import { replay_href, SANDBOX_REPO } from '@/lib/replay.mjs';

export const metadata: Metadata = { title: 'Replay · Evals · agent-console' };

type Props = PageProps<'/evals/replay'>;

function one(v: string | string[] | undefined): string | undefined {
    return Array.isArray(v) ? v[0] : v;
}

/**
 * The replay comparison with no project chosen (#107). A static segment, so it takes
 * `/evals/replay` from the `replay` project's overview; its other tabs stay. The sandbox is
 * named only as where replays run (#212), never as the page's project; opened from a project's
 * Replays tab the comparison is at `/evals/<project>/replays/compare`, and `?project=<slug>`
 * here goes there.
 */
export default function ReplayPage({ searchParams }: Props) {
    return (
        <>
            <header className="project-header">
                <h1>Replay</h1>
                <p className="sub">
                    Where replays run: <a href={repo_url(SANDBOX_REPO)}>{SANDBOX_REPO}</a> (
                    <Link href={project_path(REPLAY_PROJECT, '/runs')}>its runs</Link>)
                </p>
            </header>
            <ReplayNote />
            <Suspense fallback={<p className="empty">Loading the replays…</p>}>
                <Replay searchParams={searchParams} />
            </Suspense>
        </>
    );
}

async function Replay({ searchParams }: Pick<Props, 'searchParams'>) {
    await connection();
    const query = await searchParams;
    const asked = { a: one(query.a), b: one(query.b) };
    const project = one(query.project);
    if (project && SLUG.test(project) && project !== REPLAY_PROJECT) {
        redirect(replay_href(asked, project));
    }
    return <ReplayCompare asked={asked} action="/evals/replay" />;
}
