import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { NewProjectForm } from '@/components/new-project-form';
import { NewProjectProgress } from '@/components/new-project-progress';
import { parse_progress, read_progress } from '@/lib/new-project.mjs';
import { session } from '@/lib/session';

export const metadata: Metadata = { title: 'New project · agent-console' };

type Props = PageProps<'/projects/new'>;

/**
 * New project (#334), for the owner only: a form that starts the New project workflow, or, with
 * a request in the URL, how that run is going. The page checks `session()` itself and reads the
 * run here, with the owner's token, which never reaches the browser.
 */
export default function NewProjectPage({ searchParams }: Props) {
    return (
        <>
            <nav aria-label="Breadcrumb" className="breadcrumb">
                <ol>
                    <li>
                        <Link href="/boards">Work</Link>
                    </li>
                    <li>
                        <span className="crumb-sep" aria-hidden="true">
                            &gt;
                        </span>
                        <span aria-current="page">New project</span>
                    </li>
                </ol>
            </nav>
            <h1>New project</h1>
            <p className="page-note">
                A repo for the agent pipeline, with its board, workflows and, if you like, a site on
                Vercel.
            </p>
            <Suspense fallback={<p className="empty">Loading…</p>}>
                <Owner searchParams={searchParams} />
            </Suspense>
        </>
    );
}

async function Owner({ searchParams }: Pick<Props, 'searchParams'>) {
    await connection();
    const who = await session();
    if (!who) {
        return (
            <div className="card empty">
                The owner names a project here, and a workflow sets it all up while this page shows each step.
                Only they can start one.
            </div>
        );
    }
    const asked = parse_progress(await searchParams);
    if (!asked) return <NewProjectForm />;
    const view = await read_progress({
        token: who.token,
        read_token: process.env.GITHUB_READ_TOKEN || '',
        owner: who.login,
        ...asked
    });
    return <NewProjectProgress key={asked.request} name={asked.name} owner={who.login} view={view} />;
}
