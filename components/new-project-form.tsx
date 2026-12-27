'use client';

// The New project form (#334): the Server Action checks everything and dispatches the workflow,
// then the URL names the request and the page shows its progress. One start at a time, so a
// double click starts one run. The rules are lib/new-project.mjs.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { start_new_project } from '@/app/new-project-actions';
import { DESCRIPTION_MAX, FACTORY_WORKFLOW_URL, NAME_MAX, type StartResult } from '@/lib/new-project.mjs';

export function NewProjectForm() {
    const router = useRouter();
    const [name, set_name] = useState('');
    const [description, set_description] = useState('');
    const [vercel, set_vercel] = useState(true);
    const [busy, set_busy] = useState(false);
    const [refused, set_refused] = useState<Extract<StartResult, { ok: false }> | null>(null);
    // Set at once, before the button has rendered disabled
    const sending = useRef(false);

    const send = async () => {
        if (sending.current) return;
        sending.current = true;
        set_busy(true);
        set_refused(null);
        try {
            const result = await start_new_project(name.trim(), description, vercel);
            // Started: the button stays off until the progress takes this form's place
            if (result.ok) {
                router.replace(result.href);
                return;
            }
            set_refused(result);
        } catch {
            set_refused({
                ok: false,
                error: 'No answer from the console, so it may or may not have started. Check before starting again.',
                rerun: true
            });
        }
        sending.current = false;
        set_busy(false);
    };

    return (
        <form
            className="card new-project"
            onSubmit={e => {
                e.preventDefault();
                send();
            }}
        >
            <label>
                Name
                <input
                    value={name}
                    onChange={e => set_name(e.target.value)}
                    maxLength={NAME_MAX}
                    required
                    autoCapitalize="none"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="my-app"
                    disabled={busy}
                />
                <span className="muted">Lower-case letters, digits and hyphens. The repo will be public.</span>
            </label>
            <label>
                Description
                <input
                    value={description}
                    onChange={e => set_description(e.target.value)}
                    maxLength={DESCRIPTION_MAX}
                    required
                    autoComplete="off"
                    placeholder="One line about it"
                    disabled={busy}
                />
            </label>
            <label className="new-project-check">
                <input type="checkbox" checked={vercel} onChange={e => set_vercel(e.target.checked)} disabled={busy} />
                Deploy to Vercel
            </label>
            <div>
                <button type="submit" disabled={busy}>
                    {busy ? 'Starting…' : 'Start project'}
                </button>
            </div>
            {refused && (
                <p className="request-error" role="alert">
                    {refused.error}{' '}
                    {refused.follow && <Link href={refused.follow}>Follow the run</Link>}
                    {refused.rerun && <a href={FACTORY_WORKFLOW_URL}>New project on GitHub</a>}
                </p>
            )}
        </form>
    );
}
