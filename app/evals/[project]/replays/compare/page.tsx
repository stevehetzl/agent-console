import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { ReplayCompare, ReplayNote } from '@/components/replay-compare';
import { project as get_project } from '@/lib/data';
import { is_sandbox_project } from '@/lib/projects.mjs';
import { replay_href } from '@/lib/replay.mjs';

export const metadata: Metadata = { title: 'Replay · Evals · agent-console' };

type Props = PageProps<'/evals/[project]/replays/compare'>;

function one(v: string | string[] | undefined): string | undefined {
    return Array.isArray(v) ? v[0] : v;
}

/**
 * The replay comparison opened from a project's Replays tab (#212): the same page as
 * `/evals/replay`, under the project's header and tabs, so the Project menu and the URL keep
 * the project it came from.
 */
export default function ProjectReplayPage({ params, searchParams }: Props) {
    return (
        <>
            <ReplayNote />
            <Suspense fallback={<p className="empty">Loading the replays…</p>}>
                <Compare params={params} searchParams={searchParams} />
            </Suspense>
        </>
    );
}

async function Compare({ params, searchParams }: Pick<Props, 'params' | 'searchParams'>) {
    await connection();
    const [{ project: slug }, query] = await Promise.all([params, searchParams]);
    const asked = { a: one(query.a), b: one(query.b) };
    const p = await get_project(slug);
    if (!p) notFound();
    // The sandbox isn't a project (#209): its comparison is the one with no project
    if (is_sandbox_project(p)) redirect(replay_href(asked));
    return <ReplayCompare asked={asked} action={replay_href({}, p.project)} repo={p.repo} />;
}
