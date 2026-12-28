'use client';

// The teardown checklist (#373): the deletions the owner does on GitHub, Vercel and their own
// computers (#381), then the console's own, which unlocks once GitHub answers 404 for the repo
// and the project's name is typed. The Server Action checks it all again. The rules are
// lib/teardown.mjs.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { remove_torn_down_project } from '@/app/teardown-actions';
import {
    board_settings_url,
    BRIDGE_CLONE_MINUTES,
    checkout_folder,
    name_matches,
    repo_settings_url,
    VERCEL_TEAM,
    vercel_settings_url,
    type RepoState
} from '@/lib/teardown.mjs';

const REPO_BADGES: Record<RepoState, [string, string]> = {
    gone: ['good', 'done'],
    exists: ['owner', 'still there'],
    unknown: ['critical', 'couldn’t check']
};

export function TeardownChecklist({
    slug,
    repo,
    state,
    error,
    board,
    vercel,
    href,
    removed
}: {
    slug: string;
    repo: string;
    state: RepoState;
    error: string | null;
    board: { number: number; title: string | null } | null;
    /** Null when it isn't known */
    vercel: boolean | null;
    /** This page with its links in the URL */
    href: string;
    /** The `projects` row is already gone */
    removed: boolean;
}) {
    const router = useRouter();
    const [vercel_done, set_vercel_done] = useState(false);
    const [board_done, set_board_done] = useState(false);
    const [checkouts_done, set_checkouts_done] = useState(false);
    const [typed, set_typed] = useState('');
    const [refused, set_refused] = useState<string | null>(null);
    const [sent, set_sent] = useState(false);
    const [checking, check] = useTransition();
    const [removing, remove] = useTransition();
    const gone = removed || sent;

    // So a reload after the repo is deleted still has its board and Vercel links
    useEffect(() => {
        if (`${location.pathname}${location.search}` !== href) window.history.replaceState(null, '', href);
    }, [href]);

    const send = () => {
        set_refused(null);
        remove(async () => {
            try {
                const result = await remove_torn_down_project(slug, repo, typed);
                if (result.ok) set_sent(true);
                else set_refused(result.error);
            } catch {
                set_refused('No answer from the console, so it may or may not have been removed. Reload to see.');
            }
        });
    };

    const [tone, word] = REPO_BADGES[state];
    return (
        <section className="card teardown" aria-labelledby="steps-title">
            <h2 id="steps-title">Checklist</h2>
            <ol className="teardown-steps">
                <li>
                    <h3>
                        Delete the repo <span className={`label tone-${tone}`}>{word}</span>
                    </h3>
                    {state !== 'gone' && (
                        <p>
                            <a href={repo_settings_url(repo)} target="_blank" rel="noreferrer">
                                {repo} settings
                            </a>
                            : the delete button is at the bottom of the page.
                        </p>
                    )}
                    {state === 'unknown' && <p className="request-error">{error}.</p>}
                    {state !== 'gone' && (
                        <p>
                            <button type="button" onClick={() => check(() => router.refresh())} disabled={checking}>
                                {checking ? 'Checking…' : 'Check again'}
                            </button>
                        </p>
                    )}
                </li>
                <li>
                    <h3>Delete the Vercel project</h3>
                    {vercel === false ? (
                        <p className="muted">
                            Found no Vercel deployment or vercel.app site for it. To make sure, see the{' '}
                            <a href={`https://vercel.com/${VERCEL_TEAM}`} target="_blank" rel="noreferrer">
                                team’s projects
                            </a>
                            .
                        </p>
                    ) : (
                        <>
                            <p>
                                <a href={vercel_settings_url(repo)} target="_blank" rel="noreferrer">
                                    Vercel project settings
                                </a>
                                {vercel === null && <span className="muted"> (if it has one)</span>}
                            </p>
                            <label className="teardown-tick">
                                <input
                                    type="checkbox"
                                    checked={vercel_done}
                                    onChange={e => set_vercel_done(e.target.checked)}
                                />
                                Deleted
                            </label>
                        </>
                    )}
                </li>
                <li>
                    <h3>Delete the board</h3>
                    {board ? (
                        <>
                            <p>
                                <a href={board_settings_url(repo, board.number)} target="_blank" rel="noreferrer">
                                    Settings of {board.title ?? `project #${board.number}`}
                                </a>
                            </p>
                            <label className="teardown-tick">
                                <input
                                    type="checkbox"
                                    checked={board_done}
                                    onChange={e => set_board_done(e.target.checked)}
                                />
                                Deleted
                            </label>
                        </>
                    ) : (
                        <p className="muted">
                            Found no board for it. To make sure, see{' '}
                            <a
                                href={`https://github.com/${repo.split('/')[0]}?tab=projects`}
                                target="_blank"
                                rel="noreferrer"
                            >
                                your projects
                            </a>
                            .
                        </p>
                    )}
                </li>
                <li>
                    <h3>Delete the local checkouts</h3>
                    <p>
                        The console can’t do this. Delete <code>{checkout_folder(repo)}</code> on every computer
                        that has one.
                    </p>
                    <p>
                        First check each for work that was never pushed (uncommitted changes, stashes, local
                        branches), and save anything you want from it: once the repo is deleted, the checkout can
                        be the only copy.
                    </p>
                    <label className="teardown-tick">
                        <input
                            type="checkbox"
                            checked={checkouts_done}
                            onChange={e => set_checkouts_done(e.target.checked)}
                        />
                        Deleted
                    </label>
                </li>
                <li>
                    <h3>
                        Remove it from agent-console {gone && <span className="label tone-good">done</span>}
                    </h3>
                    {gone ? (
                        <p role="status">
                            <code>{slug}</code> is no longer a project here.{' '}
                            <Link href="/projects/new">New project</Link> takes the name again once the repo, the
                            Vercel project and the board are gone. Delete the local checkouts first too, and give
                            the bridge about {BRIDGE_CLONE_MINUTES} minutes from deleting the repo to delete its
                            clone. <Link href="/admin">Back to Admin</Link>
                        </p>
                    ) : (
                        <form
                            onSubmit={e => {
                                e.preventDefault();
                                send();
                            }}
                        >
                            <label className="teardown-name">
                                <span>
                                    Type <code>{slug}</code> to confirm
                                </span>
                                <input
                                    value={typed}
                                    onChange={e => set_typed(e.target.value)}
                                    autoCapitalize="none"
                                    autoComplete="off"
                                    spellCheck={false}
                                    disabled={removing}
                                />
                            </label>
                            <p>
                                <button
                                    type="submit"
                                    disabled={removing || state !== 'gone' || !name_matches(typed, slug)}
                                >
                                    {removing ? 'Removing…' : 'Remove project'}
                                </button>
                                {state !== 'gone' && <span className="muted"> Delete the repo first.</span>}
                            </p>
                            {refused && (
                                <p className="request-error" role="alert">
                                    {refused}
                                </p>
                            )}
                        </form>
                    )}
                </li>
            </ol>
        </section>
    );
}
