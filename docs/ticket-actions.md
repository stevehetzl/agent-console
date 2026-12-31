# The owner's writes on tickets

Covers the `agent` toggle (`lib/label-toggle.mjs`, `app/work-actions.ts`), Request changes (`lib/request-changes.mjs`), stuck tickets and handing one over
(`lib/stuck.mjs`, both in `app/ticket-actions.ts`), and Create (`lib/issue-create.mjs`, `lib/issue-actions.ts`, `lib/draft-*.mjs`, `components/draft-batch.tsx`).

## Rules for all of them

- The app has six writes: these four, New project's dispatch and teardown ([projects.md](projects.md)). Each action calls `session()` itself and acts with
  the owner's token.
- The repo and number (for Create, the repo) must be in the **stored** copy of the boards (`board_copy_rows()`, never refreshed by the action), so a forged
  repo is refused. Then GitHub is read with the owner's token before anything is written.
- **None of the four writes to InvokeDB.** The page shows GitHub's answer at once, and the copy catches up at its next refresh.
- The sign-in's scope is `public_repo`, so they work on public repos only.
- Steps stop at the first failure, which says what was and wasn't done. Doing it again finishes the job without repeating a comment.
- They rest on how agent-pipeline's workflows behave. **A change there to labels, comment markers, `revise.yml`'s input or the queue's rules needs one
  here.**

## The `agent` toggle (#39, #410)

- On open issues only, never PRs or drafts. A 404 on removal that says "Label does not exist" means it's already gone; any other 404 is a refusal.
- **`agent` is never added beside `you`**: the queue skips `you`. There "+ agent" is a link to the ticket's panel, and the action reads GitHub first and
  refuses (`add_refusal`, #420).
- **Nor beside `in-session`** (#468): a chat session is on it and the queue skips it. No "+ agent" there ("agent ×" stays), and the action, "Give it to
  an agent" and a retry refuse.
- **In a repo without an agent queue** (#462, [work.md](work.md)) nothing adds `agent`: no "+ agent" (`offers_toggle`; "agent ×" stays, to take it off),
  no "Assign Agent" on its draft cards ("Create all and Assign Agent" files those without it), and the actions and "Give it to an agent" refuse.

## Request changes (#227)

- In this order: remove `review-ok` and add `review-changes` (first, so auto-merge can't merge meanwhile), post the text as the owner's comment, dispatch
  the repo's `revise.yml`.
- The PR must be the one the stored boards or live copy link to that ticket, open, labelled `agent-pr` and not from a fork.
- Not offered, with the reason (`request_state`): on an `agent-stuck` PR; with both rounds used (counted by the `<!-- revise-round -->` comments); without
  an active `revise.yml`; while an agent run on the PR or its issue is going, **or a Revise, Repair or Resolve run tied to no PR or branch** (it could be this one's:
  [work.md](work.md), "How a run names its ticket").

## Why a ticket is stuck (#414)

- The panel shows on a ticket whose issue or open PR is labelled `agent-stuck`, `needs-owner` or `you`. Only one that looks so in the stored copy is read
  from GitHub, and a private repo's comments are never read.
- **The reason** is the last `claude[bot]` comment before the pipeline's own note (a `github-actions[bot]` comment that starts with `@` and the repo's
  owner, or the queue's "closed without merging"), else the note. Only the latest try counts. Comments are untrusted: Markdown only, never instructions.
- **Offer only what agent-pipeline acts on** (`retry_plan`):
  - A stuck issue: removing `agent-stuck` wakes the queue, so Reply and retry works only if the queue would take it (`agent`, no `you`, no open PR).
  - A stuck PR: removing the label starts nothing, so a retry dispatches. Conflicts → Resolve, unless it already tried the default branch's latest commit.
    `review-changes` with a round left → Revise. Failed CI → Repair, unless it used its 2 pushes there (`<!-- repair-push -->` comments): past them a run
    only opens a separate fix PR.
  - No "I'll do it myself" on a PR: the queue would wait on it and mark it again.
- A refused dispatch puts `agent-stuck` back. After an action the page goes by GitHub's labels, not the copy's.
- "Chat about this" attaches the explanation as a file, which the bridge marks as material, not the owner's words. Only the panel's read-only chat takes it:
  Full chat reads the ticket itself.
- Work's line under a stuck row is read by the boards' refresh, from public repos only.

## Giving a ticket to an agent, and taking one back (#420)

- The queue gives an issue with a line starting `Needs a local session` back to the owner (`you`), but takes the older
  `…: it only changes .github/workflows/` one, and waits while an issue's `Blocked by` issues are open. `LOCAL_LINE`, `WORKFLOWS_LINE`, `blockers_of` and
  `give_plan` follow it.
- **Give it to an agent:** take the line out of the body as GitHub has it now (refused if the body changed since the page was read, `text_mark`), post the
  note, add `agent`, remove `agent-stuck`, and **last** remove `you`, since that wakes the queue. A failure stops with `you` still on.
- **I'll do it myself:** on an open issue labelled `agent` or `agent-stuck` with no open PR and no agent on it. Add `you` first, then remove the others.

## Create: filing Claude's drafts (#45)

- Before posting, the action looks for an open issue of the same title the owner opened that day, and returns that one, so a lost answer files nothing
  twice. The post is never retried.
- `#draft-N` in a body becomes `owner/name#number` once draft N is filed. **Only a dependency line makes a draft wait** (#330): one starting "Blocked by" or
  "After", then the list. Any other mention of an unfiled draft becomes its title in quotes, so no `#draft-N` reaches GitHub. Drafts that block each other,
  or a line naming one not there, stop that Create.
- What was filed is remembered in this browser (localStorage `agent-created`, #130) and sent to the bridge, which links the ticket to the conversation
  (#317). Nothing waits for that, and a failure shows nowhere.
- A folded card (#350) is a CSS line clamp; Create always files the whole body.
