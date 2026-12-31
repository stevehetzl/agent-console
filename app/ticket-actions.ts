'use server';

// Request changes on an agent's PR from a ticket's page (#227): the owner's words go back to
// the agents. It checks the session again (never the client's word) and takes the PR only if
// the stored boards or the live copy link it to that ticket, then writes to GitHub with the
// owner's own token, reading the PR there first. Nothing is written to InvokeDB; the stage
// follows on the copy's next refresh. The rules are lib/request-changes.mjs. And (#414) the
// owner's actions on a stuck ticket, by the same rules; those are lib/stuck.mjs.
import { agent_queues, board_copy, projects } from '@/lib/data';
import { agent_of } from '@/lib/pipeline-stage.mjs';
import { has_agent_queue } from '@/lib/projects.mjs';
import { check_request, check_text, send_request, type SendResult } from '@/lib/request-changes.mjs';
import { session, sign_in_config } from '@/lib/session';
import { check_reply, check_stuck_request, send_stuck, type SendResult as StuckResult } from '@/lib/stuck.mjs';
import { project_of_repo } from '@/lib/ticket.mjs';

const nothing = (error: string): SendResult => ({ ok: false, error, done: [], left: [] });

/**
 * "Reply and retry" (`retry`), "I'll do it myself" (`mine`) or "Give it to an agent" (`give`,
 * #420) on a ticket's panel. `number` is the issue or PR the panel was about, `seen` the
 * fingerprint of the issue's text it showed; GitHub must still agree.
 */
export async function unstick(
    repo: string,
    ticket: number,
    number: number,
    action: 'retry' | 'mine' | 'give',
    text: string,
    seen = ''
): Promise<StuckResult> {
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
    const checked = check_stuck_request({ session: who, owner, rows: copy?.rows ?? [], live: copy?.live, repo, ticket });
    if (!checked.ok) return nothing(checked.error);
    if (!who) return nothing('Sign in as the owner to do that.');
    const reply = check_reply(text);
    if (!reply.ok) return nothing(reply.error);
    let ci = 'ci';
    try {
        ci = project_of_repo(await projects(), checked.repo)?.ci_workflow || ci;
    } catch {
        // without the projects, every repo's CI is `ci`
    }
    return send_stuck({
        token: who.token,
        login: who.login,
        repo: checked.repo,
        issue: checked.issue,
        pr: checked.pr,
        number,
        action,
        text: reply.text,
        seen: String(seen),
        ci_workflows: [agent_of(ci)],
        has_queue: has_agent_queue(await agent_queues(), checked.repo)
    });
}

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
