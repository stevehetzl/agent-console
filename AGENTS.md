# AGENTS.md

Instructions for coding agents in this repo. `README.md` says what it is; `docs/PLAN.md` has the
design (data sources, tables, judges, app pages). Keep both current.

## What this is

agent-console (called agent-evals until 2026-11-29; the GitHub URLs redirect): the console for
the agents that run on [agent-pipeline](https://github.com/stevehetzl/agent-pipeline): the
work on every board (Work), and agent evaluation, tracing, LLM-as-a-judge, time to signal and
an observability dashboard. Its own project slug is `agent-console` (`/p/agent-evals/*`
and `/evals/agent-evals/*` redirect). Names that stay `agent-evals` belong to other services: the old
`agent-evals-app.vercel.app` domain (still attached), the read-only key `agent-evals-vercel`,
and the Anthropic Console workspace. The data lives in **InvokeDB** (https://invokedb.com, the owner's own product, repo
`stevehetzl/invoke-db`, checked out at `~/dev/invoke-db`) in the owner's personal account.

**Projects** (#11, shown under Evals since #49): each project is a GitHub repo whose agents are Claude Code in GitHub Actions
(a row of the `projects` table: slug, repo, which workflows are agents, the agent PR label, and
the CI/deploy/E2E workflows for time to signal). The first is `invokedb`, InvokeDB's own agent
pipeline. Every row of `runs`, `work_items`, `eval_cases` and `eval_results` carries its
`project`; spans join through `run_id`. Status: tables (#1), collector (#2), app (#3),
projects (#11), time to signal (#4), escaped defects (#15) and the LLM judges (#5) are built.

- **Add a project:** `node scripts/projects.mjs add <slug> --repo owner/name --workflows a,b`
  (plus `--agent-pr-label`, `--ci`, `--deploy`, `--e2e` if the repo has them; rows left under
  the slug by a removed project are moved aside first, below), then `npm run collect`. Change or turn one off (`active` 0) in its InvokeDB row.
- **The New project workflow** (#333; `.github/workflows/new-project.yml`, `workflow_dispatch`
  only) runs agent-pipeline's `bin/new-project.mjs` from `v1` on Actions: the repo, board,
  callers, ruleset, secrets, Vercel project and `projects` row of a new project. Inputs `name`
  (its regex and at most 40 characters, `SLUG`'s limit, or it couldn't be registered),
  `description`, `vercel`, `dry_run` (creates nothing; the plan is in the log) and `request_id`.
  Its run name is exactly `New project <name>[ [<request_id>]]`, which the console finds it by
  (#334). Two jobs, one run at a time: **`starter`** (no secrets, no environment) makes the app
  with `bin/starter.mjs`, which runs other people's npm packages, and uploads it for a day;
  **`create`** (`environment: factory`) stops unless it's on `main` with every secret (named if
  missing, before anything is made), then runs the bootstrap with the app as `--from`, never
  running any of it, and writes the run's summary (`lib/new-project.mjs`
  `summary_markdown`, `scripts/new-project-summary.mjs`), after a failure too. A failed run is
  started again with the same name. In the `factory` environment (limited to `main`, #328):
  secrets `FACTORY_GITHUB_TOKEN` (classic: `repo`, `workflow`, `project`, `read:org`),
  `FACTORY_VERCEL_TOKEN` (only needed with `vercel`) and `FACTORY_PROJECTS_TOKEN` (optional,
  the new repo's `PROJECTS_TOKEN`); variables `CLAUDE_INSTALLATION_ID` and
  `VERCEL_INSTALLATION_ID`. Repo secrets: `CLAUDE_CODE_OAUTH_TOKEN`, `INVOKEDB_API_KEY`,
  `INVOKEDB_BASE`. Never put a `FACTORY_*` token in a repo secret, or interpolate an input into
  a `run:` script (`test/new-project.test.mjs` holds this). It runs no Claude, so its runs
  aren't agent runs (not on Runs or in Evals). Agents can't run it.
- **The New project page** (#334, `app/projects/new/page.tsx`, its rules `lib/new-project.mjs`,
  tested in `test/new-project-page.test.mjs`; the Server Action `app/new-project-actions.ts`;
  `components/new-project-form.tsx`, `new-project-progress.tsx`): `/projects/new`, owner only
  (the page checks `session()`; anyone else gets Admin's kind of card), opened by **New
  project** in Work's filter row, shown only to the owner; no sidebar entry. A form (name,
  one-line description, "Deploy to Vercel", on) whose action (`start_project`) calls
  `session()` again, checks the name (`SLUG`, the workflow's rule) and the description (at most
  `DESCRIPTION_MAX`, 200), refuses a repo that exists under the owner (read with the owner's
  token **and** `GITHUB_READ_TOKEN`, since `public_repo` can't see a private repo; without that
  token nothing starts) or a run for the name still going, then dispatches `new-project.yml` on
  `main` with the owner's token and a random `request_id`. A dispatch is never retried: with no
  clear answer the run is looked for by its id first. The URL (`?request=<id>&name=<name>`)
  keeps the view over a reload: the run is found by its run name (`run_title`: **change it
  with the workflow's `run-name`**) and read on the server (`read_progress`), its jobs and steps
  listed; `router.refresh()` every 5 s while it goes and the tab is visible, at most
  `MISSING_FOR_MS` (2 min) for a run GitHub never lists. On success: the repo, its live site
  (the repo's homepage) and its board (GraphQL with the read token: a linked one, else the
  owner's of that name), never read from logs; on failure the failed step and the run.
- Without `agent_pr_label`, a project has runs but no work items. The work-item rules
  (`lib/signal.mjs`: the `agent` label on the issue, `review-ok`/`review-changes`) are InvokeDB's
  conventions; another repo's may need options there.
- **Escaped defects** (#15, `lib/escapes.mjs`, the one place for the rules): a merged agent PR
  escaped if, within 7 days of its merge, a follow-up PR merged that closes a `bug` issue
  (`fix`), is a repair PR (`claude/fix-*`, or a PR a `repair` run opened, i.e. the run started
  before it; a repair of a PR's own CI before its merge doesn't count: `repair`) or a
  `security/codeql-*` PR (`security`), and (#167, rule `v2`) either **names** it (`names_pr`:
  `#<pr>`, `<repo>#<pr>` or its URL, or the same for its issue, in the follow-up's title, body
  or a closing issue's body) or **rewrites its lines** (`rewritten_lines`: a line the follow-up
  removes or changes is one the PR added, from both PRs' `patch` in `GET /pulls/{n}/files`,
  matched trimmed in the same file or its old name; blank, punctuation-only and under-8-character
  lines, lockfiles, `docs/`, `*.md`, test files and `scripts/*smoke*` don't count, and a file
  without a patch matches nothing). A shared file alone no longer counts. Or a `Revert "…"` PR
  naming it merged (`revert`); or its issue was reopened (`reopened`). Dependabot and `deps/*`
  PRs never count, nor follow-ups to a PR that changed only uncounted files.
  `work_items.escaped` is null until the 7 days have passed, then 1 (with `escaped_by`,
  `escape_kind`, `escape_files`, `escape_note`: `named` or the matched lines, cut to 200
  characters; the earliest escape) or 0, with `escape_rule` (`ESCAPE_RULE`). **Change the rule
  → bump `ESCAPE_RULE`**: the collector decides rows of another rule (or none) again
  (`stale_decisions`, newest merge first, `REDECIDE_PER_RUN` a project and run), writing every
  field (`redecided_fields`: '' and `escaped_by` 0 clear the old evidence), and the Time to
  signal page says how many are still to redo. Otherwise a decision never changes.
  The collector asks InvokeDB which rows are still undecided (its `empty` filter on `escaped`,
  `undecided_prs`, #137) rather than trusting how an empty number cell reads back, and writes a
  decided escape over them (`work_item_changes`); its log says how many it decided.
  Limits: content matching is a heuristic (a common line can match, a fix elsewhere doesn't),
  and it only sees what the repo records (labels, branch names, titles, bodies, patches).
- **LLM judges** (#5, `lib/judges.mjs`, the one place for the rubrics): three judges score each
  finished (merged or closed) agent PR: **scope** (stayed inside its issue: in scope 1, minor
  extras 0.5, out of scope 0, fails only on out of scope), **done_when** (each "Done when" item
  met, partly, not met or can't tell; the score is over the decidable items, and since v2,
  #162, it fails only when an item is not met) and **quality** (rated 1–5 by the repo's `AGENTS.md` at
  the PR's base and a careful review; passes at 3). A judge reads the issue, the repo owner's
  comments on it, the PR's description and its diff (lockfiles, binary files and anything past
  `DIFF_BUDGET` are listed by name, never silently cut); never the Claude review's comments,
  so it's independent of the pipeline it measures. The done_when judge also gets (#162,
  `uses.checks`) the facts a diff can't show: in `<ci>` how the project's `ci_workflow` ended
  on the PR's last commit (`ci_conclusion`, `ci_text`; an item about checks passing is met or
  not met from it) and in `<review>` the review's label alone (`review_text`); an item needing
  a live service, a browser or production stays can't tell, and "unverified at runtime" is
  never partly. The Judges page (`lib/eval-stats.mjs` `judgment_kind`, the one rule for the
  list and the counts) calls a judgment **failed** only on an outright failure (`passed` 0),
  **partly met** (amber badge) when it passed with a done_when item only partly met, else
  **passed**. Its one **Judgments** list (#168, `judgments_query`, `judgments_view`,
  `judgments_search`) shows every judgment of the current versions, filtered by links that
  set the URL (`?outcome=all|failed|partly|passed&judge=<judge>&sort=newest|lowest&page=<n>`,
  defaults left out), each option with its count (an outcome's under the chosen judge, a
  judge's under the chosen outcome; unscored ones only under All), newest merge first, 50 a
  page (`JUDGMENTS_SHOWN`); each tile's "N of M passed" links to its judge, "N failed" to its
  failures. Owner's decision: **Claude Haiku 5.5**
  (`JUDGE_MODEL`) on the Claude API with `ANTHROPIC_API_KEY` (an Anthropic Console workspace
  `agent-evals` capped at $5 a month), structured outputs, about $0.007 a PR for all three.
  `npm run judge` (`scripts/judge.mjs`: `--project`, `--pr`, `--limit`, `--dry-run`) judges
  what's pending; the hourly Collect workflow runs it with `--limit 20`. A result's id carries
  the judge's version (`project:pr:<n>:<judge>:v<version>`): **change a rubric or its scoring
  → bump its `version`**, and every PR is judged again at the new version while the page shows
  only the current one. A PR the judge can't judge (no issue, no checklist), one the model
  declined, and any answer that came back unusable (cut off, not JSON, breaking the rules) get
  a row with no score (and the call's cost), so a PR is never paid for twice at one version;
  only API and GitHub errors, which cost nothing, are retried next run. `lib/anthropic.mjs` is the only
  place the SDK is used; tests never call the model. **InvokeDB refuses a string cell over
  2,000 characters**: `fit_details` shortens a judge's quotes (and only then drops list
  entries, counted in `omitted`) so `details` fits, and `reasoning` is clipped.
- **Seeding a replay dataset** (#108; `scripts/seed-replay.mjs`): `node scripts/seed-replay.mjs
  [--dataset replay-v1] [--project agent-console] [--n 10] [--dry-run]` picks ~10 cases with
  `replay_candidates` + `pick_cases` (only ones with a base commit) and writes `case_row`s, with
  the dataset in the case id, to `eval_cases`. It refuses a dataset that already has cases (a
  dataset is fixed once replays ran against it; seed a new one). Needs the read-write key.
- **The replay runner** (#105, part of #86; `scripts/replay.mjs`, its pure rules in
  `lib/replay.mjs`): `npm run replay -- --dataset replay-v1 --label <name> --ref <agent-pipeline
  ref> [--model <id>] [--case <case id>] [--timeout <min>] [--dry-run]`, run by hand by the
  owner (before a `v1` move that changes behaviour, a model switch, after a big Claude Code
  release; not scheduled). It resolves `--ref` to its full commit once, at the start, and the
  callers are pinned to that commit, so every case runs the same pipeline however `main` or `v1`
  move meanwhile; when its first case starts it records the commit and `--model` in `replays`
  (#289, `commit_record`; this needs the read-write key, else it warns and runs on). After a failed
  write the next case tries again; if none gets through, the run ends saying whether the
  label's record is incomplete (`unrecorded_warning`: then don't mark it). It reads the
  dataset's `eval_cases` and, per case in turn, pushes the source tree at the case's base commit (`read_case`: the
  full sha) as one fresh commit to `replay/<label>/<case>` (`replay_branch`) in
  `stevehetzl/pipeline-sandbox` (`SANDBOX_REPO`, private), leaving out the source's workflows
  and every `.env*` file (`dropped_paths`) and putting in the sandbox's own workflows with each
  `stevehetzl/agent-pipeline/...@v1` on `--ref`'s commit and, where the reusable workflow there
  declares a `model` input (`declares_input`), `model:` set (`rewrite_callers`; without
  `--model`, any `model:` is removed, `remove_caller_input`, so a model an earlier replay left
  doesn't carry over), and the implement caller's `default_branch:` set to
  `${{ github.ref_name }}` (`set_caller_input`: implement checks out `default_branch` and opens
  its PR against it, so a dispatch on a case branch works on that branch, #198). **The Claude
  app only runs a workflow identical to the one on the default branch** (#200), so before the
  cases the runner commits these rewritten workflows to the sandbox's `main` (only when they
  differ), and every case branch gets the same files. So **one replay at a time**: two at once
  would overwrite each other's workflows on `main`. Only runs created since the case started
  count, and a dispatch that errors is retried only if no run appeared. Opens the
  case's issue there (`replay_issue`, ending with the `replay:<label>:<case>` marker in a code
  span, so the case id doesn't mention the source issue), labelled `agent` (implement refuses an
  issue without it, #196; so the sandbox's `agent-queue.yml` stays disabled, or it would start
  the issue from `main` too, and a real run refuses while it's on); dispatches `implement.yml` on the
  branch (a dispatched workflow runs the branch's own workflow files); waits for it, finds its
  PR (`pr_for_issue`) and waits for its review (`review_verdict`); closes that PR with a comment once it's reviewed (judges score a replay PR only once it's closed, #205); prints a line per case
  (`case_line`). A case whose branch exists is skipped (a label is used once). It never pushes
  to or opens anything in a source repo. Pushing workflow files needs a token with the
  **`workflow` scope** (the owner's `gh`); agents can't reach the sandbox, so they only use
  `--dry-run`, which prints every step and writes nothing.
- **The Replay workflow** (#202; `.github/workflows/replay.yml`, `workflow_dispatch`): runs the
  runner on Actions with `GH_TOKEN` = the `SANDBOX_TOKEN` secret (fine-grained: pipeline-sandbox
  and agent-pipeline), then `collect` and `judge` for `replay`, `replay:report`, and a Claude
  step with read-only tools that writes `verdict.md`; a plain step posts it to the summary and,
  with the `pr` input, on that agent-pipeline PR. `concurrency: replay` keeps it to one replay
  at a time; don't start one from a Mac while it runs.
- **Replays collected and judged** (#106; `REPLAY_PROJECT` in `lib/projects.mjs`, the rules in
  `lib/replay.mjs`): the sandbox is the project **`replay`** (a `projects` row the owner adds,
  #108, with `agent_pr_label` and `ci_workflow` so it gets work items and checks). The
  collector reads each sandbox issue's marker (`parse_marker`, `markers_of` in
  `lib/collect.mjs`) and puts `replay_label` and `case_id` on its runs and PR's `work_items`
  row (`replay_fields`), with `checks` (its first finished CI run passed: `checks_passed`),
  `num_turns` and `duration_ms` over its runs (`case_totals`; `cost_usd` as for any PR); no
  escapes, and merged or closed it's final. `npm run judge` judges only marked PRs there,
  once merged, closed, stuck or held, against the issue without its marker (`strip_marker`),
  with the same prompts; a result's id is `replay:<label>:<case id>:<judge>:v<n>`
  (`replay_result_id`, `item_result_id`) and it carries `replay_label` and `case_id`.
  `case_outcomes` turns the project's rows into `compare_labels`' input. Replays stay apart:
  their rows are all under project `replay`. The sandbox is a test bench, not a project (#209,
  `is_sandbox_project` in `lib/projects.mjs`: the `replay` slug or a project on `SANDBOX_REPO`):
  it's not in the Project menu, and no page names it as one (#212: on `/evals/replay` and its
  tabs the menu says All and the header calls it where replays run), and no tile, chart
  or row of Evals' All counts it; Work and `npm run status` leave out the sandbox's items and
  PRs (`is_sandbox_row`). Its replays show only on `/evals/replay` and the Replays tabs; the
  collect and the judges still work on it.
- **The comparison page** (#107, `app/evals/replay/page.tsx`, linked from Evals; its rules in
  `lib/replay.mjs`): `/evals/replay?a=<label>&b=<label>` (a static segment, so it takes the
  `replay` project's overview; its other tabs stay) compares two labels (#212: the same page,
  `components/replay-compare.tsx`, sits under a project at `/evals/<project>/replays/compare`,
  where its Replays tab links, `replay_href(pair, project)`, so the Project menu and the URL
  keep the project, and counts only the cases from the project's repo, `rows_of_repo`, as the
  tab does; `/evals/replay?project=<slug>` goes there): a column each with
  every judge's pass rate, checks passed and the median cost, duration and turns, then per
  case both outcomes with the case's reference PR (`case_refs`, from `eval_cases`, read across
  projects) and each replay PR in the sandbox (`replay_prs`), a case that got worse
  highlighted with what it lost (`compare_labels`). Labels come newest first
  (`replay_labels`); by default (`default_labels`) B is the newest label and A the newest
  **baseline** before it (#212, `baseline_before`), a label named `v1` or `v1<sep>…`
  (`is_baseline`) or marked as one (below), else the next older label. On the Replays tab each
  label's "against" link (`against_pair`) uses the newest baseline before it; the oldest
  baseline has none. With no replays it says how to run one.
- **Baseline marks** (#289; `scripts/replay-baseline.mjs`, its rules in `lib/replay.mjs`): a
  replay that passed becomes the baseline once `v1` moves to its commit, without replaying it
  again or renaming its label (branches and issue markers carry it): `npm run replay:baseline --
  --label <label> [--without-commit] [--allow-model] [--dry-run]`, run by the owner (read-write
  key). It's kept in **`replays`**, one row a label: `commits` (the agent-pipeline commits its
  cases ran under, from the runner; `unknown` for cases that ran before any was recorded),
  `models` (the `--model` values they ran with, `none` without one), `dataset`, `ref`,
  `baseline` 1 and `marked_at`. `check_mark` refuses an unknown label, one without a PR for
  every case of its datasets or with one still open, one run under more than one commit, and one
  whose commit isn't what `v1` points to; `--without-commit` allows a label with no recorded
  commit (an older replay), never a different one. It also refuses a label run with more than one
  `--model` value, and one run with `--model` (a model trial `v1` may not run) unless
  `--allow-model` (the repos' callers set that model now). A marked label counts as a baseline
  everywhere a `v1…` one does (the page, the Replays tab, `replay:report` and so the Replay
  workflow; `baseline_marks`), and as newest **from when it was marked**: the next replay
  compares with it even if a `v1…` label was replayed after it, while a label replayed before
  the mark still takes a baseline there was then. Marking it again (`v1` moved back) makes it
  newest again; set the row's `baseline` to 0 to take a mark back. If `replays` can't be read
  the pages and report go by names and say so.
- **The replay report** (#203, for #202's Claude step; `scripts/replay-report.mjs`, its rules
  in `lib/replay.mjs`): `npm run replay:report -- [--a <label>] [--b <label>] [--json]` reads
  the `replay` project's `work_items` and `eval_results`, every `eval_cases` row and the
  `replays` marks (the read-only key is enough) and prints the page's comparison as Markdown (`report_markdown`) or
  JSON (`replay_report`, the same data): A vs B with their cases and how many got worse, the
  measures table, each worse case with what it lost (`lost_word`, shared with the page) and
  links to its reference PR and both sandbox PRs, and the cases of the labels' datasets a label
  is missing (so a half-finished replay isn't read as a pass). The same labels as the page
  (`default_labels`; an unknown `--a`/`--b` is named and the default used); with one label it
  says there's nothing to compare and prints its numbers.
- **Model scorecards** (#424, `lib/scorecards.mjs`, the one place for the rules; tested in
  `test/scorecards.test.mjs`): Switchboard's `npm run eval` (`stevehetzl/switchboard`,
  `scripts/eval.mjs`, `lib/score.ts`) scores one model on a fixed, versioned set of made-up
  support tickets and writes JSON. These score a model inside an app, not an agent's PRs, so
  they're apart from work items and judges. **Change that JSON there → change
  `scorecard_errors`, `scorecard_rows` and `PARTS` here.** `npm run scorecard -- <file.json>
  [--dry-run]` (`scripts/scorecard.mjs`, run by hand by the owner, read-write key) checks the
  file's shape and that its summary agrees with its tickets, then stores a **`scorecards`** row
  (set version, commit, dirty, side, model, start, tickets right per part, a ticket's median
  time, the run's tokens and cost) and a **`scorecard_misses`** row per ticket not passed (its
  missed parts, cut to 2,000 characters). `scorecard_id` is
  `v<version>:<side>:<model>:<start>`, so a file stored again does nothing; the misses go in
  first, so a second go finishes a failed one. The view is the **Scorecards** tab of the
  `switchboard` project alone (`SCORECARD_PROJECT`; it must be a `projects` row),
  `/evals/switchboard/scorecards` (any other project's is a 404, and the Project menu goes to an
  overview from it): a table per set version, newest first, never two versions in one
  (`scorecard_versions`), a row per run with the same model's next to each other, each part,
  median time, tokens, cost and the commit's link, a run of only part of the set saying so, and
  each run's misses folded below.
- **Work** (#30, `lib/boards.mjs`, the one place for its rules) shows **a copy of the boards
  kept in InvokeDB** (#77, owner's call 2026-11-29: reading GitHub on each load took ~6 s,
  and Vercel's cache isn't shared between instances). `lib/boards-fetch.mjs`
  `fetch_board_items(gh, owners)` reads every open Project board of the projects' repo owners
  (`board_owners()`, else `OWNER_LOGIN`), in board order, plus their open PRs labelled
  `needs-owner`, `hold` or `agent-stuck` (#238), as the rows `board_item_row` / `needs_owner_pr_row` make.
  `lib/boards-sync.mjs` `refresh_boards` writes only what changed (`diff_rows`; a read with
  no board items never wipes the copy, `can_replace`) into **`board_items`**, and the time of
  the read into the one **`board_sync`** row, which is also the lock (one refresh at a time;
  one older than `LOCK_MS` died; InvokeDB has no conditional update, so a refresh stamps it,
  waits `LOCK_SETTLE_MS` and stands down if another stamped it after; for two stamped in the
  same millisecond, inserts skip items already stored and `one_per_item` hides a duplicate
  until the next refresh removes it) and records the pinger's last call (`pinged_at`) and the last
  error. `lib/data.ts` `board_items()` reads the copy (not cached: ~0.2 s, the same on every
  instance); by `copy_state`, a copy older than 15 s is refreshed after the response
  (`after`), and one older than 2 min (or none) is refreshed first. **`/api/boards/refresh`**
  (POST, `Authorization: Bearer <BOARDS_REFRESH_SECRET>`) refreshes even a fresh copy: the
  **Mac mini's pinger** (`scripts/boards-pinger.mjs`, pm2 `console-pinger`) calls it every
  minute, so the copy stays current with nobody looking. Refreshing needs
  **`GITHUB_READ_TOKEN`** (below, shared with #50) and **`INVOKEDB_BOARDS_KEY`** (an InvokeDB
  key, read-write on `board_items`, `board_sync` and `live_pipeline` only) in Vercel; without them Work shows
  the copy it has, and a card when there's none. A GitHub error, a token without access or a
  rate limit (`boards_error_kind`) shows a card only when there's no copy to show; other pages
  don't read boards. A failed read of the copy (#154: InvokeDB restarting for a deploy; its
  client marks its errors `service: 'invokedb'`, `invokedb_error`, so the card names InvokeDB,
  not GitHub) is tried once more after a second (`retry_once`, `lib/refresh-failure.mjs`); if
  it still fails during a refresh, `components/keep-boards.tsx` keeps the boards already on
  screen with a note in the "Updated" line (`refresh_note`) until the next good refresh, and
  shows the card only with nothing to show yet (`what_to_show`). Above the table `components/live-refresh.tsx` says
  "Updated <n>s ago" (when GitHub was read), has a Refresh button (`router.refresh()`) and
  refreshes by itself every 15 s while the tab is visible. Columns: closed/merged or a Status
  naming done → Done (shown for 14 days; a board with none in 14 days shows its last
  `QUIET_DONE_SHOWN`, 10, marked `older`, #166), a Status naming progress → In Progress, an open item whose Status names backlog → Backlog (#160: on
  the board, not planned yet), else Todo.
  Needs you: open items labelled `needs-owner`, `agent-stuck` or `you`, and open PRs labelled
  `hold` (#65) or `agent-stuck` (#238: the label is on the PR, not its issue); Backlog outranks `you` (#160: a Backlog issue labelled only `you` stays in
  Backlog). Each PR there labelled `needs-owner` or `hold` shows, in place of its stage,
  where it stands (`owner_pr_state`, from its live labels, CI and mergeable state): CI failed →
  Checks failing, conflicts with its base → Conflicts (#175: GitHub's `mergeable`, which the
  live copy reads per open PR labelled `hold` or `needs-owner` into `live_pipeline.mergeable`;
  unknown, while GitHub computes it or without the copy, changes nothing),
  `review-changes` → Changes requested, `review-ok` with CI passed (or unknown) → Ready to
  merge, else In review; Ready to merge sorts first (`work_view`'s `owner_state`, the live
  one in Work and `npm run status`). Such a PR, on no board, takes its repo's
  home board (#143, `home_boards`: the board with most of the repo's items) for its Project
  name and projects filter; a repo on no board shows its short name, under All only.
  **An issue and its PR are one row** (#315, `work_view`): an open issue on a board whose linked
  PR (`pr`) is open and needs the owner is listed once in Needs you, as the issue (title,
  number, link and ticket page) with the PR as `owner_pr`: the PR column links it, the badge
  says where it stands (`owner_row`, what `owner_pr_state` and the live lookup go by), Labels
  adds the PR's `needs-owner`, `agent-stuck`, `hold`, `you` and review labels (`shown_labels`),
  and Updated is the later of the two. Neither is repeated in another group; the issue returns to
  its group once the PR no longer needs the owner. One row too when the issue needs the owner
  itself; a PR closing several such issues shows with each. A PR with no linked issue, a closed
  one, or one on no board (under the projects filter, on no chosen board) keeps its own row. A
  search finds the pair by either. An issue's linked PR is always of its own repo (#321,
  `board_item_row`): another repo's PR can close it, but a row keeps only the number, so those
  are ignored. `npm run status` shows it once (`— PR #n Ready to merge`,
  `pr` in `--json`); Telegram keeps them apart (`pairs: false`), one message a PR.
  **The projects filter** (#269) is Chat's dropdown (`components/projects-dropdown.tsx`, shared
  with `chat-projects.tsx`), a board a project: nothing ticked shows every one, and every one
  ticked is the same (`chosen_boards`: `ticked` for the boxes, `filter` for `work_view`'s
  `boards`); the button says "All projects", else the names or their count (`filter_label`). The
  choice is the URL's `board`, once each (`?board=2&board=5`; unknown ones ignored); a change
  replaces the URL, keeps the search and goes to Done's first page. The page (#36) is one
  table grouped Needs you / In Progress / Todo / Backlog / Done (an item in Needs you isn't repeated;
  Done newest first, 10 a page: `?done=<n>`, Newer / Older, `page_of`, #75), labels coloured by
  `label_tone` and ordered by `label_badges`: `agent`, or the owner's toggle in its place, always
  first (#410), then the owner's, the review's and the rest.
  Each group collapses, and which are open is remembered in this browser (#132,
  `components/work-group.tsx`, its rules `lib/work-groups.mjs`: localStorage `work-groups`,
  `{ [group]: boolean }`, shared by every board; rendered open, the saved state applied on
  mount, kept through the 15 s refresh; nothing saved or no storage, each group's default,
  #144: Done and Backlog (#160) closed, the rest open, and Done open on its later pages so a pager link lands on it). It's read-only
  (owner's call, 2026-11-29) but for the owner's writes, the `agent` toggle (#39), Create (#45)
  and Request changes (#227), below; this app is meant to become the pipeline's console. In its
  filter row, after the search box, the owner has **New project** (#334, above; #370): an outline
  button in the accent (`.work-new`), under the dropdown up to 700px wide, and a row of its own while
  the boards load, can't be read or are empty, so it never depends on that read.
- **Search on Work** (#234, `lib/ticket-search.mjs`, the one place for the matching rule, pure
  and tested in `test/ticket-search.test.mjs`): `matches_search`: a number (`224`, `#224`) goes
  by the ticket's number, those starting with it; anything else by the title, which must have
  every word, in any order and case. The chat's `#` picker uses it too (`ticket_matches`, #226).
  The search is the URL's `q` (`work_href`, `search_href`); the server filters the stored copy's
  rows (no GitHub call): `work_groups`' `match` keeps the matches of every group and all of
  Done's, unpaged (`ticket_count`, `search_note` say how many, or that none do).
  `components/work-controls.tsx` (the projects dropdown, #269, and the box) holds the text, so the
  15 s refresh keeps it and the focus; it replaces the URL after a 200 ms pause (`router.replace`,
  no history entries), tells its own searches from a link's or Back's (`follow_url`), and a change
  of projects carries what's typed. `/` focuses the box unless a text field has focus (`is_text_field`);
  Esc clears it. While searching, a group with matches is open and one without is `hidden`;
  one the owner closes stays closed only until the search changes (`follow_search` in
  `lib/work-groups.mjs`), and nothing about them is saved (`components/work-group.tsx`).
- **Telegram when something newly needs the owner** (#213, `lib/notify.mjs`, pure and tested,
  the one place for the rules): after each call the Mac mini's pinger (`console-pinger`) reads
  the boards copy (`board_items`, with `live_pipeline` for where a held PR stands) with
  `INVOKEDB_API_KEY` (or `INVOKEDB_BOARDS_KEY`) from its `.env.local`, compares it
  (`notify_diff`) with what it saw last (`NOTIFY_STATE`, default `~/.console-notify.json`) and
  posts one message to dash (`NOTIFY_URL`, default `http://127.0.0.1:3001/api/notify`,
  `{ text }`; dash sends it to Telegram): ⚠️ an item newly in Work's Needs you, with its
  labels and where a PR stands (one message a PR, never a second for the issue whose row on
  Work stands for it, #315). What the agents finish by themselves isn't sent (owner, 2026-12-30: too many messages). Each with its link; up to `NOTIFY_SHOWN` (5) a message, then
  "and N more". The first tick, or one over an hour after the last, only records (a restart
  doesn't replay); an item is sent again only after it left and came back; an empty read
  changes nothing; the sandbox never notifies. A failed read or send only logs.
  `NOTIFY_ENABLED=0` (or `false`, `no`, `off`) turns it off; a change needs
  `pm2 restart console-pinger` on the mini.
- **Telegram when a scheduled agent has nothing to show** (#235, the same `lib/notify.mjs`,
  tested in `test/notify-idle.test.mjs`): the agents that start on a schedule
  (`SCHEDULED_AGENTS`: security-fix, deps-update, resolve), in every active project but the
  sandbox. A stored run with a cost above 0 counts (`counted_runs`; one that never starts Claude
  isn't stored); it has something to show when a `PIPELINE_ACTORS` login (`claude[bot]`,
  `github-actions[bot]`) opened a PR or an issue, or pushed a branch (the repo's activity list:
  push, force push, branch creation), while it ran (`pipeline_left`). `IDLE_RUNS` (3) in a row
  without send one message, with their cost and the latest run's link; no more until a run with
  something to show ends the row. It can't see comments, labels or dismissed alerts, and another
  agent's PR or push during a run counts too (a missed message, never a false one). The pinger
  calls `read_idle` at most every `IDLE_CHECK_MS` (10 min), never awaited by the tick, with
  `INVOKEDB_API_KEY` (the boards key can't read `runs`) and a GitHub token (`GITHUB_READ_TOKEN`, else `GITHUB_TOKEN` or the `gh` login); GitHub is read only
  when a project has new runs. State: `idle` in `NOTIFY_STATE`, per project (`at`, and each
  agent's row), so a restart doesn't send again; with none, or over an hour old, it records
  without sending. A failed InvokeDB read changes nothing; a project GitHub won't read keeps its
  state.
- **The `agent` toggle** (#39, `lib/label-toggle.mjs`, the one place for its rules; the Server
  Action `app/work-actions.ts`; `components/agent-toggle.tsx`): the app's first write. Signed in
  as the owner, each open issue (not PRs, not drafts, `can_toggle`) has "+ agent" or "agent ×"
  in its Labels cell on Work and in the header's facts on its ticket page (#410): the toggle
  replaces the `agent` badge and stands first among the labels. The action calls `session()`
  again, checks (`check_toggle`) that the repo and number are an open issue in InvokeDB's copy
  of the boards (`board_copy_rows()`: read with the read-only key, never refreshed, so a
  forged repo is refused and nothing is written to InvokeDB), then adds or removes the label
  with the session's token (`label_request`; a 404 on removal saying "Label does not exist" means it's already gone; any other 404 is a
  refusal). A
  failure (`label_error`) shows a short message beside the toggle and changes nothing. GitHub's
  answer shows at once (an issue's toggles share it, `shown_has`) until the copy agrees, at most
  `PENDING_MS`. Work refreshes itself; a ticket page doesn't, so there the toggle (its `refresh`
  prop) reads the page again every 15 s until the copy agrees, for `PENDING_MS` at most, and the
  label and the stage catch up. Signed out or as anyone else, no toggle shows. On an issue
  labelled `you`, "+ agent" is a link to its page's panel instead (#420, below).
- **Runs** (#233, `app/runs/page.tsx`, its rules `lib/runs-feed.mjs`, pure and tested in
  `test/runs-feed.test.mjs`): `/runs`, public and read-only, every active project's agent runs
  (`run_projects`: never the sandbox or replay) in one list, the chosen one beside it. **Going
  now** first, from the live copy (`live_entries`: the stage agents and, #252, security-fix and
  deps-update; on the first page only), then **finished**
  runs from InvokeDB, newest first, a page at a time (`runs_feed`, cached; `?cursor=`), stored
  by the hourly collect (the page says so). `drop_finished` hides a live run already stored.
  Titles and ticket pages come from the boards' copy (`run_ticket`, `find_ticket`'s rule).
  **The filters** (#271) are three of the multi-select dropdown (`components/runs-filters.tsx`,
  `components/projects-dropdown.tsx`): status (Running, Succeeded, Failed), project and agent
  (those of the chosen projects, `agents_of`; one none of them has is dropped), any of each,
  and every one of the three together. Nothing ticked or everything means all (`filters_of`).
  Under a line in the status menu, "Only tickets that need you" narrows the rest. The URL has a
  parameter a box (`?status=failed&status=running&project=&agent=&needs=you`, old
  `status=needs-you` still read, unknown values ignored: `parse_view`), replaced as boxes are
  ticked (no history entry), back to the first page with no run chosen (`filter_href`); what's
  on is said in words with "Clear filters" (`filters_text`). The finished runs are still read a
  page at a time, with `in` filters on `agent` and `outcome` (`stored_query`; Running alone
  reads none). **Needs you** is `work_view`'s group by number (`needs_you_keys`: an item and an
  issue's linked PR, so a PR that needs the owner counts with its issue, #315), read with `runs_of_tickets` and paged in memory (`page_runs`), never
  every run; without the boards the page says it can't tell. Succeeded is outcome `success`,
  failed `error`. The chosen run is `?run=` (a stored `run_id`, or a live run's workflow run id, which finds its
  stored job once collected: `find_chosen`; one not on screen is read from InvokeDB, a live id's
  newest job by `job_of` over `run_ids`, then `run_by_id`). It reads the boards with
  `board_items()` and refreshes like Work (`LiveRefresh`, `KeepBoards`, one around the page for
  a failed projects read); a failed read shows a plain message, or keeps what's on screen. Up to
  900px, and on a page the Chat drawer narrows (`data-drawer-narrow`, #319), the list and the
  run take turns ("← All runs", `components/run-focus.tsx` moves focus).
- **A ticket's page** (#222, `app/boards/[repo]/[number]/page.tsx`, its rules
  `lib/ticket.mjs`, pure and tested): `/boards/<repo short name>/<number>` (`ticket_path`),
  opened by a row's title on Work; the row's `repo#n` still links GitHub, and drafts stay
  plain. Public like Work, and read-only but for the owner's `agent` toggle (#410, above) and
  Request changes (#227, below).
  At the top, a breadcrumb (#282): `Work > #<number>`, Work linking to `/boards`.
  `find_ticket` takes the row from the stored copy
  (`board_copy()` in `lib/data.ts`: the rows and the live pipeline, never refreshed), never
  the sandbox's (`is_sandbox_row`): anything else is a 404 before any GitHub call. The header,
  a card across the full width (#301), has three parts. The title and number, with "GitHub"
  (a new tab; `components/github-link.tsx`, #349: the word, a new-tab icon and an accessible
  name saying what it opens, shared with the Library's document header) and, for the owner,
  "Chat about this" (#226, below) as two small buttons at the right (under the title on a
  narrow screen). The facts on one centre line: repo, the stage (`stages` and the badges in `components/work-stage.tsx`,
  shared with Work), `label_badges` (`agent` first; on an open issue the signed-in owner has the
  `agent` toggle there instead of its badge, also with no labels at all), and an issue's linked
  PR ("PR #N", to GitHub) or, on a PR's page, "Closes #N" to each issue's ticket page that the
  copy knows (`closed_issues`), and last, on a finished ticket, when it was closed (#396, `closing_time`, muted: "Closed Dec 28,
  15:21 UTC (2 h ago)", "Merged" for a merged PR; the year when it isn't this one; the age only
  while `relative_time` gives one; nothing when open or with no `closed_at`). The
  stage's reason follows its badge on the same line, left out when a label shown says it and
  kept otherwise (`header_detail` in `lib/pipeline-stage.mjs`: an issue whose PR is stuck says
  "PR #N agent stuck", the PR linked; Work's table keeps it under the badge). Then Request
  changes when it's shown: "PR #N" (to GitHub) and the rounds used, the reason it isn't
  offered on a line of its own.
  Below it, **the section list** (#283) on the left and one section on the right, at phone
  width, and on a page the Chat drawer narrows (`data-drawer-narrow`, #319), a row above it
  that scrolls sideways (`<nav aria-label="Ticket sections">`, `components/ticket-nav.tsx`):
  Ticket (the default), Changes, Runs, Judges, Chats (n). The section is
  `?tab=changes|runs|judges|chats` (none for Ticket), the list links (`scroll={false}`); which
  sections a viewer has and how `tab` is read are `ticket_sections` / `ticket_section` (`lib/ticket-sections.mjs`, re-exported by
  `lib/ticket.mjs`; no imports, since the list runs in the browser): Runs and Judges only for a repo
  that is a project (or when the projects can't be read, so they can say so), Chats only for the
  signed-in owner with a bridge, anything else shows Ticket. The list and the page both take them
  from `read_sections` (`read.ts`), so they agree. The breadcrumb, header and list are the route's `layout.tsx`, which doesn't get the
  search params, so changing section renders only `page.tsx` (text typed in Request changes
  stays); the page reads **only the open section's data**. Both read the ticket through
  `read.ts`. A new section goes in `SECTIONS`.
  **Ticket**: the body as Markdown from `ticket_body_read` (`lib/github-live.ts`, cached a
  minute). **Never a private repo's content**: `GITHUB_READ_TOKEN` reads private repos and the
  page is public, so it reads `/repos/<repo>` first and the issue only when `is_public_repo`
  (`private` false, `visibility` public or absent); otherwise, or on a failed read, a note
  and the GitHub link. Then **Changes** (#232, `lib/changes.mjs`, pure and tested;
  `components/pr-changes.tsx`): the linked PR (`changes_prs`: `pr_of`, else the newest a work
  item names; a PR row, itself), its other PRs linked; its state, size (`size_text`, the PR's
  own totals), description (not on a PR's own page) and files, each a closed `<details>` with
  its patch (`parse_patch`; a sign and a colour; a focusable block that scrolls sideways).
  Read by `pr_changes_read` (`lib/github-live.ts`, cached a minute) with the same rule as the
  body (`read_pr_changes`: a private repo's PR is never read). Patches are untrusted: rendered
  as text only. `LIMITS` caps files (100, the one page of files read), lines and characters; what
  is left out, a file with no patch and a failed read say so with a GitHub link. No PR: it
  says so.
  With the repo's project (`project_of_repo`; none: no Runs or Judges),
  **Runs**: `ticket_runs` over its `runs` (naming the issue or any of `ticket_prs`: the
  board's linked PR and every work item naming the issue; a PR row, only its own), oldest
  first, each linking its trace, `run_totals` above, and any run in progress from the live
  copy (`runs_for`); **Judges**: `ticket_judgments` (its PRs' current versions, newest PR
  first, `judgment_kind`), listed by `components/judgments.tsx` (shared with the Judges page).
  Each section says plainly when it has nothing yet.
- **Request changes** (#227, `lib/request-changes.mjs`, the one place for its rules; the Server
  Action `app/ticket-actions.ts`; `components/request-changes.tsx`): on a ticket's page the
  signed-in owner sends an agent's open PR back to the agents. agent-pipeline's `revise.yml`
  runs on `workflow_dispatch` with a `pr` input, needs `review-changes` and reads the owner's PR
  comments, so the action, in order: removes `review-ok` and adds `review-changes` (first, so
  auto-merge can't merge meanwhile), posts the text as the owner's comment, and dispatches the
  repo's `revise.yml` on its default branch. It calls `session()` again and takes the PR only if
  it's the one the stored boards or live copy link to that ticket (`check_request`,
  `request_pr`: the board's open linked PR, else the live copy's `agent-pr` PR on an
  `<issue>-` branch); then reads GitHub with the owner's token before any write (`is_agent_pr`:
  open, `agent-pr`, not from a fork). Not offered, with the reason (`request_state`), on an
  `agent-stuck` PR; with no rounds left (Revise takes a PR `ROUNDS_MAX` 2 times; used = comments
  containing `<!-- revise-round -->`); while an agent run on the PR or its issue is running,
  queued or pending, **or a Revise, Repair or Resolve run tied to no PR or branch** (a
  dispatched or `workflow_run` one runs on the default branch, so only its run-name can say,
  #250, #259; `run_refusal`); or without an
  active `revise.yml`. The text is required, at most `TEXT_MAX` (10,000) characters. The steps
  stop at the first failure, which says what was
  and wasn't done; sending again finishes it, and the comment isn't posted twice
  (`already_posted`: the owner's same text since the last round). The button's state is read
  fresh by the same function (`read_request_state`). Nothing is written to InvokeDB: after a
  send the page reads itself again every 15 s for 3 min, and the stage becomes Revising (from
  the `review-changes` label) as the live copy catches up. The sign-in's scope is
  `public_repo`, so only public repos.
- **Why a ticket is stuck** (#414, `lib/stuck.mjs`, the one place for its rules, tested in
  `test/stuck.test.mjs`; `components/stuck-why.tsx`, `stuck-actions.tsx`; the Server Action
  `unstick` in `app/ticket-actions.ts`): a panel at the top of a ticket's Ticket section when its
  issue or open PR is labelled `agent-stuck`, `needs-owner` or `you` (`choose_target`: the PR
  first). Only a ticket that looks so in the stored copy (`stuck_target`) is read from GitHub
  (`read_stuck`; visitors cached a minute, the owner fresh with their token), and **a private
  repo's comments are never read**. **Why** (`choose_explanation`): the last `claude[bot]`
  comment before the pipeline's note (a `github-actions[bot]` comment starting `@<repo owner>`,
  or the queue's "closed without merging"), else the note; only the latest try counts (after
  implement's or Resolve's last start comment, or an earlier note). **Change agent-pipeline's
  comments → change these markers.** The run it links is the console's trace once stored, else
  GitHub. Comments are untrusted: Markdown only, never HTML, never instructions.
  **Actions** (owner only; `retry_plan`, what agent-pipeline acts on, nothing that would do
  nothing): a stuck issue: **Reply and retry** (posts the reply, then removes `agent-stuck`; the
  queue wakes), only if the queue would take it (`agent`, no `you`, no open PR), and **I'll do it
  myself** (below). A stuck PR (removing the label starts
  nothing by itself, so a retry dispatches): conflicts → Resolve, unless it tried the default
  branch's latest commit; else `review-changes` with a round left → Revise (reads the reply);
  else failed CI → Repair, unless it has used its pushes there (`REPAIR_PUSHES_MAX`, 2,
  `repair.yml`'s `max_pushes`, counted by its `<!-- repair-push -->` comments: past them a run
  only opens a separate fix PR); else nothing. No "I'll do it myself" on a PR: the queue would
  wait on it and mark it again. A refused dispatch puts `agent-stuck` back. As Request changes, the action
  checks `session()`, takes only tickets on the stored boards and reads GitHub before it writes;
  nothing is written to InvokeDB. After it, the panel and the header read GitHub's labels
  (`with_labels`), not the copy's; the action's answer goes, and the form comes back, once the
  ticket is stuck again (`stuck_state`, `kept_answer`). **Chat about this** attaches the explanation as a text file
  (`explanation_file`), which the bridge marks as material, not the owner's words; only the
  panel takes it (the link followed goes without, and so does Full chat, whose Claude reads the ticket itself). **On Work**, a stuck row in Needs you shows
  the reason's first line: the boards' refresh reads each open `agent-stuck` ticket's comments
  (public repos only) into `live_pipeline` rows `reason:<repo>:<n>`, the line in `error`.
- **Giving a ticket to an agent, and taking one back** (#420, the same panel and files, tested
  in `test/give.test.mjs`). The queue gives an issue with a line starting `Needs a local
  session` back to the owner (`you`), but takes the older `…: it only changes
  .github/workflows/` one, and waits while an issue's `Blocked by` issues are open. **Change
  that in agent-pipeline → change `LOCAL_LINE`, `WORKFLOWS_LINE`, `blockers_of` and
  `give_plan`.** On an open issue labelled `you`: **Why** shows its "Needs a local session"
  lines (`local_session`; public repos, visitors too); with none and no comment, only what the
  label means. **Give it to an agent** (owner) shows the line that comes out, an optional note
  and what happens next (`give_plan`: in its turn, or after its open blockers, named; not
  offered, with why, on an open PR, an author the queue doesn't accept or no active queue).
  Steps: take the line out of the body as GitHub has it now (refused if the body changed since
  the page was read, `text_mark`), post the note as the owner's comment, add `agent`, remove
  `agent-stuck`, and **last** remove `you`, since that wakes the queue; a failure stops there,
  with `you` still on. **"+ agent" never adds `agent` beside `you`**: on Work and the ticket's
  page it's a link to the panel (`give_href`, `#owner-panel`), and the toggle's action reads
  GitHub first and refuses (`add_refusal`). **I'll do it myself** is offered on any open issue
  labelled `agent` (or `agent-stuck`) with no open PR and no agent working on it
  (`can_take_back`), stuck or not: add `you`, then remove `agent` and `agent-stuck`. On a
  ticket with nothing stuck the button is shown by the stored copy (`offers_take_back`, no
  GitHub read) and checked on GitHub when pressed.
- **Pipeline stage and Running now** (#50, `lib/pipeline-stage.mjs`, the one place for the
  rules): every open Work row gets one stage (closed and merged rows none). In order: an agent
  run in progress naming it (the newest: implement → Implementing, review → In review, revise
  → Revising, repair → Fixing CI, resolve → Resolving conflicts; the badge links the run and
  says how long it has run); `hold`, `needs-owner` or `agent-stuck` on it or its open PR →
  Waiting on owner (saying which); an open PR (the row, or an issue's linked PR): CI failed →
  Fixing CI, `review-changes` → Revising, `review-ok` with CI passed (or unknown) → Ready to
  merge, else In review; an open issue whose PR merged → Merged; labelled `agent` → Queued;
  else Not started. **A copy in InvokeDB** (#81, `lib/live-copy.mjs`, like the boards' #77):
  the boards' refresh (`refresh_boards`, under the same lock) also reads, per repo on the
  boards, the `in_progress` and `queued` workflow runs, the recent runs (for each PR's newest CI
  run, the project's `ci_workflow` or `ci`) and the open PRs (labels, head branch)
  (`fetch_live`), and writes what changed (`diff_live`) into **`live_pipeline`**: a row per run
  (`run:<repo>:<id>`), open PR (`pr:<repo>:<n>`) and repo GitHub wouldn't read
  (`failed:<repo>`), and a `meta` row with the read's time. Its errors never fail the boards'
  refresh (`live_error` in its answer). Work reads it with the boards (`board_items()` →
  `live`, `live_from_rows`), so a load makes no GitHub call; with no copy, or one older than
  `LIVE_MAX_AGE_MS` (3 min), the stages come from the labels. Durations tick from each run's
  stored `started_at`.
  A run names its PR by its PR list or its head branch, and its issue by a `<issue>-<slug>`
  branch or, for implement (dispatched on `main`), `#N` in its title. A dispatched or
  `workflow_run` Revise, Repair or Resolve run is on the default branch too, so for those the
  run-name decides (#250, `run_target`): exactly `Revise PR #<n>`, `Revise branch <branch>`,
  the same two for `Repair`, or `Resolve PR #<n>` (Resolve with no PR may work on any). A
  caller sets it with `run-name:` (every repo's callers and agent-pipeline's templates do, #259);
  without it those runs are tied to no PR. The copy keeps security-fix and deps-update runs too (#252, `UNSTAGED_AGENTS`),
  which put no row in a stage. The "Running now" strip above the table lists every such run (hidden when none), then (#216) each repo's CI and
  deploy runs in progress or queued on its default branch (`is_branch_run`, the one place for
  the filter: not the pipeline's own workflows, `PIPELINE_WORKFLOWS`, schedules, GitHub's
  dynamic CodeQL, CodeQL or Dependabot; the default branch read from `/repos/<repo>`), each
  with its workflow's name, how long it has run and a link, stored as `branch:<repo>:<id>`
  rows in `live_pipeline` (the workflow's name in `agent`, the branch in `head`). It needs **`GITHUB_READ_TOKEN`**
  (server-only, in Vercel's Production and Preview env vars): a **classic** token with `repo`
  and `read:project` (owner's call: Work's live boards, #52, read the user's Projects with it,
  which a fine-grained token can't), used only to read. Without it Work has no boards (the
  card above); a repo GitHub won't read is named and its stages come from the labels alone.
- **Sign in** (#38, `lib/auth.mjs` pure and tested, `lib/session.ts` `server-only`, routes
  `app/auth/{login,callback,logout}`, the header's `components/account.tsx`: for the owner the
  Chat button, then the login as a menu holding Sign out (Admin, #79, is in the nav since #112), `components/account-menu.tsx`, #71): a hand-written
  GitHub OAuth flow, scope `public_repo`, with a random `state` in a 10-minute httpOnly cookie.
  Only `OWNER_LOGIN` (default `stevehetzl`) gets a session: a cookie with the login and token,
  AES-GCM-sealed (key: SHA-256 of `AUTH_SECRET`) with its expiry inside, httpOnly, Secure,
  SameSite=Lax, 7 days; anyone else goes back to `/boards?signin=denied`. `session()` →
  `{ login, token } | null` re-checks the login. Env vars (Vercel, Production only):
  `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `AUTH_SECRET` (32+ characters), `OWNER_LOGIN`;
  without the first three there's no Sign in link and the app is read-only as before. The
  token never reaches a client component or a log. A write must call `session()` itself,
  never trust the header; there are six: the `agent` toggle (#39), Request changes (#227), the
  stuck panel's actions (#414, #420) and the New project page's workflow dispatch (#334), above, and
  Create and project teardown (#373), below.
- **Create** (#45, `lib/issue-create.mjs` pure and tested, the Server Action
  `lib/issue-actions.ts`, the cards `components/draft-batch.tsx`): each draft card in the Chat
  panel has two buttons, Create and Create and Assign Agent (adds `agent`, #125) and, with
  several drafts, a checkbox to leave it out; below them Create all and Create all and Assign
  Agent file the
  checked ones in the order shown, each in its own repo. The action checks `session()` and
  takes the repo only if a stored `board_items` row has it (`check_draft`), then posts the
  issue with the owner's token, never retried, after looking for an open issue of the same
  title the owner opened that day (returned instead, so a lost answer doesn't file it twice, after adding any asked-for
  label it lacks, `agent` included).
  A card's body is folded (#350, `DraftBody`; its rules `lib/draft-fold.mjs`, pure and tested):
  the first `FOLD_LINES` (6) lines as they wrap (a CSS line clamp, nothing in it scrolls), then
  "More…" / "Less" when there's more, measured again as the card changes size or is shown; open,
  it scrolls only past the conversation's visible height (`.plan-turns` is a size container),
  with no `overscroll-behavior`. Each card's state lasts as long as the chat, nothing is saved,
  and Create files the whole body.
  Results show per card; a failure doesn't stop the rest and a retry skips those created. A
  body's `#draft-N` (the planner prompt asks for it) becomes `owner/name#number` once draft N
  is created. **Only a dependency line makes a draft wait** (#330, `blocked_by`): a line
  starting "Blocked by" or "After" (a list marker, bold or a colon allowed), then the list of
  drafts and issues right after it (commas, "and", `&`, a note in brackets after one). Any
  other mention of a draft not created yet is filled with its current title in quotes ("draft N"
  if it isn't in the plan), so no `#draft-N` reaches GitHub. A dependency line naming the draft
  itself, one not in the plan, one not created yet, or drafts that block each other in a loop
  (the error names them) stops that draft's Create (`fill_refs`). A created draft stays shown as
  created in this browser after a reload (#130, `lib/draft-created.mjs`: localStorage
  `agent-created`, keyed by the conversation, the draft's repo and its original title, with the
  filled body, the newest 200); on another device the buttons show again, and Create returns
  "Already filed" for the same day. Each issue filed or found already filed is also sent to the
  bridge from the browser (#317, `send_created`), which links it to the conversation, and what
  `agent-created` remembers of a conversation goes again each time that conversation is opened
  (`link_remembered`); nothing waits for it and a failure shows nowhere. GitHub's auto-add puts
  the issue on its board. The owner's OAuth App has the callback
  `https://console.stevehetzel.com/auth/callback` (README, "Signing in"), so sign in there;
  from the old `agent-evals-app.vercel.app` host GitHub refuses the `redirect_uri`.
- **Admin** (#79, `app/admin/page.tsx`, its rules `lib/admin-health.mjs`, pure and tested):
  owner only (`session()`; anyone else gets a card), linked from the sidebar below Docs
  for the owner only (#112, `components/nav-admin.tsx`; the link only hides it). One row per part, each `ok` / `warn` (Behind) / `down` / unknown when its read failed:
  the **pinger** (`board_sync.pinged_at`, OK within `PINGER_OK_MS`, 2 min), the **boards copy**
  (`fetched_at`: OK within 2 min, Behind to 15, then Down; a stored `error` is Down; its
  `rows`), the **bridge** (`components/bridge-health.tsx` asks `/health` from the browser, as
  the Chat panel does), the **hourly collect** (`collect_runs` in `lib/github-live.ts`: the
  last 10 runs of `collect.yml` in this repo and the steps of the newest finished one, cached a
  minute, with `GITHUB_READ_TOKEN` or unauthenticated since the repo is public; a failed run is
  Down, one whose `Collect` step was skipped (no InvokeDB key) or over 2¼ h old Behind) and the
  **judges** (`judge_costs()`: every project's `eval_results`, only `judged_at` and `cost_usd`;
  the last judgment and this UTC month's spend against `JUDGE_CAP_USD`, Behind from 80%).
  The health rows are read-only; below them, the projects list (teardown, next), Admin's one
  write.
- **Project teardown** (#373, `lib/teardown.mjs`, the one place for its rules, tested in
  `test/teardown.test.mjs`; `app/admin/projects/[slug]/teardown/page.tsx`,
  `components/teardown-checklist.tsx`, the Server Action `app/teardown-actions.ts`): Admin lists
  the active projects, each with **Tear down**. **Protected** projects (`PROTECTED_REPOS`:
  `invoke-db`, `agent-console`, `agent-pipeline`, `dash`, `docket`, `pipeline-sandbox`, matched
  on the row's repo name whoever owns it, never the slug) get no link, and the page and action
  refuse them. **The console holds no token that can delete repos, and the sign-in's scope stays
  `public_repo`** (owner's call): the page shows what would be lost (commits, issues, PRs, board,
  live site; GraphQL with `GITHUB_READ_TOKEN`), then a checklist: delete the repo (a link to its
  settings), the Vercel project (under `steve-cfd0`, named like the repo, when a Vercel
  deployment or a `vercel.app` homepage shows there is one), the board (`pick_board`) and the
  local checkouts (#381: `~/dev/<repo name>`, `checkout_folder`, on every computer, after
  saving work never pushed), the last three ticked by hand (no tick blocks removing), then
  remove the project. The page also says the bridge's clone goes by itself (#374) within about
  `BRIDGE_CLONE_MINUTES` (a test holds it to the bridge's `DISCOVER_MS`), to be waited for
  before the name is used again, and names what's kept (collected rows, chats, notes in
  `workspace`, replays in `pipeline-sandbox`): **anything else a teardown leaves behind gets a
  step or a mention there**. The repo is **gone** only when the owner's
  token and `GITHUB_READ_TOKEN` both get a 404 (`public_repo` gets one for a private repo too);
  any other failure is "couldn't check" (`repo_answer`). The URL keeps the links
  (`?repo=&board=&site=&vercel=`, `teardown_href`, set with `history.replaceState`), so a reload
  after the repo or the row is gone still has them. The action (`remove_project`) calls
  `session()`, refuses a protected repo (the one sent, or any the slug's rows name), checks the
  typed name (the slug) and the 404 again, and deletes exactly one `projects` row matched on
  slug and repo (one already gone is a success), with **`INVOKEDB_PROJECTS_KEY`** (read-write on
  `projects` only), then expires `projects()`'s cache (`PROJECTS_TAG`). The project's runs,
  judgements and other rows are left, and the page says so.
- **A torn-down project's name used again** (#375, `lib/retire.mjs`, tested in
  `test/retire.test.mjs`): the new repo counts PRs from the start, so old `work_items` and
  result ids would stand for new ones. `add_project` (`scripts/projects.mjs add`, which the New
  project workflow registers with), finding no row for the slug, first moves every row under it
  in `PROJECT_TABLES` (`runs`, `work_items`, `eval_cases`, `eval_results`, `scorecards`,
  `scorecard_misses`; `spans` go with their run) to `retired_slug` (`<slug>~<UTC time>`, never a `SLUG`), rewriting the slug in
  `result_id`; only then is the row added. Nothing is deleted. A retired slug's cases are left
  out of a project's Replays tab and comparison. A protected repo's rows never move. A
  `projects` row made by hand in InvokeDB skips this. **A new table with a `project` column
  goes in `PROJECT_TABLES`.** The chats on the Mac mini are kept whole (owner's history): the
  bridge leaves those about the earlier repo off the new one's tickets (#382, below).
- **Full chat** (`full/`, read `full/README.md`): a chat as able as Claude Code in a terminal, on the owner's
  Mac mini. With `FULL_CHAT_URL` set the Chat page, the Chat panel and a ticket's Chats (`FullTicketChats`) show it in one frame (`FullFrame` in `components/full-chat.tsx`, `lib/full-chat.mjs`), rendered once by the panel and moved
  between them as the old chats are (#401, below; `shared_frame`), with `moveBefore` where the browser has it, so the frame isn't loaded again (Safari loads it again, and its page restores its tabs and unsent text). It's told only
  the theme (`/theme.js` in the gate) and, after the `#`, to open its list of what runs (`running=1`) or the ticket or document "Chat about this" named (`about_hash`): it opens a new chat in the panel, over the page, or in the frame where it is in a ticket's Chats (the runner checks it, `full/runner/find.mjs`, which also finds the box's `#` tickets and `@` files); only an address with `?c=` or `?new=1` still has the read-only chat (`OldChats` in `components/agent-panel.tsx`). All the frame tells the console is two numbers, how many chats run and how many of them wait for the owner, and null while locked (`postMessage`, `read_counts`, taken only from the frame's own window and origin): never add a name to that. They're the button beside **Chat** (`.agent-running`), which opens the panel on that list. For them the frame loads hidden with every page, in a browser that has had Full chat open (`full-chat-used`), so its page mustn't take being loaded for being seen. **The gate** locks and unlocks it with a passkey, doesn't trust the console's page and has
  no dependencies (keep it so); its rules are in `full/lib.mjs`, tested in `test/full-gate.test.mjs`. **The runner** (`full/runner/`,
  its own `package.json`: never add the Agent SDK to the root's, which Vercel installs) keeps the Claude sessions, running as the
  owner; tested with a stand-in SDK in `test/full-runner.test.mjs`. Every chat route goes in the gate's `chat_routes`, which
  needs the unlock. The old chat's chats are listed too, read only (`full/runner/old.mjs`, which never writes to them). Attached files are kept by `full/files.mjs`, and Claude is told their paths, never sent their bytes. **Its page** (`full/page/`, no build step) has
  the console's look with its own copy of the colours: `chat.js` (the lock, tabs, files, sending), `log.js` (one chat's messages, steps and
  cards), and the pure `steps.js`, `highlight.js` and `markdown.js` (`test/full-page.test.mjs`). An approval card shows all of what a tool would do: cut nothing. PRs that touch `full/` wait for the owner.
- **The bridge** (#43, `bridge/`, read `bridge/README.md`): a small Node service on the owner's
  Mac mini that runs `claude -p` (the owner's Claude subscription) for the **Chat** panel
  (#44, #63; in the header on every page since #71; called Agent until #240), reachable only over the owner's Tailscale (`tailscale serve`, port 8443) and
  only for `BRIDGE_OWNER`. Claude gets read-only tools over the bridge's own clones of the
  repos' `main` (#103: `~/.console-bridge/repos`, reset every minute, never `~/dev`; with the
  owner's notes, `stevehetzl/workspace`, read but never drafted into) (no
  writes, no secret files; it also lists file names for the chat's `@`, #229). **Shell
  commands** (#347, `gh_allowed` in `bridge/lib.mjs`, tested in `test/chat-gh.test.mjs`): a
  `PreToolUse` hook on Bash (`bridge/bash-guard.mjs`) on every planning turn allows only a plain
  `gh issue list`, or `gh issue view <number>`, with `--repo owner/name` (no host) and known
  flags (never `--jq`, which reads the environment), and refuses everything else, also when it
  can't run or read the call. **Web pages** (#331): it may `WebFetch` only the hosts of `http(s)` links in the owner's own messages of
  the conversation (`linked_hosts`, never from Claude's replies or anything it read; plain
  public host names, at most `MAX_WEB_HOSTS`), a `domain:` rule each, plus a `PreToolUse` hook
  (`bridge/web-guard.mjs`) that refuses every other host, Claude Code's own preapproved
  documentation domains too; with no links there's no web tool. No WebSearch, and the
  title run keeps no tools. A fetch's URL shows in the reply's steps. The risk that remains: a
  linked site can still receive what Claude puts in a URL on it. Unless
  `BRIDGE_REPOS` is set, the owner's repos with the topic `agent-pipeline` join the default ones
  (#329; looked up with `gh` every 5 minutes; `found_repos`, `found_mirrors`, `listed_repos` in
  `bridge/lib.mjs`, tested in `test/bridge-discovery.test.mjs`): only `stevehetzl`'s, each after
  its first clone, the list changed only when no turn is running; one that loses the topic leaves, a
  default never does. **A deleted repo's clone is deleted**
  (#374, `bridge/clones.mjs`; `removable_repo` and `is_gone` in `bridge/lib.mjs`, tested there):
  after each successful lookup, so also after a restart, GitHub is asked about each clone no
  default or found repo uses, and only a 404 deletes it, with no turn or sync running; only a real
  direct child of the mirrors folder whose `origin` is that repo, never a default's, and nothing
  with `BRIDGE_REPOS` set. **A repo made again** (#382) lists no chat about the earlier one on
  its tickets: the lookup reads each repo's `createdAt` (`repo_dates`), and
  `conversation_tickets` leaves out a mention sent before it and a filed ticket of a chat whose
  first draft for that name (else its start) came before it, never by when the ticket was
  recorded (the console sends them again). No conversation is changed. Claude works out the
  repo from the request, and returns draft issues
  naming their repo; the console files them (#45). They're a JSON array in an `issue-drafts`
  fence, which ends only at a closing fence on a line of its own (#399, a draft's body may hold
  code blocks): that rule is `bridge/drafts-block.mjs`, read by the bridge (`extract_drafts`,
  the last block) and the console (`visible_text` in `lib/plan-stream.mjs` hides it, to the
  end while it's open), so it has no imports. A finished reply whose block gave no drafts, `[]`
  aside, says it couldn't be read (`drafts_unread`). **Conversations** (#80) are kept by the
  bridge, one JSON file each in `~/.console-bridge/conversations` (`BRIDGE_CONVERSATIONS`),
  beside the Claude session they resume (owner's ask: there or InvokeDB; there, since a
  conversation only works where its session is, its text stays on the tailnet, and no write
  key is needed): `GET /conversations`, `GET /conversations/<id>`, and `POST /plan` with a
  `conversation_id` continues one. The panel's and Chat's history menu lists them, and opens
  and continues any. **Filed tickets** (#317): `POST /conversations/<id>/tickets` `{ ticket: 'owner/name#n' }`
  records a ticket filed from a conversation's draft, in `created_tickets` (never `tickets`,
  which `begin_turn` works out from the messages again): one whole reference to a held repo, else
  400 (`ticket_request`), 404 for an unknown conversation, the same one twice changes nothing,
  at most `MAX_CREATED_TICKETS` (100, then 409). It works while a turn runs (into that turn's
  copy, as titles do), leaves `updated_at` and the messages alone and tells Claude nothing.
  `GET /conversations` returns both kinds as `tickets`, each once (`conversation_tickets`).
  A reload starts the panel closed (#177), with the saved tabs (below); closing the panel or
  moving between pages keeps them as they are. A message sent while Claude works is queued (pending, removable) and goes as the next
  turn, all queued at once (`take_queued`), after Esc or Stop too; a chat that goes away (its
  tab closed, its section or page left) sends nothing more (#293), and what it had queued goes
  back in its box (`returned_text`, as when the bridge is lost), which a page only hidden shows
  again; the box grows from 2 lines to 10 (`composer_height`); both in `lib/agent-chat.mjs`. The CLI feel (#84), also there: Esc
  stops a turn; ↑ / ↓ in an empty box recall earlier messages (`history_entries`,
  `history_step`: this conversation's, then the ones this browser kept in `agent-history`,
  `remember`); a reply's text and steps keep their streamed order (`parts`, `turn_parts`; a
  stored turn shows its steps, then its text, since the bridge keeps them apart); `/new`,
  `/resume` and `/clear` (`SLASH_COMMANDS`, `slash_menu`, `parse_slash`). **`/clear`** (#367)
  starts a new conversation in the same tab, like Claude Code's: the chat shows a new one
  (`show(null, [])`), so the tab is "New chat" with no conversation until the next message, keeps
  its place and ticked projects, and after a reload doesn't show the old one (a ticket's Chats,
  whose tabs are never saved, starts with its newest chat as ever). The old conversation stays on
  the bridge, in the list and under `/resume`. While the chat is answering or has a message
  waiting, it does what picking another conversation does: that tab is left alone, its reply
  going on, and the new chat opens beside it with the same projects (`beside_tab`). Replies and
  the owner's messages (#98; queued ones stay
  plain) are Markdown, GFM pipe tables included (aligned per column, a wide one scrolling
  sideways): `lib/markdown.mjs` reads them into plain data that `components/markdown.tsx`
  renders as React elements, never as HTML, with only http(s) and mailto links. **Screenshots**
  (#99): an image pasted or dropped on the box is attached (thumbnails with ×; `check_images`:
  PNG, JPEG, GIF or WebP, 5 MB each, 4 a message, queued messages' combined by `take_queued`)
  and sent as `images: [{ media_type, data }]` (base64) with the prompt, which may then be
  empty; the bridge checks them again (`plan_images`, a 400; `MAX_BODY` 28 MB), runs a turn
  with images with `--input-format stream-json` (`claude_stdin`) and keeps only their count
  (`images` on the owner's turn), so a reloaded conversation says "N screenshots". **Files**
  (#359; the console's rules `lib/attachments.mjs`, the bridge's `plan_files`, the same limits,
  in `bridge/README.md`; tested in `test/chat-attachments.test.mjs`): PDFs and text files (by
  content, not extension) from the owner's computer are pasted, dropped or picked with the
  attach button by the box, up to 8 a message (a PDF 10 MB, a text file 200 KB, images and
  files together 20 MB); a secret name (`SECRET_NAMES`) is refused in both places. They go as
  `files: [{ name, media_type, data }]` and to Claude in the images' stream-json message (a PDF
  a `document` block, a text file marked text; never the last block, which Claude Code reads as
  typed). Each is a chip (name, size, ×), and queued or returned messages keep theirs
  (`add_attachments`). The bridge writes none to disk and keeps only their names (`files` on
  the owner's turn), which a reloaded conversation shows. The console sends none to a bridge
  whose `/health` lacks `attachments: true`. It's not part of the Next.js app or Vercel (but
  for `drafts-block.mjs`, above, which the app bundles too); pm2 runs it as `console-bridge`. **`bridge/` is a held path**: it decides what runs on the Mac.
  Never loosen its tool lists or checks without the owner.
- **Several chats at once** (#400; tested in `test/chat-concurrency.test.mjs`, the real bridge
  with a stub `claude` and `git`, and `test/chat-turns.test.mjs`). **The bridge** runs up to
  `BRIDGE_MAX_TURNS` (3; each `claude` took about 200 MB on the mini) turns at once, one a
  conversation (`turns` in `server.mjs`, by conversation id). `turn_refusal` (`bridge/lib.mjs`)
  refuses a second turn for a conversation that is answering (409: both would resume and save the
  same session), one over the limit (429) and, below, one while the clones are overdue, each
  with `wait` (`conversation`, `full`, `updating`) and `max_turns`. All that a turn saves (its
  events, a title written later, a filed ticket, Stop, the time limit) goes to its own copy; a
  turn holds its place until its `claude` has exited. **The clones are never changed while any
  turn runs** (sync, the repo list, deleting a gone clone all wait for none), and a turn waits out
  a sync under way. So that overlapping chats can't keep them old: once no whole round has run for
  `BRIDGE_MAX_STALE_SECONDS` (600) and turns are running, no new turn starts (`holding`) until
  they end and a round has run; an overdue round isn't cut short by a new turn. `GET /health`
  has `busy`, `turns`, `max_turns`, `answering` (conversation ids) and `updating`. **The
  console**: a chat sends at once (`run` in `components/agent-chat.tsx`); a refusal
  (`refusal_wait`) takes the message out of the conversation and back to the head of its queue,
  saying why (`waiting_note`, with Remove), and `lib/chat-turns.mjs` (`shared_turns`, the
  browser tab's record of which chats answer and which wait, the panel's too: `start`, `end`,
  `refused`, `wait`, `drop`; a panel tab's key starts with `PANEL_KEY`: `panel_key`,
  `is_panel_key`) asks `/health` every `WAIT_MS` (2 s), and at once when a turn there ends, and
  sends it when `place_free`, the longest waiting first, so turns in another browser tab or
  device count too. A chat's own queued messages still go as its next turn. Just after a Stop a
  refusal is retried quietly (the stopped `claude` takes a moment to exit). A bridge not yet
  restarted answers one at a time (429 without `wait`), and messages wait for it the same way.
- **Chat titles** (#270; the bridge's rules in `bridge/lib.mjs`, its run `bridge/title.mjs`,
  tested with a stub `claude` in `test/chat-titles.test.mjs`): when a **new** conversation
  starts with text, the bridge runs a second `claude` beside the reply (`title_args`:
  `claude-haiku-5-5`, setting `BRIDGE_TITLE_MODEL`; one turn, **no tools**, no session, none of
  the planner's prompt; 30 s), the message on stdin marked as text to name (`title_stdin`).
  `clean_title` keeps one line of plain text, 40 characters at most, and drops anything empty or
  odd; then, and until it answers, the title is the start of the message. The reply never waits
  and it takes none of the turns' places. The title goes into its running turn's copy of the
  conversation (`live_turn` in `server.mjs`, so neither save overwrites the other), else into the
  file, and as a `title` event while a reply streams; the console takes it from the event
  (`title_event`, `with_titles`: a list read earlier can't put the old one back) and works
  without it. Later messages never rename a conversation.
- **Chat** (#225, `app/chat/page.tsx`, `components/chat-page.tsx`, the tabs' rules
  `lib/chat-tabs.mjs`, pure and tested): the Chat panel's chats full size at `/chat`, for the
  owner (the page checks `session()`; anyone else gets Admin's kind of card, and the bridge's
  address isn't rendered; with no `NEXT_PUBLIC_BRIDGE_URL` a card says so; an unreachable
  bridge shows the panel's own notes). One chat, `AgentChat`: a tab passes `initial` (the
  conversation to open), `onConversation`, `onNew` / `onResume` (/new and /resume go to the tabs
  and their menu of past chats; the chat has no list of its own) and a `ChatTurn`. The
  chat fills the width: the conversations opened here are tabs (`open_tab`, `add_tab`,
  `new_tab`, `close_tab`, `set_tab_id`; × closes one, never deleting the conversation), each
  its own `AgentChat` kept mounted (hidden when not shown), so switching never stops a reply.
  The tabs, their row and behaviour are `components/chat-tabs.tsx` (`useChatTabs`, `ChatTabs`),
  which a ticket's Chats section (#309) uses too, so a change there changes both.
  **The panel and the page are one set of tabs** (#401, `SharedChats` in
  `components/agent-panel.tsx`; `lib/chat-place.mjs`, pure and tested in
  `test/chat-place.test.mjs`): one `useChatTabs` and one `ChatTabs`, rendered once through a
  portal into an element of their own (`.chat-host`), which sits in the panel's body, or in the
  Chat page's slot while that page shows (`shared_chats.visit`, moved back in the slot's layout
  effect cleanup, since Next keeps a left page hidden). Only the element moves, so no chat is
  ever remounted: tabs, unsent text, attachments, waiting messages, ticked projects and a
  streaming reply go both ways. **Never change the portal's container or render the chats
  elsewhere**: that remounts them. Moving loses scroll positions, so the shown chat goes to its
  newest message once it's in sight (`moved`), and its box is fitted to the new width. The chats
  mount on the panel's first open, or on `/chat` (the list is only read from then on). The
  history button and its list are `components/conversation-history.tsx`
  (`useConversationList`, `ConversationHistory`). Ticket links go by where the chats show: in
  place in the panel, a new browser tab on `/chat` (and on a ticket's Chats). The status in the
  panel's title bar and the page's head follows the shown tab, and in the panel the tab row and
  menu fit its 320px (`.agent-panel .chat-main`, a size container for the menu's height).
  **+** (#287) always adds a new empty tab at the end and shows it, its
  message box focused (the `focus` prop), even with an empty one already open; `/new` and
  "Chat about this" (`new_tab`) show an idle empty chat instead when there is one. A tab that
  **+** or `/new` adds starts with a copy of the projects ticked in the shown chat (#411; each
  chat reports its own, `onTicked`; `add_tab`), with none when none are ticked (on a ticket's
  Chats, the ticket's repo); an empty chat `/new` shows again keeps its own. Past ones
  are under a history (clock) button at the right end of the tab row (#243,
  `components/chat-history.tsx`; the tabs scroll, + and the button stay in view): a
  menu of the bridge's conversations, newest activity first (`newest_first`), read again when
  opened (and by `/resume`); ↑ / ↓ move, a choice opens its tab or shows the open one, and it
  closes on a choice, Esc or a click outside. Several tabs can answer at once (#400, above),
  each marked; Stop, Esc and closing act on their own tab's reply alone; closing a tab answering
  asks first (closing
  stops the turn), as does closing one with a message waiting. Opening a conversation or a new
  chat never takes over a tab that is answering or waiting (`shared_turns.busy()`, passed to
  `open_tab` / `new_tab`), so a waiting message is never lost. A conversation chosen from the
  history (#298), like one a link names, also never takes a new chat that holds text,
  screenshots or messages (`onFilled`); an untouched one gives way.
  The open tabs are in **sessionStorage** `chat-tabs` (#419; `CHAT_TABS_KEY`, `parse_tabs`,
  `save_tabs`: ids only, at most `MAX_TABS`), read once as the chats mount and saved on every
  change, wherever it was made, so after a reload the panel and the page have the same ones, and
  a new browser tab starts with one New chat. Expected, not bugs: each browser tab has its own
  set of chats, so a second one starts with a New chat; and a browser that restores its previous
  tabs at startup, or Reopen Closed Tab, may restore sessionStorage and so the chats (Duplicate
  Tab copies it). Missing or refused storage only means they aren't remembered. The panel's
  box, mode and width, `chat-working`, `agent-history` and `agent-created` stay in
  localStorage, and a `chat-tabs` left there from before is removed, never read (`STALE_KEYS`).
  On `/chat` only, the shown one is in the URL, `/chat?c=<id>` (`chat_href`, `mirror_href`),
  kept by
  `history.replaceState`; no other page's URL is changed. What the URL names (`?c=`, `?ticket=`,
  `?doc=`) opens on top of the tabs (`linked_tabs`), on a first load and on navigating there,
  and is used once: the entries the page writes are marked, and coming Back to one names
  nothing (`named_of_visit`), so a tab closed or switched in the panel since stays so. An id the
  bridge lacks says so and leaves a new chat. A link never takes a
  new chat that holds anything (`onFilled`), and an empty one it takes starts again under a new
  key, since a chat reads its `draft` only as it starts.
  **Coming back** (#295): Next keeps a left page hidden, so a ticket's Chats shown again keeps
  its tabs, each chat's unsent text and screenshots with them; a reload, or Next dropping the
  page (it keeps 3 routes), still clears them. Such a chat, and the panel's and page's each time
  the Chat page shows them, reads its conversation
  again (it may have gone on elsewhere) and, if the bridge's changed since the chat last saw
  it (`turns_mark`: what every turn says, since a reply fills in without `updated_at` moving),
  merges it into the view; one that couldn't be opened is tried again. Every chat also reads
  again when another chat's turn ends (`on_end`), and after the last of its own
  turns, so a reply read half written is finished. **The bridge's copy never just replaces the
  view** (#302, `merge_turns`), since after a stop it can be poorer: a message on screen stays,
  with its screenshots (its text and their count say which of the bridge's it is); a reply
  streamed here keeps its `parts` and "Stopped.", gets drafts it lacks, and gives way only when
  the owner didn't stop it and the bridge's has more (never less text or fewer steps; a
  half-written one, its cost still null and no error, only adds to what streamed, and the
  lost-connection note stays until the bridge's reply is finished); one cut
  off here that the bridge finished, whose stored text is only its last message, keeps what
  streamed and gets the missed steps and that text after it (`finish_reply`); a reply that was
  read from the bridge takes the newer read; a message the bridge never kept stays; ones
  sent elsewhere are added where they happened. A hidden box isn't sized until it shows
  (`shown`).
  On `/chat` the floating Chat button and the panel's frame are
  hidden (`section_of` is `chat`), and on leaving it the panel is open or closed as before, in
  the same mode, on the tab last shown; elsewhere its title bar has "Open in
  Chat" to `chat_href` of its shown tab's conversation, also while Claude answers. In the sidebar for the owner (`SECTIONS`' `owner` entries: Chat, Library,
  Admin; their slots are `owner_slots` in `components/nav-admin.tsx`). Conversation text goes only between the
  browser and the bridge.
- **Tickets in the chat** (#226; its rules in `lib/agent-chat.mjs`, tested in
  `test/chat-tickets.test.mjs`; the Server Actions `lib/chat-actions.ts`, shared per page by
  `components/chat-tickets.ts`), in the Chat panel and on Chat alike (`AgentChat`):
  **`#` picker**: a `#` starting a word (`hash_query`: the box's start, or after a space or
  `(`/`[`; not inside a word or an address, nor `##` or `# `, which closes it) opens a menu of
  Work's tickets, filtered by number (an exact one first) or title (`ticket_matches`), showing
  number, board and title; picking puts `owner/name#123 ` in place of the word
  (`insert_ticket`, `ticket_ref`). Its keys are the `/` menu's (`menu_key`): ↑ / ↓, Enter or
  Tab picks (Enter sends when nothing matches), Esc closes only the menu (never the turn). On a
  short panel the menu shrinks and scrolls, keeping the picked row in sight (`menu_scroll`). The
  list (`chat_ticket_list`: open first by latest activity, then those finished in
  `DONE_DAYS`, once each, never drafts or the sandbox) comes from the stored copy of the boards
  through `chat_tickets()`, which checks `session()`, read when a menu first opens with a
  project chosen (again after 2 min). **Projects** (#243, `components/chat-projects.tsx`): a
  button above the conversation, "+ Add projects" or the chosen names (their count when they
  don't fit, `projects_label`), opens a multi-select of the repos on Work (`chat_repo_list`
  via `chat_repos()`, read when the chat first shows; each project is one repo and one board;
  `project_choices`), with "All projects" (`toggle_all`) and a hint, in the dropdown Work and
  Runs share (`components/projects-dropdown.tsx`, #269, #271); it stays open while
  ticking and closes on Esc or a press or focus outside (`components/use-dismiss.ts`, shared
  with the history menu: it takes Esc first, so a running reply goes on). `#` offers only the
  chosen repos' tickets, and a miss names them (`ticket_menu`, `no_ticket_note`); **none
  chosen offers none**: the menu's one line, "Pick a project first" (`PICK_FIRST`), opens the
  dropdown on Enter or a click. A reference typed by hand and the ticket links don't depend on
  the choice. Kept per conversation in
  localStorage `chat-working` (`WORKING_KEY`, `parse_working`, `working_of`, `with_working`,
  at most `WORKING_MAX`): a new conversation starts with the shown chat's when **+** or `/new`
  adds its tab (#411, above; `/clear` keeps them too), with the ticket's repo from "Chat about
  this", else with none, and saves its choice under the id the bridge gives it. **Ticket links**
  (`link_tickets` over `parse_markdown`'s blocks, `Markdown`'s `tickets` prop): in both the
  owner's and Claude's messages, `owner/name#123` or a bare GitHub address of an issue or PR
  (`parse_inline` marks bare addresses `auto`) that has a ticket page (`chat_ticket_pages`,
  read with the repos: a row of the stored boards, else a row's linked PR → that row's page)
  links to `ticket_page` (`/boards/<repo>/<n>`); any other reference goes to GitHub, so none
  lands on a 404. A bare `#123`, code, Markdown
  links and other addresses stay as they are. In the panel a ticket link navigates in place
  (the panel stays mounted); on Chat it opens a new browser tab
  (`ticketsInNewTab`), since leaving `/chat` would take the chat out of sight (a ticket's Chats,
  stopping its reply). **Chat about this** on a
  ticket's page (owner signed in and `NEXT_PUBLIC_BRIDGE_URL` set; `components/chat-about-link.tsx`,
  the Library's too): a plain click opens the Chat panel over the page, floating or docked as
  last used (#348; one already open stays as it is), on a new chat with the reference in its box
  (`draft`, not sent, the box focused) and its repo chosen (`working`; none for a document). The
  link asks through `lib/panel-requests.mjs` (`shared_panel`; pure, tested); the request waits
  for the panel's tabs on its first open and is used once; `about_tab` (`lib/chat-tabs.mjs`)
  says which tab it gets: `linked_tabs`' rules with the panel's keys and `kept()` (only an
  untouched empty tab gives way), but a tab already started for the same ticket or document,
  with no conversation yet and still holding something, is shown again as it was left (one asked
  for with a file, #414, only if it started with the same contents). The link's
  `href` stays `chat_about_href`, `/chat?ticket=owner%2Fname%23123`, so Cmd/Ctrl-click, middle
  click (`is_plain_click`), a click before hydration or with no panel listening opens the Chat
  page, which opens a new tab (`ticket_tab`) the same way, and the URL drops the parameter. The
  hint by the box says `#` tickets.
- **Files, the ticked projects and a ticket's chats** (#229; the bridge's rules in
  `bridge/lib.mjs`, its listing `bridge/files.mjs`, the console's in `lib/agent-chat.mjs` and
  `lib/chat-tabs.mjs`, tested in `test/chat-files.test.mjs`). **`@` picker**, in the panel and
  on Chat, behaving like `#` (`at_query`: an `@` starting a word, so never an email address;
  the same keys and `insert_ticket`): the browser asks the bridge as the owner types
  (`GET /files?q=&repo=`, `files_url`, `file_menu`; an earlier answer shows cut down until the
  next arrives). It covers the chosen projects the bridge holds (`held_by_bridge` over
  `/health`'s `repos`) and always the notes in `workspace`, first among equal matches and each
  with its first heading; with no project chosen only the notes, then a line that opens the
  dropdown. A pick puts `name/path` in the box (`file_ref`), which the planner prompt says is
  relative to that repo's checkout. **The bridge lists names only** (`git ls-files`; no
  symlinks or submodules; nothing Claude may not read: `SECRET_NAMES` / `SECRET_DIRS` make both
  `DENIED` and `is_secret_path`, so change them there), refuses a repo it doesn't hold, and `q`
  never reaches a shell or a path. **Ticked projects**: every `POST /plan` sends `repos` (those
  the bridge holds); `working_note` adds them to that turn's system prompt as context, never a
  limit, and nothing with none ticked. The bridge's list changes while a page is open, so
  (#342, `send_with_projects` in `lib/agent-chat.mjs`) the chat reads `/health` again before
  sending when a ticked one is missing from the list it has, and when `/plan` refuses one, after
  which it sends once more. A message that goes without a ticked project names it. The `@`
  search does the same when `GET /files` refuses a repo (#362, `ask_files`): the list read
  changes the search's address, which is then asked; if it doesn't, the refusal shows. Every
  planning turn passes `--system-prompt-snapshot off` (#345, `claude_args`): a resumed session
  would else send its first turn's system prompt, so ticks or `planner-prompt.md` edits made
  since wouldn't reach it. **Chats**: the bridge keeps the `owner/name#n`
  references in the owner's messages on each conversation (`mentioned_tickets`, its repos only,
  older conversations read the same way) and the tickets filed from its drafts
  (`created_tickets`, #317, the bridge above), and returns both from `GET /conversations`; a
  ticket's page shows the signed-in owner a **Chats** section (`components/ticket-chats.tsx`,
  `ticket_chats`: newest first, a one-line note when the bridge can't be reached, and then no new
  chat), read by the browser, never this app's server: for the page (`TicketChatsRead`, in the
  layout), for both the section and its count in the section list (#283), which shows no number
  until the bridge answers or when it can't be reached, and again as a tab of the section gets
  a new conversation, a turn ends or the menu of past chats opens (a later read that fails
  keeps the list).
- **A ticket's chats** (#309, replacing #292's and #297's layout;
  `components/ticket-chats.tsx`): the section is the Chat page's tabs (`ChatTabs`, above; its
  rules of closing, replies going at once, waiting messages and reusing an empty tab), with **no
  card round it**, so the chat is one `--surface` box on `--page`, the heading where the other
  sections' cards put theirs. It starts with one tab (`ticket_tabs`): the ticket's newest chat,
  else an empty New chat (live: the owner replies there, draft cards keep Create), and never
  switches by itself. At the right end of the row, instead of the clock, **Past chats**
  (`ChatHistory` with a `label`; not shown with none): the ticket's conversations, newest first
  with title, last active and messages; a choice opens its tab or shows the open one. `/resume`
  opens it (with none, says so); `/new` does as on Chat. **A new chat is tied to the ticket**:
  it has the ticket's repo chosen (`tab_working`; one that **+** or `/new` adds has the shown
  chat's projects instead, when any are ticked, #411), and `AgentChat`'s `about` puts the reference
  in front of the first message unless it's there in any case (`with_ticket_ref`,
  `lib/agent-chat.mjs`, the word boundaries of the bridge's `mentioned_tickets`), which is all
  that ties it; nothing is saved before a message is sent. These tabs are only in the page:
  never in `chat-tabs` or the URL, so a reload starts again with the newest. Leaving the
  section stops a reply. Ticket links open a new tab.
- **Library** (#228, `app/library/`, its rules `lib/library.mjs`, pure and tested in
  `test/library.test.mjs`; the reads `lib/library-read.ts`, `server-only`): Markdown at
  `/library`, for the owner, read-only, in two tabs (#273). **Context** (the default): every
  `.md` file of the owner's **private** `stevehetzl/workspace` (`LIBRARY_REPO`) but its
  instructions. **Instructions**: what the agents are told (`is_instruction_path`: a root
  `AGENTS.md` or `CLAUDE.md`, and `.agents/skills/**/*.md`; a `CLAUDE.md` that only imports
  `AGENTS.md` is left out, `only_imports_agents`), a folder per repo: the workspace, each active
  project's (never the sandbox) and agent-pipeline (`library_sources`); and `bridge/planner-prompt.md`
  of this repo, shown as **Chat**. A repo with none isn't shown; one that can't be read says so
  and the others still show (`instructions_side`; without the projects, InvokeDB down, a note and
  the other repos). **The workspace is private, others may be, and the console is public**:
  `layout.tsx` and `page.tsx` each call `session()` before any read (anyone else gets Admin's
  kind of card, no GitHub call, no tabs or names); GitHub is read on the server with
  `GITHUB_READ_TOKEN`; never `'use cache'`, InvokeDB or a log for contents or names
  (`cache: 'no-store'`, React's `cache` for one request; an error carries only GitHub's status);
  tests, docs and PRs use made-up documents, never the workspace's text or names. A refused read
  says why (`github_failure`: 401, 403, 404 with the classic `repo` scope it needs, else the
  status), never the token or a path. Only a `.md` file of a repo's own tree opens
  (`is_doc_path`, then `find_doc` in `docs_of_tree`, which leaves out symlinks and submodules;
  the text is read by the tree's blob sha), and of a repo other than the workspace only those
  paths (`allowed_docs`): any other path gets a 404 card (the page returns it, not `notFound()`,
  whose boundary would stay up over the next `?doc=`; the status is 200, the response already
  streaming). **Addresses** (`doc_href`, `library_view`): a Context document is
  `/library?doc=<path>`, an instruction `?tab=instructions&repo=<name>&doc=<path>` (no `repo`
  for the workspace); the document decides the tab, so an old `?doc=` link still lands. The
  **layout** reads both tabs' trees (it gets no search params) and holds the tabs and the shown
  tree (`components/library-tree.tsx`: `folder_tree`, `filter_tree`, folders with their document
  count, top-level ones and the open document's open, a button at phone width, failures above
  it), so choosing a document re-renders only the page. Times: one GraphQL request a repo
  (`times_query`, the paths as variables, `MAX_TIMED` at most; failed or slow, the tree shows
  none); the open document's own is one `commits?path=` call. The page renders it with
  `Markdown`'s `resolve` prop (`doc_link`, `resolve_doc_link`: a relative link to another
  document of the same repo opens in the Library, whichever tab, keeping its `#section`; other
  relative links stay text; headings keep their levels; hand-wrapped lines are joined, breaking
  only after two trailing spaces or a backslash). **Only documents** (#274: `parse_markdown`
  with a resolver; chat, tickets and PR descriptions have none of it) get `- [ ]` checklists
  (read-only boxes), leading front matter as a table, reference links, GitHub's heading ids
  (`components/hash-scroll.tsx` scrolls to `#section` within the open document) and images:
  one on another site is a link with its alt text, a missing one its alt text, and one of the
  repo's own tree (`images_of_tree`; PNG, JPEG, GIF, WebP, SVG) comes from
  `/library/image?repo=&path=` (`app/library/image/route.ts`; its rules `image_response`:
  `session()` before anything, only an image of the tree, `private, no-store`, `nosniff`,
  `IMAGE_CSP` so an SVG runs nothing; never `next/image`, never raw HTML). At the top right,
  **Preview / Raw** (`&view=raw`: the file's text, with Copy). **Syntax colours** (#325,
  `lib/highlight.mjs`, pure and tested in `test/highlight.test.mjs`): Preview's fenced blocks
  of a known language (`language_of`: sh/bash, json, js, ts, yaml, css, html/xml, sql, python,
  diff, markdown and their short names; none or an unknown one stays plain, never guessed) and
  the whole file in Raw, as Markdown. `lowlight` with only those grammars, its tree made into
  `<span className>` elements (never HTML); Markdown's grammar is our own
  (`lib/markdown-grammar.mjs`: the package's italicises from any `_` and takes minutes on some
  text). Plain over `MAX_CODE` (30,000 characters; `MAX_MARKDOWN` 200,000), on an error, or if
  a character would change. **Server only**: just the Library's page imports it, and passes it to
  `Markdown`'s `highlight` prop (the chat runs `components/markdown.tsx` in the browser, so
  that never imports it; a test holds this). With it go the document's path,
  last change, a GitHub link and **Chat about this** (with a bridge address): as on a ticket's
  page (#348, above), a plain click opens the Chat panel on a new chat with `<repo>/<path>` in
  its box, not sent, and no project chosen; the link's `href` (`chat_doc_href`,
  `/chat?doc=<path>`, with `repo=<name>` outside the workspace) is for the other clicks, where
  the Chat page opens the new tab (`doc_tab`). In the sidebar for the owner.

## Code

- Node 22. `lib/` is plain ESM (`.mjs`, JSDoc), shared by the scripts and the app:
  `parse.mjs`, `signal.mjs`, `stats.mjs`, `time-to-signal.mjs`, `escapes.mjs`, `projects.mjs`
  `durations.mjs`, `judges.mjs`, `eval-stats.mjs`, `evals-nav.mjs`, `cross-project.mjs` (#185), `pipeline-stage.mjs`,
  `agent-chat.mjs` (#226: the chat's tickets too), `chat-place.mjs` (#401), `attachments.mjs` (#359), `ticket-search.mjs` (#234), `stuck.mjs` (#414; but its `read_stuck` and `send_stuck`, given a `fetch`), `notify.mjs` (#213; but its `pipeline_left` and `read_idle`, #235, given clients), `ticket.mjs` (#222) and `ticket-sections.mjs` (#283), `runs-feed.mjs` (#233), `changes.mjs` (#232; but its `read_pr_changes`, given a `get`), `request-changes.mjs` (#227; but its `read_request_state` and `send_request`, given a `fetch`), `sidebar.mjs` (#223), `chat-tabs.mjs` (#225) and `chat-turns.mjs` (#400), `panel-requests.mjs` (#348), `library.mjs` (#228; but its `context_side` and `instructions_side`, given readers, and `image_response`, #274, given the session and reads), `draft-created.mjs`, `draft-fold.mjs` (#350), `work-groups.mjs`, `markdown.mjs`, `highlight.mjs` and `markdown-grammar.mjs` (#325), `admin-health.mjs`, `status.mjs`, `label-toggle.mjs`, `refresh-failure.mjs`, `teardown.mjs` (#373; but its `read_repo_state`, `read_teardown` and `remove_project`, given a `fetch`), `new-project.mjs` (#333; #334: but its `start_project` and `read_progress`, given a `fetch`), `appearance.mjs` (#384),
  `setup-tables.mjs` (#442; but its `setup_tables`, given `call_tool`),
  `replay.mjs` (#104: the replay suite's cases, their pick and rows, two labels compared; #105: the runner's branch, caller rewrite and issue; #106: the marker read back, a case's checks, totals and outcomes; #107: the comparison page's labels, default pair and links; #203: the report's data and Markdown; #206: a project's replays for its Replays tab),
  `issue-create.mjs` (but its `file_issue`, given a `fetch`) and `auth.mjs` are pure (as are
  `live-copy.mjs`'s `live_rows`, `live_from_rows` and `diff_live`) (a
  job and its log → `runs`/`spans`; a PR → a `work_items` row; runs → the overview and a
  trace's waterfall; work items → their gaps, median/p90 per day or week, the gap that grew
  and the slowest items; a merged PR and what followed it → its escape, and work items → the
  escape rate; a `projects` row → checked settings; milliseconds → '1 h 5 min' or
  '1.5h', re-exported by `format.ts`; a PR → a judge's prompt, its answer → a score; results
  → the Judges page; a scorecard file → its rows, and rows → the Scorecards tables,
  `scorecards.mjs`, #424, but its `store_scorecard`, given a client; a path → the project picker's links, projects → the All
  table's sort; settings and a cookie → the owner's session or none) and have unit tests in
  `test/` (`npm test`, `node:test`); new pure logic gets tests too. `github.mjs`,
  `invokedb.mjs` and `anthropic.mjs` are thin clients, `collect.mjs` and `scripts/judge.mjs`
  the orchestration.
- **The app** is Next.js 16 (App Router, TypeScript) with **Cache Components** on: read
  `node_modules/next/dist/docs/` before changing how pages fetch (the block below). Every page
  reads InvokeDB at request time: an async component inside `<Suspense>` that first awaits
  `connection()`, so `next build` never needs the key (CI builds without it). The reads in
  `lib/data.ts` are `'use cache'` + `cacheLife('minutes')`. `lib/data.ts` imports
  `server-only`: the key must never reach the browser, and nothing named `NEXT_PUBLIC_*` holds
  it. Client components (`'use client'`) get plain data only (no functions as props).
- **The sidebar** (#223, `components/sidebar.tsx` `Shell`, the sections `components/nav.tsx`,
  the rules `lib/sidebar.mjs`, pure and tested): every page has a left sidebar, sticky as the
  page scrolls: the brand, then each section with a small inline SVG icon and its label
  (`SECTIONS`, in order: Chat (#225), Evals, Work, Runs (#233), Library (#228), Docs,
  Settings (#384), Admin; its `owner` entries, Chat, Library and Admin, only for the signed-in
  owner, so anyone else sees Evals, Work, Runs, Docs, Settings.
  A new section goes between Work and Docs: Settings stays right below Docs, and Admin is
  last. Each owner link
  has its own server slot, `components/nav-admin.tsx`, so it streams into its own place; until
  then a blank row holds it where `<html data-owner>` is set, from the `sidebar-owner` hint
  cookie (`OWNER_COOKIE`: set at sign in, cleared at sign out, kept in step by the slots,
  trusted for nothing), so the other links don't move. Chat's icon is the robot,
  `components/robot-icon.tsx`, shared with the Chat button and panel), the current one (`section_of`: `/evals/*` is Evals,
  `/boards/*`, a ticket's page included, is Work) filled, its icon in the accent colour, with
  `aria-current="page"`. The button at its foot collapses it to icons (labels kept for screen
  readers, a `data-tip` tooltip on hover and focus), remembered in localStorage
  `sidebar-collapsed` (`SIDEBAR_KEY`, `'1'` collapsed); `sidebar_script()`, inline in
  `<head>`, sets `<html data-sidebar="collapsed">` before paint (so no jump; `<html>` has
  `suppressHydrationWarning`), and the CSS reads that attribute. The content column beside it
  is up to 1440px wide (`.prose` keeps 720px) and its header (`.page-top`) holds the Chat
  button, Sign in and the account menu (`components/account.tsx`) at the right. Up to 700px
  wide there's no sidebar: that header shows the brand and a menu button opening the same
  sections, closed by Esc, a tap outside or a choice. The brand stays on one line there (#306):
  up to 400px the gaps tighten and the Chat button shows its icon alone ("Chat" still read);
  in Comfortable, up to 440px, the signed-in owner's brand shows its mark alone (#385); under
  360px the brand may wrap. A new button in that header must still fit at 360px. The brand, in both,
  links home (`/`, with `prefetch={false}`, since where it goes depends on who's asking).
- **Home** (#267, `app/route.ts`, its rule `home_path` in `lib/sidebar.mjs`): `/` opens `/chat`
  for the signed-in owner and `/evals` for everyone else, sign-in not set up or a session
  expired included, decided by `session()`, never the `sidebar-owner` hint. The redirect is
  temporary (307) and `Cache-Control: private, no-store`. `next.config.ts` must not redirect a
  plain `/` (it would run first).
- **Settings** (#384, `app/settings/page.tsx`): `/settings`, public and static (every choice
  belongs to the browser: no sign-in, InvokeDB or GitHub read, or server write). A list of
  panes beside the open one, laid out like a ticket page's section list (`.ticket-body`,
  `.ticket-nav`, a row above the pane at phone width and under `data-drawer-narrow`), with one
  pane, **Appearance**; another setting of how the console looks goes in it. Each of its
  settings is a radio group shown as a row of joined buttons (`.seg`, the radios visually
  hidden). **Theme**: Dark (the default), Light or System (the device's), applied at once
  (`components/theme.tsx`, its rules `lib/appearance.mjs`, pure and tested in
  `test/appearance.test.mjs`). The server renders `<html data-theme="dark">`; `theme_script()`,
  inline in `<head>` beside `sidebar_script()`, sets a saved `light` or `system` from
  localStorage `appearance-theme` (`THEME_KEY`) before the first paint, so there's no flash.
  `ThemeSync`, in the root layout, takes another tab's change (the `storage` event) on every
  page. A refused storage keeps the choice until a reload. **Size** (#385), below it, works the
  same way: Comfortable (the default: no `data-size`, or `comfortable`) or Compact, saved as
  `appearance-size` (`SIZE_KEY`) and set by `size_script()` before the first paint (the sizes,
  Look below). The Chat's message box is fitted again when its text's size or its own width
  changes (#391: the panel's corners, the drawer's edge, the window), one in a hidden panel once
  it shows (`fit_box`, `components/agent-chat.tsx`).
- Routes (#49; nav: the sidebar, #223: Chat · Evals · Work · Runs · Library · Docs · Settings · Admin, Chat, Library and Admin for the owner only, #112, #225, #228, #240; `/chat` is Chat, `/runs` Runs, `/library` the Library and `/settings` Settings, all above): `/` is home, above
  (with `?board=` or `?done=`, Work's old links, to `/boards`). `/boards` is Work
  (#30: every board of the owner, below); `/boards/<repo>/<number>` is a ticket's
  page (#222, above); `/projects/new` is the New project page (#334, above; owner only). For the signed-in owner, a **Chat** button at the top right of the content (every page,
  left of the login menu, #71, #223) opens a floating, draggable, resizable chat with Claude on the
  Mac mini, #63 (its title bar shows whether the bridge answers; it drags by that bar and resizes
  from any of its four corners, #318, the opposite one staying put, at the minimum size and the
  window's margins too, `resize_box`; at 560px and narrower, `SHEET_MAX`, it's a fixed sheet
  along the bottom, with no handles and no drag). **The box the owner chose** (#323) is kept
  apart from the one shown, in localStorage `agent-panel-box`: only their own drag or resize
  changes it (`chosen_box`: a move takes the place and keeps the chosen size, a resize the size
  it changed, a press that changed nothing saves nothing), never hiding or closing the panel,
  changing pages or resizing the window. A smaller window fits what's shown (`shown_box`), and a
  larger one gives back the chosen size and place; with nothing chosen it's the default
  bottom-right box. A stored box with no width or height is ignored (`parse_box`). The drawer's
  width goes the same way. **The drawer** (#319): a
  button left of Close, "Dock to side" / "Float", puts the same element (so the chat never
  remounts) at full height on the right, with no title-bar drag or corners; its left edge is a
  `role="separator"` that changes the width by pointer or ← / →. Above 900px wide it pushes the
  page (`--drawer-w` on `<html>`, the right padding of `.shell`), from 561px to 900px it covers
  it, and the sheet has no dock button; closed or on `/chat`, the page is full width. The width
  is `DRAWER_W` (420px), at least `MIN_W`, and when it pushes at most what leaves the sidebar
  and `MIN_PAGE_W` (480px) of page (`drawer_limits`; where both can't fit, just above 900px,
  `MIN_W` wins); it's fitted again as the window or sidebar changes, the chosen width kept.
  Media queries don't see the pushed page, so under 700px `<html data-drawer-narrow>` stacks
  what wouldn't fit (tiles, `.grid-2`, the Library's tree, Runs' two panes, a trace's bars, a
  ticket page's section list): a new multi-column layout needs a rule there, or a container
  query, as Work's tables have.
  Mode and width are in localStorage `agent-panel-mode` and `agent-panel-width`, apart from the
  floating box:
  `components/agent-panel.tsx`, its geometry `lib/agent-panel.mjs`, its chats in tabs (#320,
  the Chat page's too, #401; Chat, above) of `components/agent-chat.tsx` (its rules `lib/agent-chat.mjs`, #80); the browser streams from the bridge at `NEXT_PUBLIC_BRIDGE_URL`,
  never the server; see `bridge/README.md`. `/evals` is Evals' All, the console's front page across every
  project (#185, its combining in `lib/cross-project.mjs` `cross_project`, pure and tested,
  over `overview`, `activity_window`, `time_to_signal` and `escape_rate`): one range for the
  whole page (`RANGES`, `parse_days`, `evals_href` in `lib/evals-nav.mjs`: All by default,
  `?days=7|30|90`, kept by the sort links), six tiles (runs, cost, success, agent PRs merged,
  median time to signal, escape rate), runs and cost per day or week (weeks past 28 days)
  stacked by project (`project_color`: a slot by the project's place in the list), the runs
  succeeded and failed per bucket (#219, stacked, failed in red on top; cancelled ones in
  neither; a bucket with nothing to rate shows –) and time to signal (median and p90
  of labelled → E2E over the work items of every project with an agent PR label), then the
  table (runs, cost, success, last run over the range, sortable by `?sort=&dir=`). The charts
  and tiles cover the real range up to now (a quiet project adds nothing); the table's rows
  follow #166's quiet rule. The replay project is never in any of it. **Every chart names the
  dates it covers** (`span_label` in `lib/stats.mjs`: "Mar 2026 – Dec 2026", or "Nov 10 – Dec 9,
  2026" for two months or less, in a `.chart-span` by its title), on `/evals`, a project's
  overview and its time to signal. **Quiet projects** (#166,
  `activity_window` and `quiet_note` in `lib/stats.mjs`, the one place for the rule): a
  project with no run in the chosen range (7/30/90 on All's table, the overview and time to
  signal) shows that range up to the end of its last run's UTC day instead of now, and says
  so ("No agent runs since Dec 23; showing the 30 days before then."); All marks the row
  quiet; a project with a run in the range, or the range "All" (every run), is unchanged. `/evals/<project>` (overview, range All by default, `?days=7|30|90`;
  with the project's description), `/evals/<project>/runs`, `/evals/<project>/runs/<run_id>`,
  `/evals/<project>/signal` (time to signal, range All by default, `?days=7|30|90`; CI and the review run
  side by side from the PR's opening, so both are timed from it and the merge from the later;
  below it the escape rate per day or week of the merge, and the escapes with their evidence),
  `/evals/<project>/judges` (#5, the Judges tab since #158, `/evals/<project>/evals` redirecting to it: each judge's pass rate, pass rates by week of the merge, every judgment with its reasoning, filtered by outcome and judge, #168), `/evals/<project>/replays` (#206, the Replays tab, next
  to Judges; `project_replays` and `replay_href` in `lib/replay.mjs`: the labels that replayed
  a case whose source is the project's repo, from `eval_cases` (`case_refs`, else the case
  id), newest first, each with its cases and a link to the comparison, or how to seed and run
  one; for the `replay` project itself it redirects to `/evals/replay`), `/evals/replay`
  (#107, two replay labels compared, above), `/evals/switchboard/scorecards` (#424, above),
  `/auth/login`,
  `/auth/callback` and `/auth/logout` (#38, sign in, below; sign in and out end at `/`, a
  refused or failed sign in at `/boards?signin=…`, which says so;
  `/plan`, the Chat panel's first home, redirects to `/boards`), `/admin` (#79, owner only, below; `/admin/projects/<slug>/teardown`, #373)
  and `/about`
  (Docs, called About until #240: the data's source, the glossary, adding a project). Every Evals page opens with
  the Project menu (`components/project-picker.tsx`, from `app/evals/layout.tsx`; its links and
  the All table's sort are `lib/evals-nav.mjs`): a project keeps the current tab, All goes to
  `/evals`. Every read in `lib/data.ts` filters on the project (`board_items()`, every
  board, reads InvokeDB's copy of the boards, not one project's rows), and a run of another project reads as not found. `next.config.ts`
  redirects the old URLs permanently: `/p/<project>/*` → `/evals/<project>/*`
  and a pre-#11 run's `/runs/<id>` to InvokeDB's (`/runs` itself is the Runs page). Redirects run
  before pages, and `test/redirects.test.mjs` fails if one takes a sidebar section's address
  (#264).
- **Look** (#224, the app's one look, no style switcher): a **terminal** style, all in
  `app/globals.css`'s tokens and shared rules; a new page uses them, never its own values.
  Type: `--font-mono` (`ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`, a system
  stack, no download) everywhere, in two sizes (#385, Settings): **Comfortable** (the default,
  body about 15px) and **Compact** (`<html data-size="compact">`, the #224 look: body 13px,
  small text 11–12px, h1 18px, h2 14px). One `--scale` token (1.15, and 1 in Compact) makes the
  difference, through the **`--pxN` tokens** (`--px13: calc(13px * var(--scale))`, named by
  their Compact pixels). **New styles must use them** for every font size and every px size that
  holds text or spaces it (heights, paddings, gaps, column and sidebar widths), adding a token
  in `:root` when one is missing (`test/appearance.test.mjs` fails on a fixed px `font-size`,
  the charts' `.tick` aside). 1px borders, `--radius`, focus outlines, media and container query
  widths, the page's maximum widths, the text inside the SVG charts and the Chat panel's box,
  handles and limits (`lib/agent-panel.mjs`) stay in real pixels; never CSS `zoom` or a
  `transform` on the page. An SVG icon beside text keeps its Compact `width`/`height` and is
  scaled by a rule in `globals.css`. Where Comfortable doesn't fit, let it wrap or scroll in its
  own box, in Comfortable only (`:where(:root:not([data-size='compact']))`): the
  Library's tree narrows and its document header wraps. A container query set by how wide text
  is needs a Comfortable width 1.15 times Compact's: in `em`, one query does both (Work's
  tables, in both sizes, move labels and PR under the title when `.work-box` is under 64.2em,
  about 960px in Comfortable and 834px in Compact, #389), else in px a Comfortable copy (the
  chat's key hints). Text is monospace and
  runs wide: keep tables in `.table-wrap` and let rows of links wrap. Shape: flat panels
  (`--surface` on `--page`) with 1px `--border` and one corner radius, `--radius` (3px); no
  shadows (a floating panel takes the stronger `--axis` border). Text: `--ink`, `--ink-2` for
  secondary text; `--accent` (lavender in dark, a darker violet in light) for the current item,
  focus, links and primary buttons. Status text uses `--good-text`, `--warning-text`,
  `--critical-text` (each 4.5:1 or more on `--page`, `--surface` and `--hover` in both themes);
  the plain `--good`/`--warning`/`--critical` are for marks and charts only. Badges (`.badge`
  for outcomes and verdicts, `.label tone-*` for labels and stages, `.flag`) and buttons are
  **outlined**: the word and its border in the colour (`currentColor`), no fill; green good,
  amber warning (`tone-owner`), red critical, accent running, muted grey with a quiet border.
  Keyboard focus is a 2px `--accent` outline on every link, button, input and summary. Work's
  group headings take their group's colour (`data-group`) after ▾ / ▸ and their count; the
  Chat panel has a `❯` prompt before the box and shows steps as Claude Code does,
  `⏺ Name(detail)` (`step_view` in `lib/agent-chat.mjs`). The theme is `<html data-theme>`,
  dark by default (Settings, above). The dark values are in two places, the
  `prefers-color-scheme` block (only for `data-theme='system'`) and `data-theme='dark'`: change
  both together. Both also smooth the text (`-webkit-font-smoothing: antialiased` and
  `-moz-osx-font-smoothing: grayscale`, #417: macOS otherwise draws light text on dark
  heavier); the light theme keeps the browser's default. Code in the
  Library (#325) is coloured by the `--syn-*` tokens (keyword, string, number, comment, name,
  deleted; 4.5:1 or more on `--page` and `--surface`, tested), styling highlight.js's `.hljs-*`
  classes under `.library-doc`: no theme from the package, never `--series-*`. Charts keep
  the `--series-*` and status colours (a checked palette); only their text, grid and frame
  follow the look.
- Colours: dark by default, or light, or the device's, by `data-theme` (the reader's choice on
  Settings, #384); the chart colours are from the dataviz reference palette: each agent has a fixed categorical slot
  (`agent_color` in `lib/format.ts`: InvokeDB's agent names keep theirs everywhere, others take
  one by their place in the project's `agent_workflows`), outcomes use the
  status colours with their word. Charts are hand-drawn SVG (`components/bar-chart.tsx`, hover
  tooltip, a table view), no chart library. Works at phone width.
- **Terms** (#27): `lib/glossary.ts` is the one place the app's terms are defined (a sentence
  or two each; Cost is the API-equivalent price Claude Code reports, not a subscription bill).
  `<Term id>` (`components/term.tsx`) marks a term with a dotted underline and shows its
  definition on hover, focus or tap; use it where a term first appears on a page (tile labels,
  table headers, chart titles), and `/about` renders the whole glossary. A new term shown in
  the app gets an entry there, not an inline explanation. Each project page opens with one
  `page-note` line saying what it answers.
- CI (`.github/workflows/ci.yml`): lint, typecheck (`next typegen && tsc`), tests and build on
  every PR and push to `main`.
- **E2E after each deploy** (#18, `.github/workflows/e2e.yml`, on `deployment_status`, which
  Vercel's GitHub app sets): a successful deploy runs the Playwright test in `e2e/`
  (`npm run e2e`, `playwright.config.ts`; `E2E_BASE_URL`, default production) against
  `https://console.stevehetzel.com` for production and the preview's own URL for a PR, with
  the `x-vercel-protection-bypass` header from the repo secret
  `VERCEL_AUTOMATION_BYPASS_SECRET` (without it previews are skipped). It only opens pages:
  Evals lists `invokedb`; its overview, runs, a run's trace and time to signal show data; no
  console errors from the app's origin. A failed deploy or E2E run reports with the build log
  (`vercel inspect --logs`, secret `VERCEL_TOKEN`): production → one open issue
  "Production deploy or E2E failed" (labelled `bug`, later failures comment on it), a preview
  → a comment on its PR, and a Telegram message (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`).
  Each secret is optional; what's missing is skipped with a notice. The E2E test isn't part
  of `npm test` or CI (it needs a deploy). When a page's markup changes, keep `e2e/` in step.
- **Hosting: Vercel**, live at **https://console.stevehetzel.com** (since 2026-11-29: a CNAME
  `console` in the owner's Cloudflare zone `stevehetzel.com`, **DNS only**, not proxied, so
  Vercel can issue its certificate); `https://agent-evals-app.vercel.app` stays attached and
  works too (`agent-evals.vercel.app` is someone else's). Use the new address for anything
  new (links, OAuth callbacks). The project `agent-console` is on the owner's **personal Hobby account**, team
  slug `steve-cfd0` (sign in with **Continue with GitHub**; signing in by email lands on a
  different account, Dirty Devices LLC). Vercel's GitHub integration deploys `main` to
  production and every PR to a preview (its own URL, behind Vercel's login). Env vars in the
  project (Production and Preview): `INVOKEDB_API_KEY`, a **read-only** key for all tables
  (`agent-evals-vercel`; the read-write key stays in `.env.local` for the collector),
  `INVOKEDB_BASE`, `GITHUB_READ_TOKEN` (#50, #52: read-only GitHub for the Work page's
  boards and live stages, and the Library's private repo, #228; never `NEXT_PUBLIC_*`), and for the boards' copy (#77)
  `INVOKEDB_BOARDS_KEY` (read-write on `board_items`, `board_sync` and `live_pipeline` only),
  `INVOKEDB_PROJECTS_KEY` (read-write on `projects` only, for Admin's teardown, #373) and
  `BOARDS_REFRESH_SECRET` (the pinger's; the same value in the Mac mini's `.env.local`). Nothing in the repo configures Vercel; a new env var is added in the
  project's settings, then redeployed.
- **Dates read back from InvokeDB** are ISO 8601 UTC with milliseconds since
  stevehetzl/invoke-db#365 (2026-11-28). Before that they were `YYYY-MM-DD hh:mm:SS A`, UTC, to
  the minute; `parse_db_date` (`lib/dates.mjs`) reads both, so keep using it, and
  `changed_fields` still compares work-item dates to the minute (harmless). Durations are
  their own `duration_ms` columns.
- The collector loops over the active projects and is idempotent per project: a workflow run
  already in that project's `runs` is skipped (after its backfill it only lists runs from 2
  days before its newest one), spans are written before their run, and a work item (keyed by
  project and PR) is only updated when a field changed; closed ones, and merged ones with E2E
  whose escape is decided, aren't looked at again. A merged PR's changed files (and those of
  its candidate fixes) are read only once its 7 days have passed and while its `escaped` is
  still null; rows from before #15 have none, so the next collect backfills them. A project
  that fails (#147: GitHub won't read its repo, say) is skipped with a `::warning::` (saying
  plainly when the token can't read the repo: set `COLLECT_GITHUB_TOKEN`) and the others, and
  judging, still run; `npm run collect` exits non-zero only when every project failed. `scripts/migrations/` holds one-off data changes (the 2026-11-28 one put the
  pre-#11 rows under `invokedb`; the 2026-11-29 one moved `agent-evals` rows, and the slug in
  `eval_results.result_id`, to `agent-console`).
- The agent runs: one per job whose `claude-code-action` step ran. A job's log names its PR,
  issue or branch in `PR:`/`ISSUE:`/`BRANCH:` env lines; the rest comes from the PRs' links.
- A PR's linked issue is always of its own repo (#338, `normalize_pr` in `lib/collect.mjs`):
  closing issues of other repos are dropped, with their labels, reopen dates and bodies, and a
  branch named after one's number links no issue (`link_maps`).

## Schema

`lib/schema.mjs` is the one definition of the InvokeDB tables (string, number and date columns;
booleans as 1/0 numbers). To change it, edit that file and run `node scripts/setup-tables.mjs`
(`lib/setup-tables.mjs`, tested in `test/setup-tables.test.mjs`), which only adds tables and
columns. Each table has a `folder`, its project's folder in the account (`switchboard` for
`scorecards` and `scorecard_misses`, `agent-console` for the rest): a new table is created in
it, the folder first if it's missing; a table that's somewhere else is reported, not moved.
Renames, moves, type changes and drops are done by hand in the app.
The account is marked internal in InvokeDB (no counted caps; done 2026-11-28 with a direct SQL
update, since the admin area refuses an admin's own account).

## How work is tracked

- **A CLI session starts with `npm run status`** (#83, `scripts/status.mjs`, its formatting
  `lib/status.mjs`, pure and tested): Work's view from InvokeDB's copy of the boards (Needs
  you, In Progress, each board's next Todo, `(queued)` when labelled `agent`, and its Backlog
  count; `--board <n>`,
  `--all`, `--json`), grouped by `lib/boards.mjs`'s own rules, no GitHub calls; it warns when
  the copy is over 10 min old (the pinger may be down). The boards and Work are the live
  status; the workspace handoffs (`HANDOFF.md` across projects, and each project's
  `projects/<project>/<NAME>_HANDOFF.md`) hold decisions and what waits on the owner, not issues.
- Issues in this repo, in priority order on the project board **agent-console**
  (https://github.com/users/stevehetzl/projects/2). "What's next" is the top `Todo` item. The
  board adds new open issues by itself (filter `is:issue is:open`).
- Every change has an issue; branch `<issue>-<slug>`, open a PR with `Closes #N`. Merge only when
  the owner says so. Commit or push only when asked or when working an issue.
- **No `Co-Authored-By` or other Claude attribution** in commits or PRs.
- Gaps found in InvokeDB (missing API or MCP features) become issues in `stevehetzl/invoke-db`,
  not workarounds here when they're small to fix there.

### The cloud agent (stevehetzl/agent-pipeline)

The workflows in `.github/workflows/` other than `ci.yml` and `collect.yml` are thin callers of
[agent-pipeline](https://github.com/stevehetzl/agent-pipeline)'s reusable workflows (adopted
2026-11-28, agent-pipeline#3), the same pipeline InvokeDB runs:

- The owner labels an issue `agent`; the **queue** starts **implement** on it, one at a time, in
  board order. The agent branches, makes the change, runs lint, typecheck, tests and build, and
  opens a PR labelled `agent-pr`.
- **Review** (Claude) labels each PR `review-ok` or `review-changes`; **revise** answers or fixes
  the findings (2 rounds at most); **repair** fixes failed CI; **resolve** merges `main` into
  conflicting PRs; **automerge** merges once CI passed and the review said `review-ok`. A PR
  touching `.github/` gets `needs-owner` instead. `hold` keeps any PR for the owner.
- `agent-stuck` means it needs the owner; `agent-found` issues are follow-ups an agent filed
  (bugs are queued by themselves, the rest wait for the owner's `agent`).
- **security-fix** (CodeQL, every 3 hours) and **deps-update** (monthly) open their own PRs.
- The agents have no InvokeDB key and must never write to it (their callers say so). Settings
  for the agents (check commands, the review's focus) are the callers' `with:` inputs.
- Secrets: `CLAUDE_CODE_OAUTH_TOKEN` (set), `PROJECTS_TOKEN` (optional, for board order; without
  it the queue takes issues by number and follow-ups aren't added to the board).
- The callers pin `@v1`; a fix in agent-pipeline reaches this repo when the tag moves.

## InvokeDB access

- `.env.local` (gitignored, never commit it or print it): `INVOKEDB_BASE`
  (`https://api.invokedb.com`) and `INVOKEDB_API_KEY` (read-write, all tables). Only server-side
  code and scripts use the key; it must never reach the browser.
- **The hourly collector** (`.github/workflows/collect.yml`, #6) runs `npm run collect` in
  Actions with the repo secrets `INVOKEDB_API_KEY` (the read-write key) and `INVOKEDB_BASE`, and
  reads GitHub with the workflow token or `COLLECT_GITHUB_TOKEN` (optional, for another repo's
  job logs if the workflow token can't read them). The Replay and New project workflows (above)
  are the only others with an InvokeDB key; the agent workflows have none. Without the secrets
  it leaves a notice and stops. In Vercel the app's keys that write are
  `INVOKEDB_BOARDS_KEY` and `INVOKEDB_PROJECTS_KEY` (Hosting, above).
- Rows: `POST /api/v1/query`, `/count`, `/create`, `PUT /api/v1/update`, `POST /api/v1/delete`
  (bearer key). See `~/dev/invoke-db/AGENTS.md` ("Richer queries", "MCP server") and the per-table
  API docs in the app.
- Schema: the MCP server `POST https://api.invokedb.com/mcp` (JSON-RPC, same bearer key):
  `create_table`, `add_columns` (string, number and date columns only), `list_tables`,
  `describe_table`, `query_rows`, and the row tools. Relations are plain id columns.
- The account is on a plan with caps (rows, API calls a month and per second). Batch writes, and
  tell the owner if a cap gets in the way (an admin can make the account internal).

## Secrets and safety

- The repo is **public**: never commit keys, tokens or `.env*` files.
- **A job that holds a write key or token restores no Actions cache** (#351): any process of
  a job on `main` can write that cache, an npm package's included. Its `setup-node` steps have
  `package-manager-cache: false` and no `cache:` (`test/workflow-caches.test.mjs`).
- Read GitHub data with `gh` (public repo, the owner's login); no tokens in code.
- `ANTHROPIC_API_KEY` (the judges, #5) is in `.env.local` and the repo secrets: a key of the
  Anthropic Console workspace `agent-evals`, capped at $5 a month. Server-side and scripts only.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
