# Work, pipeline stages, Runs and ticket pages

Covers `lib/boards.mjs`, `boards-fetch`, `boards-sync`, `live-copy`, `pipeline-stage`, `refresh-failure`, `ticket-search`, `work-groups`, `runs-feed`,
`ticket`, `ticket-sections`, `changes`, `status`, `github-live.ts` (it checks that a repo is public), and `app/boards`, `app/runs`, `app/api/boards/refresh`. The owner's writes on these pages:
[ticket-actions.md](ticket-actions.md).

## The copy of the boards (#77)

- Work never reads GitHub on a load (it took ~6 s, and Vercel's cache isn't shared between instances): it shows a copy in InvokeDB, `board_items`. One
  refresh (`refresh_boards`) reads every open board of the projects' owners, plus their open PRs labelled `needs-owner`, `hold` or `agent-stuck`, and writes
  only what changed.
- **Who refreshes:** a visit (a copy over 15 s old after the response, one over 2 min first), and every minute the Mac mini's pinger, through
  `POST /api/boards/refresh` with `BOARDS_REFRESH_SECRET`, which refreshes even a fresh copy. It needs `GITHUB_READ_TOKEN` and `INVOKEDB_BOARDS_KEY`.
- **The lock** is the one `board_sync` row. InvokeDB has no conditional update, so a refresh stamps it, waits `LOCK_SETTLE_MS`, and stands down if another
  stamped after it. Two in the same millisecond can both run, so inserts skip stored items and `one_per_item` hides a duplicate.
- **A read with no board items never wipes the copy** (`can_replace`).
- **`board_items()` isn't cached**: every instance must show the same. `board_copy()` and `board_copy_rows()` read the copy and never refresh it; use those
  anywhere but Work and Runs.
- **Failures:** a GitHub error shows a card only when there's no copy to show. A failed read of InvokeDB (it restarts for a deploy) is tried once more after
  a second, then `KeepBoards` keeps what's on screen with a note (#154). InvokeDB's client marks its errors, so the card names the right service.

## Groups (`lib/boards.mjs`, the one place)

