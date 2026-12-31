'use server';

// The app's first write (#39): the owner adds or removes the `agent` label on an open issue from
// the Work table or the issue's ticket page (#410). It checks the session again (never the
// client's word), checks the issue against InvokeDB's copy of the boards (read only, never
// refreshed here), then writes to GitHub with the owner's own token. Nothing is written to
// InvokeDB; the toggle shows the change at once from this answer, and the copy catches up on its
// next refresh. `agent` is only added after GitHub says the issue isn't labelled `you` (#420).
// The rules are lib/label-toggle.mjs.
import { agent_queues, board_copy_rows } from '@/lib/data';
import { add_refusal, check_toggle, label_error, label_request } from '@/lib/label-toggle.mjs';
import { session, sign_in_config } from '@/lib/session';

export type ToggleResult = { ok: true; has: boolean } | { ok: false; error: string };

export async function toggle_agent_label(repo: string, number: number, add: boolean): Promise<ToggleResult> {
    const who = await session();
    const owner = sign_in_config()?.owner ?? '';
    let rows: unknown[] = [];
    if (who) {
        try {
            rows = await board_copy_rows();
        } catch {
            return { ok: false, error: 'Couldn’t read the boards just now; nothing changed.' };
        }
    }
    const queues = who ? await agent_queues() : null;
    const checked = check_toggle({ session: who, owner, rows, repo, number, add, queues });
    if (!checked.ok) return { ok: false, error: checked.error };
    if (!who) return { ok: false, error: 'Sign in as the owner to change labels.' };
    // Never `agent` beside `you`, where it would do nothing
    if (checked.add) {
        const refusal = await add_refusal({ token: who.token, repo: checked.repo, number: checked.number });
        if (refusal) return { ok: false, error: refusal };
    }

    const req = label_request(checked);
    let status: number;
    let message: unknown;
    try {
        const res = await fetch(`https://api.github.com${req.path}`, {
            method: req.method,
            headers: {
                Authorization: `Bearer ${who.token}`,
                Accept: 'application/vnd.github+json',
                'X-GitHub-Api-Version': '2022-11-28',
                'User-Agent': 'agent-console',
                ...(req.body ? { 'Content-Type': 'application/json' } : {})
            },
            body: req.body ? JSON.stringify(req.body) : undefined,
            cache: 'no-store'
        });
        status = res.status;
        if (status === 404) {
            // Tells "the label isn't there" from "the token can't see the repo" (label_error).
            message = await res
                .json()
                .then((b: { message?: unknown } | null) => b?.message)
                .catch(() => undefined);
        }
    } catch {
        return { ok: false, error: 'Couldn’t reach GitHub; nothing changed.' };
    }
    const error = label_error(status, checked.add, message);
    return error ? { ok: false, error } : { ok: true, has: checked.add };
}
