import Link from 'next/link';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { ProjectTabs } from '@/components/project-tabs';
import { project as get_project } from '@/lib/data';
import { project_path, repo_url } from '@/lib/format';
import { is_sandbox_project } from '@/lib/projects.mjs';
import { replay_href } from '@/lib/replay.mjs';
import { SCORECARD_PROJECT } from '@/lib/scorecards.mjs';

type Props = LayoutProps<'/evals/[project]'>;

/**
 * Every project page sits under its header: name, the repo, and its tabs (the picker above it
 * is the Evals layout's). Its description is on its overview.
 */
export default function ProjectLayout({ children, params }: Props) {
    return (
        <>
            <Suspense fallback={<HeaderShell />}>
                <ProjectHeader params={params} />
            </Suspense>
            {children}
        </>
    );
}

async function ProjectHeader({ params }: { params: Props['params'] }) {
    await connection();
    const { project: slug } = await params;
    const p = await get_project(slug);
    // An unknown project: the page itself answers not found
    if (!p) return null;
    // The replay sandbox isn't a project (#209, #212): named as where replays run
    if (is_sandbox_project(p)) {
        return (
            <header className="project-header">
                <h1>Replay sandbox</h1>
                <p className="sub">
                    Where replays run: <a href={repo_url(p.repo)}>{p.repo}</a> ·{' '}
                    <Link href={replay_href()}>Compare replays</Link>
                </p>
                <ProjectTabs base={project_path(p.project)} />
            </header>
        );
    }
    return (
        <header className="project-header">
            <h1>{p.name}</h1>
            <p className="sub">
                <a href={repo_url(p.repo)}>{p.repo}</a>
            </p>
            <ProjectTabs
                base={project_path(p.project)}
                scorecards={p.project === SCORECARD_PROJECT}
            />
        </header>
    );
}

function HeaderShell() {
    return (
        <header className="project-header">
            <h1>&nbsp;</h1>
            <p className="sub">&nbsp;</p>
        </header>
    );
}