- Closed, merged or a Status naming "done" → Done (14 days; a board with none shows its last 10, marked older, #166). A Status naming "progress" → In
  Progress; "backlog" → Backlog, on the board but not planned yet (#160); anything else → Todo.
- **Needs you:** open items labelled `needs-owner`, `agent-stuck` or `you`, and open PRs labelled `hold` or `agent-stuck` (that label is on the PR, not its
  issue, #238). An item there isn't repeated in another group. Backlog outranks `you`: a Backlog issue labelled only `you` stays in Backlog.
- A held PR's state (`owner_pr_state`): CI failed, then conflicts (#175), then `review-changes`, then `review-ok` with CI passed or unknown → Ready to
  merge, else In review. Ready to merge sorts first. GitHub works out `mergeable` late: unknown changes nothing.
- **An issue and its PR are one row (#315):** an open issue whose linked PR is open and needs the owner is listed once, as the issue, with the PR as
  `owner_pr`. A PR closing several such issues shows with each; one with no open issue on a board has its own row, under its repo's home board
  (`home_boards`, #143). Telegram alone keeps them apart.
- **A linked PR is always of the issue's own repo** (#321): another repo's PR can close an issue, but a row keeps only the number.
- `npm run status` (`lib/status.mjs`) uses these same rules, with no GitHub call. It warns when the copy is over 10 min old: the pinger may be down.
- Work is read-only but for the owner's writes (owner, 2026-11-29). New project (#334, #370) shows only to the owner and never depends on the boards' read.

## Filters and search

- The projects filter is the URL's `board`, repeated. Nothing ticked and everything ticked both mean all (`chosen_boards`). Work and Runs share one
  dropdown (`components/projects-dropdown.tsx`).
- **Search** (#234): `matches_search` is the one rule: a number matches ticket numbers that start with it, else the title must have
  every word. It runs on the server over the stored copy and covers all of Done's pages.
- `work-controls.tsx` holds the text, so the 15 s refresh keeps it and the focus; it tells its own searches from Back's (`follow_url`). Typing adds no
  history entries.
- Which groups are open is in localStorage `work-groups`; what a search opens or closes is never saved.

## Pipeline stages (#50, `lib/pipeline-stage.mjs`, the one place)

- Every open row has one stage, in this order: an agent run in progress that names it; a label that waits on the owner, on it or its open PR; the open PR's
  CI and review labels; `in-session` → In session (#468); its PR merged; `agent` → Queued; else Not started. Closed rows have none. The `pipeline_stage` comment has the details.
- Beside the In session stage the `in-session` label is left out (`badges_beside`, #486); beside any other stage it shows.
- **Queued only where a queue can start it (#462):** a repo has one when it's an active project that runs `implement` (`queue_repos`, `lib/projects.mjs`),
  not when it has an `agent-queue.yml`: agent-pipeline's is the reusable one. Elsewhere `agent` shows Not started, "no agents in this repo". Projects
  that can't be read → every repo counts as having one. A new project's row can take a few minutes to count (`projects()` is cached).
- **The live copy (#81)**, `live_pipeline`, is written by the boards' refresh under the same lock: agent runs going or queued, open PRs with labels, CI and
  `mergeable`, CI and deploy runs on default branches (#216), a stuck ticket's reason (#414), repos GitHub wouldn't read, and a `meta` row with the time.
  Its row ids are listed at the top of `lib/live-copy.mjs`. Its errors never fail the boards' refresh. With no copy, or one over 3 min old, the stages come
  from the labels alone.
- **How a run names its ticket** (`run_target`): its PR list, its head branch (`<issue>-<slug>`), or `#N` in Implement's title. A dispatched or
  `workflow_run` Revise, Repair or Resolve runs on the default branch, so only its run name can say: exactly `Revise PR #<n>`, `Revise branch <branch>`, the
  same for `Repair`, or `Resolve PR #<n>` (#250, #259). The callers set `run-name:`; without it the run is tied to no PR.
- security-fix and deps-update (`UNSTAGED_AGENTS`, #252) are listed as going but put no row in a stage.
- `is_branch_run` is the one filter for default-branch runs: not the pipeline's own workflows, schedules, CodeQL or Dependabot.

## Runs (#233, `lib/runs-feed.mjs`)

- Public and read-only, every active project but the sandbox. Runs going now come from the live copy, on the first page only; finished ones from InvokeDB,
  stored by the hourly collect (the page says so). `drop_finished` hides a live run that's already stored.
- Filters are one URL parameter a box, repeated. Unknown values are ignored, and the old `status=needs-you` still works. "Needs you" is Work's own rule by
  ticket number, so an issue's PR counts with it. It reads only those tickets' runs, never every run.
- `?run=` takes a stored `run_id`, or a live workflow run's id, which finds its stored job once collected.

## A ticket's page (#222, `lib/ticket.mjs`)

- `/boards/<repo short name>/<number>`. Only a row of the stored copy has a page, never the sandbox's: anything else is a 404 before any GitHub call.
- **Never a private repo's content.** The page is public and `GITHUB_READ_TOKEN` reads private repos, so the body and the PR's changes read `/repos/<repo>`
  first and stop unless it's public (`is_public_repo`). Keep that order for anything new read here.
- **Sections (#283)** are `?tab=`; a new one goes in `SECTIONS`. `lib/ticket-sections.mjs` has no imports, since the list runs in the browser. The header
  and list are the route's `layout.tsx`, which doesn't get search params, so changing section renders only `page.tsx` and typed text stays. The page reads
  only the open section's data. Both read through `read.ts`, so they agree.
- Runs and Judges show only for a repo that's a project, or when the projects can't be read, so the section can say so. Chats only for the owner with a chat
  address set.
- **Changes (#232):** patches are untrusted text. `LIMITS` caps files (100, the one page read), lines and characters; whatever is left out says so with a
  GitHub link.
- The stage's reason is left out when a label on the same line says it (`header_detail`).
- The page doesn't refresh by itself, as Work does: after a write it reads itself again every 15 s until the copy agrees, for 3 min at most.
