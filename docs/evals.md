# Evals: collector, escapes, judges, scorecards, pages

Covers `lib/collect.mjs`, `parse`, `signal`, `time-to-signal`, `escapes`, `judges`, `eval-stats`, `scorecards`, `stats`, `cross-project`, `evals-nav`,
`projects`, `scripts/collect.mjs`, `judge.mjs`, `scorecard.mjs` and `app/evals`. Replays: [replays.md](replays.md). The tables: `docs/PLAN.md` and
`lib/schema.mjs`.

## Projects

- A project is a row of `projects`: a GitHub repo whose agents run Claude Code in Actions, which workflows are agents, the agent PR label, and the CI,
  deploy and E2E workflows. Turn one off with `active` 0. Every row of `runs`, `work_items`, `eval_cases` and `eval_results` carries its `project`; `spans`
  join by `run_id`.
- Without `agent_pr_label` a project has runs but no work items. The work-item rules (`lib/signal.mjs`) are the pipeline's labels; a repo with other ones
  would need options there.
- A run of another project reads as not found.

## The collector

- **Idempotent per project.** A workflow run already in `runs` is skipped (after the backfill it lists only from 2 days before the newest one). Spans are
  written before their run. A work item, keyed by project and PR, is updated only when a field changed; closed ones, and merged ones with E2E and a decided
  escape, aren't looked at again.
- An agent run is one job whose `claude-code-action` step ran. The log names its PR, issue or branch in `PR:`, `ISSUE:` and `BRANCH:` env lines.
- A PR's linked issue is always of its own repo (#338): others are dropped, and a branch named after one's number links no issue.
- One project failing (#147) is a warning and the others go on; it exits non-zero only when every one failed. For a repo the workflow token can't read, set
  `COLLECT_GITHUB_TOKEN`.
- `changed_fields` compares dates to the minute, from when InvokeDB gave no more (before 2026-11-28). Durations have their own `duration_ms` columns.

## Deploys and E2E (#478)

- `deploy_workflow` is a workflow, or **`status:<context>`** for a project deployed outside Actions (`status:Vercel`). The time is the first success of that
  status on the PR's merge commit or a later first-parent commit of the default branch: a merged branch's own commits carry a preview's.
- With a status, only `e2e_workflow` runs that a `status` event started count, and a PR deployed before the first of them gets no `e2e_at`. It was never tested,
  so don't backfill one.
- A deploy time already stored is kept and not read again.
- The page ends at the last step the project tracks (`last_step`): E2E (once an item has reached it), the deploy or the merge. PRs deployed before E2E ran are counted apart.

## Escaped defects (#15, `lib/escapes.mjs`, the one place)

- The rule is at the top of the file: within 7 days of the merge, a bug-fix, repair or security PR that names the PR or rewrites its lines; a revert; or the
  issue reopened. A shared file alone hasn't counted since `v2` (#167). Dependabot and `deps/*` PRs never count, nor does a repair of a PR's own CI before its merge.
- `work_items.escaped` is null until the 7 days have passed, then 1 or 0, with `escape_rule`. **Change the rule → bump `ESCAPE_RULE`**: the collector then
  decides older rows again, `REDECIDE_PER_RUN` a project and run, writing every field. Otherwise a decision never changes.
- The undecided rows are found with InvokeDB's `empty` filter (#137): how an empty number cell reads back can't be trusted.
- It's a heuristic: a common line can match, a fix elsewhere doesn't, and it sees only labels, branches, titles, bodies and patches.

## LLM judges (#5, `lib/judges.mjs`, the one place for the rubrics)

- Three judges score each finished agent PR: **scope**, **done_when**, **quality**. They never see the review's comments, so they stay independent of the
  pipeline they measure.
- **Change a rubric or its scoring → bump its `version`.** A result's id carries it, every PR is judged again, and pages show only the current version.
- done_when also gets the CI result on the PR's last commit and the review's label (#162). An item that needs a live service, a browser or production is
  "can't tell", and "unverified at runtime" is never "partly". It fails only on an item not met.
- `judgment_kind` (`lib/eval-stats.mjs`) is the one rule for failed, partly met and passed, for the list and the counts.
- quality reads the repo's root `AGENTS.md` at the PR's base, and nothing it links to.
- Files past `DIFF_BUDGET`, lockfiles and binaries are listed by name, never silently cut.
- **A PR is never paid for twice at one version:** one that can't be judged, that the model declined, or with an unusable answer gets a row with no score.
  Only API and GitHub errors, which cost nothing, are retried.
- Owner's decision: Claude Haiku 5.5 (`JUDGE_MODEL`), about $0.007 a PR, on an Anthropic Console workspace capped at $5 a month (`JUDGE_CAP_USD`).
  `lib/anthropic.mjs` is the only place the SDK is used.
- `fit_details` keeps `details` under InvokeDB's 2,000 characters a cell: quotes are shortened first, then entries dropped and counted in `omitted`.

## Model scorecards (#424, `lib/scorecards.mjs`, the one place)

- They score a model inside Switchboard, not an agent's PRs, so they're apart from work items and judges. **Switchboard's JSON changes (its
  `scripts/eval.mjs`, `lib/score.ts`) → change `scorecard_errors`, `scorecard_rows` and `PARTS`.**
- A run's id is `v<version>:<side>:<model>:<start>`, so storing a file again does nothing. The misses go in before the run, so a second go finishes a failed
  one.
- Versions of the ticket set are never in one table. The tab is the `switchboard` project's alone; another project's address is a 404.

## The pages

- `/evals/<project>/…`: the Project menu keeps the tab. `next.config.ts` redirects the old `/p/…`, `/runs/<id>` and `/evals/<project>/evals` addresses for
  good.
- **Quiet projects (#166, `activity_window`, the one place):** one with no run in the chosen range shows that range up to its last run, and says so. On All,
  only the table does this; its tiles and charts cover the real range up to now.
- Every chart names the dates it covers (`span_label`). Days and weeks are UTC. In success rates a cancelled run counts in neither, and an empty bucket
  shows –.
- CI and the review run side by side, so both are timed from the PR's opening, and the merge from the later of the two.
- **Colours follow the agent, never its rank** (`agent_color`, `project_color`: a slot by place in the list). Charts are hand-drawn SVG
  (`components/bar-chart.tsx`), no library.
- Cost is the API-equivalent price Claude Code reports, not a bill: the agents run on a subscription.
