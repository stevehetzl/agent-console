'use client';

// How a New project run is going (#334): its jobs and steps, then what it made or where it
// failed. The server reads GitHub; this asks for the page again every 5 seconds while the run
// goes and the tab is visible, keeping the last good read on screen over a failed one.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import {
    FACTORY_WORKFLOW_URL,
    keeps_polling,
    MISSING_FOR_MS,
    POLL_MS,
    type Progress,
    type State
} from '@/lib/new-project.mjs';

const TONES: Record<State, string> = {
    waiting: 'muted',
    running: 'running',
    succeeded: 'good',
    failed: 'critical',
    cancelled: 'owner',
    skipped: 'muted'
};

function Badge({ state }: { state: State }) {
    return <span className={`label tone-${TONES[state]}`}>{state}</span>;
}

export function NewProjectProgress({ name, owner, view }: { name: string; owner: string; view: Progress }) {
    const router = useRouter();
    const [good, set_good] = useState(view);
    // Adjusted while rendering (React's "information from previous renders" pattern)
    if (view.state !== 'unreadable' && view !== good) set_good(view);
    const shown = view.state === 'unreadable' ? good : view;

    const [gave_up, set_gave_up] = useState(false);
    const missing = shown.state === 'missing';
    useEffect(() => {
        if (!missing) return;
        const t = setTimeout(() => set_gave_up(true), MISSING_FOR_MS);
        return () => clearTimeout(t);
    }, [missing]);

    const polling = keeps_polling(shown.state, gave_up);
    const [, start] = useTransition();
    useEffect(() => {
        if (!polling) return;
        let timer: ReturnType<typeof setInterval> | null = null;
        const refresh = () => start(() => router.refresh());
        const arm = () => {
            if (timer) clearInterval(timer);
            timer = document.visibilityState === 'visible' ? setInterval(refresh, POLL_MS) : null;
        };
        const on_visible = () => {
            if (document.visibilityState === 'visible') refresh();
            arm();
        };
        arm();
        document.addEventListener('visibilitychange', on_visible);
        return () => {
            if (timer) clearInterval(timer);
            document.removeEventListener('visibilitychange', on_visible);
        };
    }, [polling, router]);

    const run = shown.state === 'missing' || shown.state === 'unreadable' ? null : shown;
    return (
        <section className="card new-project-run" aria-label={`New project ${name}`}>
            <h2 role="status">
                {name} {run && <Badge state={run.state} />}
            </h2>
            {view.state === 'unreadable' && (
                <p className="request-error" role="alert">
                    {view.error}
                </p>
            )}
            {missing && !gave_up && <p className="muted">Waiting for GitHub to list the run…</p>}
            {missing && gave_up && (
                <p>
                    GitHub lists no run for this request. Check{' '}
                    <a href={FACTORY_WORKFLOW_URL}>New project on GitHub</a> before{' '}
                    <Link href="/projects/new">starting again</Link>.
                </p>
            )}
            {run && (
                <>
                    {run.jobs.map(job => (
                        <div key={job.name} className="run-job">
                            <h3>
                                {job.name} <Badge state={job.state} />
                            </h3>
                            <ol>
                                {job.steps.map(step => (
                                    <li key={step.number}>
                                        <Badge state={step.state} />
                                        <span>{step.name}</span>
                                    </li>
                                ))}
                            </ol>
                        </div>
                    ))}
                    {run.state === 'failed' && (
                        <>
                            <p className="request-error" role="alert">
                                {run.failed?.step
                                    ? `Failed at the step “${run.failed.step}” of the job “${run.failed.job}”.`
                                    : `The run ended without success (${run.conclusion ?? 'no reason given'}).`}
                            </p>
                            <p>
                                To finish it, run <a href={FACTORY_WORKFLOW_URL}>New project on GitHub</a> again
                                with the same name: it skips what’s done.
                            </p>
                        </>
                    )}
                    {run.made && (
                        <>
                            {run.made.error && (
                                <p className="request-error" role="alert">
                                    {run.made.error}
                                </p>
                            )}
                            <ul>
                                {run.made.repo && (
                                    <li>
                                        <a href={run.made.repo}>GitHub repo</a>
                                    </li>
                                )}
                                <li>
                                    {run.made.board ? (
                                        <a href={run.made.board}>Board</a>
                                    ) : (
                                        <>
                                            Couldn’t find its board: see{' '}
                                            <a href={`https://github.com/${owner}?tab=projects`}>your projects</a>.
                                        </>
                                    )}
                                </li>
                                {run.made.live ? (
                                    <li>
                                        <a href={run.made.live}>Live site</a>
                                    </li>
                                ) : (
                                    !run.made.error && <li className="muted">No live site: the repo has no homepage.</li>
                                )}
                            </ul>
                            <p>
                                The remaining steps will appear in Needs you on <Link href="/boards">Work</Link>.
                            </p>
                        </>
                    )}
                    <p>
                        <a href={run.url}>The run on GitHub</a>
                        {polling && <span className="muted"> · refreshes every {POLL_MS / 1000} seconds</span>}
                    </p>
                </>
            )}
        </section>
    );
}
