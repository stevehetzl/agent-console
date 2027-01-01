# Replays: past issues run again under a candidate pipeline

Covers `lib/replay.mjs`, `scripts/replay.mjs`, `seed-replay.mjs`, `replay-baseline.mjs`, `replay-report.mjs`, `.github/workflows/replay.yml`,
`app/evals/replay` and a project's Replays tab. How to run one: [setup.md](setup.md), "Replaying cases".

A replay runs a dataset's cases (past issues, `eval_cases`) in the private `stevehetzl/pipeline-sandbox` under a candidate agent-pipeline commit or model.
The judges score the PRs, and two **labels** (one replay each) are compared. The owner runs it before a `v1` move that changes behaviour, a model switch or
a big Claude Code release. It isn't scheduled.

## The runner (#105)

- **It never pushes to or opens anything in a source repo.** Agents can't reach the sandbox: they use `--dry-run` only.
- **One replay at a time.** Claude's GitHub app only runs a workflow identical to the one on the default branch (#200), so the runner commits the rewritten
  callers to the sandbox's `main` too, and two replays would overwrite each other's. The Replay workflow has `concurrency: replay`; don't start one from a
  Mac while it runs.
- `--ref` is resolved to a full commit once, at the start, and the callers are pinned to it. Without `--model`, any `model:` an earlier replay left is
  removed.
- A case's branch is the source tree at its base commit as one fresh commit, without the source's workflows and `.env*` files (`dropped_paths`).
- Implement checks out `default_branch` and opens its PR against it, so the caller's is set to `${{ github.ref_name }}` (#198).
- The case's issue is labelled `agent`, since Implement refuses one without it (#196). So the sandbox's `agent-queue.yml` stays disabled; a real run refuses
  while it's on.
- The issue ends with the marker `replay:<label>:<case>`, in a code span so the case id doesn't mention the source issue.
- A dispatch that errors is retried only if no run appeared. A label is used once: a case whose branch exists is skipped.
- Pushing workflow files needs a token with the `workflow` scope (the owner's `gh`, or `SANDBOX_TOKEN` in Actions).
- **A dataset is fixed once replays ran against it.** `seed-replay.mjs` refuses one that has cases: seed a new one.

## Collected and judged (#106)

- The sandbox is the project `replay` (`REPLAY_PROJECT`), so its rows stay apart. It's a test bench, not a project (#209): no menu, tile, chart, Work row or
  notice counts it (`is_sandbox_project`, `is_sandbox_row`). Only `/evals/replay` and the Replays tabs show it, and collect and the judges work on it.
- The collector reads each issue's marker and puts `replay_label` and `case_id` on its rows. The judges score only marked PRs, once closed (the runner
  closes a PR after its review, #205), stuck or held, against the issue without its marker, with the usual prompts. It has no escapes.

## Comparing, and baselines (#107, #212, #289)

- By default the newest label is compared with the newest **baseline** before it: a label named `v1` or `v1-…`, or one marked in the `replays` table.
- **Marking** (`npm run replay:baseline`) saves replaying `v1` again: once `v1` moves to the commit a replay ran under, that replay is the baseline. A label
  is never renamed, since branches and markers carry it. `check_mark` refuses an unknown or unfinished label, one that ran under several commits or models,
  and one whose commit isn't `v1`'s. `--without-commit` allows a label with no recorded commit, never a different one; `--allow-model` a model trial, once
  the callers set that model.
- A mark counts as newest **from when it was made**, so a label replayed before it keeps the baseline there was then. To take one back, set the row's
  `baseline` to 0.
- When writing the commit to `replays` failed for a label, the runner says its record is incomplete: don't mark it.
- The report lists the cases a label is missing, so a half-finished replay isn't read as a pass. The page and the report use the same functions
  (`compare_labels`, `default_labels`).
- Under a project the comparison is `/evals/<project>/replays/compare` and counts only the cases from that project's repo.
