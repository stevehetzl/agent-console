# Plan

_Started 2026-11-28._

## Goal

A public portfolio piece: agent evaluation, tracing and observability, with InvokeDB as the
store and a Next.js app on top. It starts by measuring the agent pipeline of
[stevehetzl/invoke-db](https://github.com/stevehetzl/invoke-db) and can take other agents later
(through a small tracing SDK). Renamed agent-evals → **agent-console** on 2026-11-29: it's
also the pipeline's console (the Work page, #30), next to the measuring.

## Where the data comes from (first source: the InvokeDB pipeline)

All public, through the GitHub API:

- **Workflow runs** of `implement.yml`, `revise.yml`, `repair.yml`, `resolve.yml`,
  `review.yml`, `security-fix.yml`, `deps-update.yml`: start, end, conclusion, jobs and steps
  with timings.
- **The Claude result line in each run's log**: `total_cost_usd`, `num_turns`, `duration_ms`,
  `is_error`, `subtype` (checked 2026-11-28: present in `implement.yml` logs).
- **Pull requests labelled `agent-pr`** (76 merged on 2026-11-28) and their issues: opened,
  labels over time (`review-ok`, `review-changes`, `agent-stuck`, `hold`), review verdicts,
  revision rounds, CI results, merge time, diff size.
- **Deploys and E2E** after each merge: the project's own workflows (`cd.yml`, `e2e.yml`), or for a
  project deployed outside Actions a commit status on `main` (`status:Vercel`, #478).

## Tables in InvokeDB

Made by a setup script through InvokeDB's MCP server (`create_table`, which takes string, number
and date columns), so the schema is code. Relations are plain id columns (`run_id`,
`parent_span_id`), not link columns: traces are many rows and are joined by the app.

Each table is in its project's folder in the account: `scorecards` and `scorecard_misses` in
`switchboard`, the rest in `agent-console`. The script makes a missing folder, and reports a
table that's somewhere else without moving it.

| Table          | One row per                           | Main columns                                                                                                                                                                                                         |
| -------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runs`         | agent run (one workflow run)          | `run_id`, `source` (`invokedb-pipeline`), `agent` (implement, revise, repair, …), `issue`, `pr`, `model`, `started_at`, `ended_at`, `duration_ms`, `num_turns`, `cost_usd`, `outcome` (success, error, stuck), `url` |
| `spans`        | step inside a run                     | `span_id`, `run_id`, `parent_span_id`, `name`, `kind` (job, step, llm, tool), `started_at`, `duration_ms`, `status`, `error`                                                                                         |
| `work_items`   | issue worked by the agent, end to end | `issue`, `pr`, `labelled_at`, `pr_opened_at`, `first_ci_at`, `first_verdict_at`, `merged_at`, `deployed_at`, `e2e_at`, `review_rounds`, `repairs`, `outcome`, `cost_usd` (sum of its runs), `lines_changed`          |
| `eval_cases`   | case in a dataset                     | `case_id`, `dataset`, `input`, `expected`, `tags`                                                                                                                                                                    |
| `eval_results` | (case or work item) × judge           | `result_id`, `subject` (case id or PR), `judge`, `score`, `passed`, `reasoning`, `judge_model`, `judged_at`, `cost_usd`                                                                                              |
| `judges`       | rubric                                | `judge`, `version`, `rubric`, `model`, `scale`                                                                                                                                                                       |
| `scorecards`   | scored model run (#424)               | `scorecard_id`, `set_version`, `set_tickets`, `tickets`, `commit`, `dirty`, `side`, `model`, `ran_at`, `passed`, `plain_*`, `hard_*`, `parts` (JSON), `median_ms`, `tokens_in`, `tokens_out`, `cost_usd`, `stopped` |
| `scorecard_misses` | ticket a scored run didn't pass   | `scorecard_id`, `position`, `ticket`, `hard`, `lines`                                                                                                                                                                |
| `replays`      | replay label (#289)                   | `label`, `dataset`, `ref`, `commits` (the agent-pipeline commits it ran under), `models` (its `--model` values), `baseline` (1 once marked), `marked_at`                                                                                              |

## Time to signal

For each work item: labelled → PR opened → first CI result → first review verdict → merged →
deployed → E2E passed, or up to the last step the project tracks (#478). The dashboard shows each gap's median and p90 over time, and which one
grew.

## Escaped defects (#15)

The companion to time to signal: "passed" isn't "right". A merged agent PR **escaped** if,
within 7 days of its merge, a bug-fix, repair or security PR named it or its issue, or removed
or changed a line it added (#167: matched by content in the same file; lockfiles, `docs/`,
`*.md`, test files, smoke scripts and short or punctuation-only lines don't count; sharing a
file alone, rule v1, no longer does), a revert of it merged, or its issue was reopened.
Rules in `lib/escapes.mjs`; `work_items` gets `escaped` (1/0, null until the 7 days have
passed), `escaped_by`, `escape_kind` (`fix`, `repair`, `security`, `revert`, `reopened`),
`escape_files`, `escape_note` (`named`, or the lines rewritten) and `escape_rule` (`v2`). The
collector decides rows of an older rule again, `REDECIDE_PER_RUN` (10) per project and run.
The Time to signal page shows the escape rate (escaped / decided merged items) per day or week
of the merge, and each escape with the PR that fixed it, its files and the evidence, for a
person to judge.

## LLM as a judge (#5, built)

Run over merged and closed agent PRs (issue body + the owner's comments + "Done when" + the
PR's description and diff; not the review's threads, so the judges stay independent of the
reviewer they measure), on Claude Haiku 5.5 with structured outputs, about $0.007 a PR:

- **Scope:** did the PR stay inside its issue? (in scope, minor extras, out of scope)
- **Done when met:** each checklist item met, partly, not met or can't tell, with a quote from
  the diff. Since v2 (#162) it also gets the CI result on the PR's last commit and the review's
  verdict label (facts a diff can't show: an item about checks passing is decided from CI), and
  fails only on an item not met; a PR whose only gaps are partly-met items passes and the page
  marks it "Partly met", apart from the failures. The page's one "Judgments" list (#168) shows
  every judgment, filtered from the URL by outcome (failed, partly met, passed) and judge,
  newest or lowest score first, 50 a page.
- **Code quality:** rated 1–5 by the repo's `AGENTS.md` and a careful review: tests for new
  pure logic, conventions, obvious bugs.

Each judge is versioned in `judges`; results keep the judge version and model, so a changed
rubric doesn't mix with older scores. Rules in `lib/judges.mjs`; the page is
`/evals/<project>/judges`, the Judges tab (#158; `/evals/<project>/evals` redirects to it).

## Model scorecards (#424)

[Switchboard](https://github.com/stevehetzl/switchboard), a support agent, is also a bench for
trying models: its `npm run eval` scores one model on a fixed, versioned set of made-up tickets
(by code, not a judge) and writes JSON. The owner decided the scorecards are shown here. They
score a model inside an app, not an agent's pull requests, so they have their own tables and
page, apart from work items and judges.

- `npm run scorecard -- <file.json>`, run by hand, checks the file's shape (and that its
  summary agrees with its tickets) and stores it; the same run stored again does nothing. Rules
  in `lib/scorecards.mjs`.
- `/evals/switchboard/scorecards`, a tab of that project only: a table per version of the set
  (versions are never compared), a row per scored run with the models next to each other: each
  part's score, a ticket's median time, the run's tokens and cost, and its commit. A run of
  only part of the set says so; the misses fold out below.

## The app (Next.js)

- Server side only talks to InvokeDB (API key in env, never in the browser).
- Nav (#49, ordered since #240, Chat first since #267): Chat · Evals (`/evals`) ·
  Work (`/boards`) · Runs (`/runs`, #233) · Library · Docs (`/about`) · Settings
  (`/settings`, #384) · Admin, with Chat, Library and Admin for the owner only, so anyone else
  sees Evals · Work · Runs · Docs · Settings (a new section goes between Work and Docs,
  Settings stays right below Docs, and Admin is last). Home (`/`, `app/route.ts`, and the brand) goes by
  `session()`: the owner to `/chat`, everyone else to `/evals`, a temporary redirect that is
  never stored. So nothing moves as the page loads, each owner link streams into its own place, held
  meanwhile by a blank row only where the browser has the `sidebar-owner` hint cookie (set at
  sign in, cleared at sign out, never trusted). Since #223 a left sidebar (`components/sidebar.tsx`, its rules
  `lib/sidebar.mjs`): the brand, each section with an icon and its label, the current one
  (`section_of`: a page under a section marks it) filled with an accent icon and
  `aria-current="page"`, and a collapse button at its foot that shrinks it to icons (named, with
  a tooltip), remembered in localStorage `sidebar-collapsed` and applied before paint by an
  inline script on `<html data-sidebar>`. It stays in place as the page scrolls; the content
  beside it is up to 1440px wide (prose keeps 720px), its header holding the Chat button and
  the account. Up to 700px wide: no sidebar, a top bar with a menu button opening the same
  sections (closes on Esc, a tap outside or a choice). There the brand stays on one line from
  360px (#306), up to 400px the Chat button shows its icon alone, and in Comfortable up to
  440px the signed-in owner's brand shows its mark alone.
- **Settings** (`/settings`, #384, public): what this browser chooses, so no sign-in, read or
  write. A list of panes beside the open one, with one for now, Appearance, each setting a
  row of joined buttons (radios underneath): the theme, Dark
  (the default), Light or System (follows the device), and the size (#385), Comfortable (the
  default) or Compact. Kept in localStorage, set on `<html data-theme>` and `<html data-size>`
  before the first paint by inline scripts (the server renders dark, with no size), and
  taken by the console's other open tabs (`lib/appearance.mjs`, `components/theme.tsx`).
  Compact is the 13px look of #224. Comfortable multiplies every font size, and the px sizes
  that hold text or space it, by one `--scale` token in `app/globals.css` (1.15; never CSS
  `zoom`, which would upset the Chat panel's dragging and the popups' placing). Where the
  larger columns don't fit (Work's table, the Library's tree) they give way, in Comfortable only.
- Evals pages, under `/evals`: All, the front page across every project (#185: over All, 7,
  30 or 90 days, tiles for runs, cost, success, agent PRs merged, median time to signal and
  escape rate; runs and cost per day or week stacked by project, the runs succeeded and failed
  (#219) and time to signal over time; then every project in one sortable table over the same range; never the
  replay sandbox, which isn't in the Project menu either, #209; `lib/cross-project.mjs`) and, per project
  (`/evals/<project>`), its overview (runs, cost, pass rate), runs list and a run's trace
  (waterfall of spans), time to signal, and judges (scores by judge over time, worst cases). A
  Project menu on each switches project and keeps the tab. `/evals/replay` (#107) compares two
  replay labels (#86): per judge pass rate, checks, median cost, duration and turns, and per
  case both outcomes with what got worse. Each project's Replays tab
  (`/evals/<project>/replays`, #206) lists the labels that replayed its cases, each linking
  to the same comparison under the project (`/evals/<project>/replays/compare`, #212, so the
  Project menu and URL keep it, and only the project's cases count) against the newest
  baseline before that label, or says how to seed and run one. By default the newest label
  is compared with the newest baseline before it: a label named `v1…`, or one marked with
  `npm run replay:baseline` once `v1` moved to the commit it ran under (#289), which counts as
  newest from when it was marked. The sandbox is never named
  as a project: its pages' menu says All, and it's "where replays run".
- **Quiet projects stay full** (#166, `activity_window` in `lib/stats.mjs`): a project with no
  run in the chosen range (7, 30 or 90 days) shows the same range up to its last run, with a
  note ("No agent runs since Dec 23; showing the 30 days before then."), on its overview and
  time to signal; Evals' All table uses each project's own window and marks it quiet (its
  charts and tiles keep the real range). Every chart names the dates it covers (#185,
  `span_label`: "Mar 2026 – Dec 2026"). Work's Done
  shows a quiet board's last 10 done items, marked older.
- Readable without the jargon (#27): each project page opens with one line on what it answers,
  terms carry a tooltip with their definition, and `/about` (Docs) explains the
  data and renders the glossary. Every definition lives in `lib/glossary.ts`.
- **Work** (`/boards`, #30, read-only but for the owner's `agent` toggle, #39, and the other writes below): every board of the owner (one per repo) in one table
  grouped Needs you / In Progress / Todo / Backlog / Done (#36, #160), from a copy in InvokeDB (#77,
  `board_items` + `board_sync`, refreshed from GitHub by `lib/boards-sync.mjs` on visits and
  by the Mac mini's pinger every minute; rules in `lib/boards.mjs`), with "Updated <n>s ago",
  a Refresh button and a refresh every 15 s while the tab is visible. A multi-select dropdown of
  the projects, the one Chat has (#269, `components/projects-dropdown.tsx`), filters it: none
  or every one ticked shows all, and the choice is in the URL (`?board=2&board=5`). In Needs
  you, an open issue and the open PR that closes it, waiting on the owner, are one row (#315):
  the issue's, with the PR's link, state and labels. Each open row has its pipeline stage (#50, `lib/pipeline-stage.mjs`),
  and a "Running now" strip lists the agent runs in progress (and, #216, the CI and deploy
  runs on each repo's default branch, without CodeQL and Dependabot), both from InvokeDB's copy of the
  live pipeline (#81, `live_pipeline`, written by the same refresh as the boards,
  `lib/live-copy.mjs`), else (no copy, or one over 3 minutes old) from the labels alone.
  The start of this app becoming the pipeline's console; the first write back to GitHub is
  the `agent` toggle (#39, below).
- **Runs** (`/runs`, #233, public, read-only; `app/runs/page.tsx`, rules in
  `lib/runs-feed.mjs`): every active project's agent runs in one list, never the sandbox's.
  Left, the runs: those going now first (from the live copy, with elapsed time), then the
  finished ones from InvokeDB, newest first, 50 a page. Right, the chosen one: its ticket (and
  its page on Work), project, agent, model, outcome, duration, turns and cost, with links to its
  trace and GitHub. Filters (#271): three multi-select dropdowns, the one Work has, for status
  (running, succeeded, failed), project and agent (of the chosen projects), any of each and all
  three together; nothing or everything ticked means all. "Only tickets that need you" (by Work's
  own rule), under a line in the status menu, narrows the rest. They're said in words with a way
  to clear them; they (a parameter a box) and the chosen run are in the URL, and old one-value
  links still work. Up to 900px wide a run opens in place of the list. Finished runs arrive with the hourly
  collect, and the page says so. The live copy holds the stage agents (implement, review,
  revise, repair, resolve) and, since #252, security-fix and deps-update, which are listed as
  going here and on Work's "Running now" but put no row in a pipeline stage.
- **A ticket's page** (`/boards/<repo short name>/<number>`, #222, rules in `lib/ticket.mjs`):
  a row's title on Work opens it (its `repo#n` still links GitHub; drafts stay plain). A
  breadcrumb, `Work > #<number>` (#282), leads back. One
  issue's or PR's story, public and (but for the owner's `agent` toggle and Request changes,
  both below) read-only. A header card
  across the page (title, repo, labels, pipeline stage, linked PR, GitHub link, and for the
  owner "Chat about this" and Request changes), then a list of sections beside the open one
  (#283; at phone width a row above it): the **Ticket** (the default: its body as Markdown,
  read from GitHub and cached a minute, only from a public repo); the **Changes** of its
  linked PR (#232, rules in `lib/changes.mjs`); the **Runs** naming it or its PRs, oldest
  first, each linking its trace, with the count and total cost (and any run in progress from
  the live copy); the **Judges**' judgments of its PRs at the current versions; and, for the
  owner, **Chats** (#229, below) with their count. The section is in the URL
  (`?tab=changes|runs|judges|chats`); one that's unknown, or that this viewer doesn't have,
  shows the Ticket. The header and list are the route's layout, so changing section renders
  only the page, which reads only the open section's data. Only a row of the boards copy
  (never the sandbox's) has a page: anything else is a 404 without a GitHub call. A repo with
  no project has no Runs or Judges; with the projects unreadable, both stay listed and say so.
  **Changes** is what the agent did, so the owner can decide without opening GitHub: the PR's
  description (not repeated on a PR's own page), state, `13 files · +928 −232`, and each file
  with its status and counts, opening to its patch (closed by default; added and removed lines
  marked by sign and colour; long lines scroll inside the file). Read from GitHub and cached a
  minute, only from a public repo. At most 100 files, 800 lines a file, 3,000 lines and
  500,000 characters in all, 1,000 characters a line; what's left out, a file without a patch
  (binary, too large) and a failed read each say so and link GitHub. A ticket with several PRs
  links the others. No approving or merging here.
- **Request changes** (#227, `lib/request-changes.mjs`, `app/ticket-actions.ts`,
  `components/request-changes.tsx`): on a ticket's page, the signed-in owner sends an agent's
  open PR back. A Server Action checks `session()` and that the PR is the one the stored boards
  or live copy link to the ticket, reads it from GitHub (open, `agent-pr`, not from a fork),
  then with the owner's token: removes `review-ok` and adds `review-changes` (first, so
  auto-merge can't merge), posts the text as a comment, dispatches the repo's `revise.yml`
  (agent-pipeline needs no change). Not offered, with the reason, while an agent runs on the PR
  (or a Revise, Repair or Resolve run tied to no PR or branch: a dispatched or `workflow_run`
  one is tied only by its run-name, such as `Revise PR #12`), on `agent-stuck` or after both
  revise rounds. A failure says what was and wasn't done; a retry doesn't repeat the comment.
  No InvokeDB write.
- **Why a ticket is stuck** (#414, `lib/stuck.mjs`): on a ticket whose issue or PR is open and
  labelled `agent-stuck`, `needs-owner` or `you`, a panel at the top of the Ticket section says
  why: the Claude app's last comment before the pipeline's note, else the note, with the run.
  Public for a public repo. The signed-in owner can reply and retry, take it over (`you`) or
  chat about it with the explanation attached; only what agent-pipeline acts on is offered. Work
  shows the reason's first line under a stuck row, from the live copy.
- **Handing a ticket over** (#420, `lib/stuck.mjs`): on an open issue labelled `you` the panel
  gives the "Needs a local session" line as the reason, and the owner can give the issue to an
  agent: the line out of the body, an optional comment, `agent` on, `agent-stuck` and, last,
  `you` off. It says whether the queue starts it in its turn or waits for `Blocked by` issues,
  and isn't offered where the queue wouldn't take it. "+ agent" on such an issue opens the panel.
  "I'll do it myself" takes any issue back that has no open PR and no agent on it.
- **Telegram notices** (#213, `lib/notify.mjs`): after each refresh the pinger compares the
  boards copy with what it saw a minute before and tells the owner through dash (on the Mac
  mini, `POST /api/notify`) when an item newly needs them.
  `NOTIFY_ENABLED=0` turns it off.
- **Sign in with GitHub** (#38): owner only (`OWNER_LOGIN`), an encrypted session cookie with
  the owner's token, so writes can act as them. Everyone else keeps the read-only view.
- **The `agent` toggle** (#39, `lib/label-toggle.mjs`, `app/work-actions.ts`,
  `components/agent-toggle.tsx`): for the signed-in owner, each open issue has "+ agent" /
  "agent ×", in its Labels cell on Work and in the header of its ticket page (#410), first
  among the labels, where the `agent` badge is for everyone else. A Server Action checks
  `session()` again and that the repo and number are an open issue in InvokeDB's copy of the
  boards (read, never refreshed by it), then adds or removes the label with the owner's token.
  No InvokeDB write: the toggle shows GitHub's answer at once and the copy catches up on its
  next refresh. The ticket page, which doesn't refresh by itself, is read again every 15 s until
  the copy agrees, for 3 minutes at most.
- **Create** (#45): the Chat panel's draft cards file Claude's draft issues with the owner's
  token, one at a time or all at once, optionally handed to the agents (`agent`).
- **New project** (`/projects/new`, #334, owner only; `app/projects/new/page.tsx`,
  `app/new-project-actions.ts`, rules in `lib/new-project.mjs`): a button on Work, after the
  search box (#370), opens a form that dispatches this repo's New project workflow (#333) with the owner's token, after
  refusing a bad name, an existing repo or a run for the name still going. The URL keeps the
  request id, the page reads that run's jobs and steps every 5 s, and at the end links the repo,
  its board and the live site. No InvokeDB write: the workflow adds the project.
- **Chat** (`/chat`, #225, owner only; `app/chat/page.tsx`, `components/chat-page.tsx`, the
  tabs' rules `lib/chat-tabs.mjs`): the Chat panel's chats full size. The open conversations
  are tabs (close ×, + for new), each its own mounted `AgentChat` so switching never cuts a
  reply off; past ones are under a history button at the right end of the tab row (#243), a menu
  of the bridge's conversations, newest activity first (#320, `components/chat-tabs.tsx`,
  `components/conversation-history.tsx`). A new chat from + or `/new` starts with a copy of the
  projects ticked in the chat that was showing (#411). The panel and the page are **one set of
  tabs** (#401):
  rendered once by the panel into one element, which moves between the panel's body and a slot
  on the page (`lib/chat-place.mjs`), so nothing is remounted and unsent text, attachments,
  waiting messages and a streaming reply go both ways. They're remembered in sessionStorage
  `chat-tabs` (#419: a reload keeps them, a new browser tab starts with one New chat) and, on
  `/chat` only, the shown one is in the URL.
  `/chat?c=<id>` opens and shows a conversation (an id the bridge lacks says so and starts a new
  chat); what the URL names is used once, so Back doesn't reopen a tab closed since. The page
  checks `session()`; anyone else gets a card and never the bridge's address. On `/chat` the
  panel's frame (floating, or docked as a side drawer, #319) is hidden; elsewhere it links its
  shown tab's conversation ("Open in Chat"). Conversation text goes only between the browser and
  the bridge.
- **Several chats at once** (#400, `bridge/`, `lib/chat-turns.mjs`): each tab sends as soon as
  its own conversation is free, and every answering tab is marked. The bridge runs up to 3 turns
  (`BRIDGE_MAX_TURNS`; about 200 MB of memory each on the Mac mini), one a conversation, so no two
  resume and save the same session, from any tab or device. A message it refuses (full, or that
  conversation answering) waits in the chat, says so, and is sent when `GET /health` shows a
  place. Its repo copies change only with no turn running; if overlapping turns have kept them
  from a whole sync for 10 minutes (`BRIDGE_MAX_STALE_SECONDS`), new turns wait until the running
  ones end and the sync has run.
- **Titles for new chats** (#270, `bridge/`): when a conversation starts, the bridge runs a
  second, short `claude` beside the reply (`claude-haiku-5-5`, one turn, no tools, no session,
  30 s) that names it from the first message, given on stdin as text to name. Until then, and if
  it fails or answers oddly, the title is the start of the message. The title is kept on the
  conversation and, while the reply runs, sent as a `title` event, so the tab changes at once.
  Only a first message with text is named.
- **Tickets in the chat** (#226, panel and Chat; rules in `lib/agent-chat.mjs`, Server Actions
  `lib/chat-actions.ts`): `#` at a word's start lists Work's tickets from the stored boards copy
  (open first, then recently finished, never the sandbox), filtered by number or title and by
  the projects chosen in a multi-select dropdown above the conversation (#243; per
  conversation, in localStorage `chat-working`). With none chosen it offers no tickets, and its
  one line opens the dropdown. A pick inserts `owner/name#123`. Mentioned references and GitHub links with
  a ticket page (on a board, or a board issue's linked PR) link to it (others to GitHub; code
  untouched). "Chat about this" on a ticket page or a Library document (#348) opens the Chat
  panel (with Full chat in it where that's on, `full/README.md`) over the page, floating or docked as last used, on a new chat with the reference in its
  box, focused and not sent, and a ticket's repo chosen. It takes only an untouched empty tab,
  and asked twice it shows the chat already started. It stays a link to `/chat?ticket=` or
  `?doc=`, which Cmd/Ctrl or middle click follows.
- **Files, ticked projects and a ticket's chats** (#229): `@` lists file names the bridge finds
  (`GET /files`) in the chosen projects and the owner's notes, and inserts `name/path`. The
  chosen projects go with each message, and the bridge tells Claude that turn that the owner is
  working with them (context, not a limit). Only those the bridge holds are sent; its list
  changes, so the chat reads it again when a chosen one is missing or refused (one more send),
  and a message names the projects it went without (#342). A refused `@` search reads it again
  too, and searches the projects still held (#362). The bridge reads the tickets the
  owner's messages mention, and keeps those filed from a conversation's drafts, which the console's browser sends
  it (#317, `POST /conversations/<id>/tickets`, kept apart as `created_tickets`); a ticket page
  shows the owner those conversations ("Chats"), read by the browser from the bridge: the Chat page's tabs (#309, one shared component, `components/chat-tabs.tsx`),
  live and on the shared turn, starting with the ticket's newest chat (with none, a new one),
  with "Past chats" at the right end of the row for the others. No card around the section, so
  the chat is one box on the page's background. These tabs aren't saved or put in the URL. A new
  chat starts there too (#297: + or `/new`): its first message gets the ticket's reference in
  front (`with_ticket_ref`), so the bridge ties it to the ticket with no change of its own, and
  the list and count are read again as it starts and ends a turn.
- **Full chat** (#426, `full/`, `full/README.md`): a chat as able as Claude Code in a terminal, running as the
  owner (their call: no separate macOS account). A page served by the Mac mini, which the console will show in a frame and doesn't control;
  unlocked with a passkey, for one device at a time. On the Chat page once `FULL_CHAT_URL` is set.
- **Library** (`/library`, #228, owner only, read-only; `app/library/`, rules in
  `lib/library.mjs`, reads in `lib/library-read.ts`), in two tabs (#273): **Context**, the
  Markdown of the private `stevehetzl/workspace` repo but its instructions, and
  **Instructions**, a folder per repo (the workspace, each active project but the sandbox, and
  agent-pipeline) with its `AGENTS.md`, `.agents/skills/**/*.md` and a `CLAUDE.md` that does more
  than import `AGENTS.md`, plus this repo's `bridge/planner-prompt.md` as "Chat". Left, the tree
  (folders collapse and count their documents, each document says how long ago it changed, a
  filter by name; at phone width it opens from a button); right, the chosen one rendered, with
  its path, last change, a GitHub link and "Chat about this" (a new chat in the Chat panel, with
  `<repo>/<path>` in the box, #348). The tab and document are in the URL (`?doc=<path>`, and
  `?tab=instructions&repo=<name>&doc=<path>`; old `?doc=` links keep working). Relative links
  between a repo's documents stay in the Library. A refused read says what GitHub answered (401,
  403, 404, or the status), and one repo failing doesn't hide the others. The workspace is
  private and the console public: the page checks `session()` before any read, reads GitHub only
  on the server with `GITHUB_READ_TOKEN`, keeps nothing (no shared cache, InvokeDB or log), and
  opens only `.md` files of a repo's own tree, from the other repos only those above (anything
  else gets a 404 card). Documents (not chat) also render (#274) `- [ ]` checklists, front
  matter as a table, reference links, GitHub's heading ids (so `#section` links work) and the
  repo's own images (PNG, JPEG, GIF, WebP, SVG) through `/library/image`, which checks
  `session()` before anything, serves only an image in that repo's tree, `private, no-store`,
  `nosniff` and a CSP that lets an SVG run nothing; an image on another site is only a link.
  **Preview / Raw** (`&view=raw`) shows the file's text with a Copy button. No raw HTML.
- **Admin** (`/admin`, #79, owner only, from the account menu): the health of the pinger, the
  boards copy, the bridge, the hourly collect and the judges (rules in
  `lib/admin-health.mjs`), all read-only. Below them, the projects, each with a **guided
  teardown** (#373, `/admin/projects/<slug>/teardown`, rules in `lib/teardown.mjs`): the owner
  deletes the repo, the Vercel project and the board on their sites (the console holds no token
  that can delete a repo) and their local checkouts (#381; the page also says the bridge's own
  clone goes by itself, and names what's kept), and the console removes the `projects` row once GitHub answers 404
  for the repo and the name is typed (`INVOKEDB_PROJECTS_KEY`, read-write on `projects` only).
  The console's own repos and a few others are protected; collected rows are kept. **A name used
  again** (#375, `lib/retire.mjs`): `scripts/projects.mjs add`, which the New project workflow
  registers with, first moves the rows still under the slug in `runs`, `work_items`,
  `eval_cases` and `eval_results` (the slug in `result_id` too) to `<slug>~<UTC time>`, which no
  project can have, so the new project's PR numbers meet no old work item or judgment. The
  bridge keeps the chats, and leaves those about the earlier repo off the new one's tickets
  (#382): by each repo's creation date, against when a chat named or drafted for it.
- A collector (a script, then a scheduled GitHub Action in this repo) pulls new runs since the
  last one, idempotent on `run_id`.
- Later: a tracing SDK (`POST /api/traces`) for other agents; an InvokeDB webhook on
  `eval_results` to alert when a pass rate drops.

## Needs from the owner

- A **read-write API key for all tables** on the personal InvokeDB account, in `.env.local`
  (gitignored), never committed or pasted into chat.
- The account's plan caps: traces are many rows and calls; mark the account internal in
  InvokeDB's admin area (no counted caps) or put it on Pro.
- An Anthropic API key for the judges (`.env.local` and the repo secrets; done 2026-11-29, the
  Console workspace `agent-evals` capped at $5 a month).
- For sign-in (#38): a GitHub OAuth App (callback
  `https://console.stevehetzel.com/auth/callback`) and `GITHUB_CLIENT_ID`,
  `GITHUB_CLIENT_SECRET`, `AUTH_SECRET` and `OWNER_LOGIN` in Vercel (README, "Signing in").
