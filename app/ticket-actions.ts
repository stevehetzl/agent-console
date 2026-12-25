'use server';

// Request changes on an agent's PR from a ticket's page (#227): the owner's words go back to
// the agents. It checks the session again (never the client's word) and takes the PR only if
// the stored boards or the live copy link it to that ticket, then writes to GitHub with the
// owner's own token, reading the PR there first. Nothing is written to InvokeDB; the stage
// follows on the copy's next refresh. The rules are lib/request-changes.mjs.
import { board_copy } from '@/lib/data';
import { check_request, check_text, send_request, type SendResult } from '@/lib/request-changes.mjs';
import { session, sign_in_config } from '@/lib/session';

const nothing = (error: string): SendResult => ({ ok: false, error, done: [], left: [] });

export async function request_changes(repo: string, ticket: number, pr: number, text: string): Promise<SendResult> {
    const who = await session();
    const owner = sign_in_config()?.owner ?? '';
    let copy: Awaited<ReturnType<typeof board_copy>> | null = null;
    if (who) {
        try {
            copy = await board_copy();
        } catch {
            return nothing('Couldn’t read the boards just now; nothing changed.');
        }
    }
    const checked = check_request({ session: who, owner, rows: copy?.rows ?? [], live: copy?.live, repo, ticket, pr });
    if (!checked.ok) return nothing(checked.error);
    if (!who) return nothing('Sign in as the owner to request changes.');
    const words = check_text(text);
    if (!words.ok) return nothing(words.error);
    return send_request({
        token: who.token,
        login: who.login,
        repo: checked.repo,
        pr: checked.pr,
        issue: checked.issue,
        text: words.text
    });
}
