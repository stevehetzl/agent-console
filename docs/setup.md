# Setting up and running the console

Local setup, the day-to-day commands, New project, replays, the services on the Mac mini, and every setting. The short version is in the
[README](../README.md).

## Running it

```sh
npm install
npm run dev        # http://localhost:3000
npm test           # unit tests (node:test)
```

Put `INVOKEDB_BASE` and `INVOKEDB_API_KEY` (read-write, all tables) in `.env.local`, then make
the tables (`lib/schema.mjs` is the schema; the script only ever adds). Each table goes in its
project's folder in the account (`switchboard` for the scorecard tables, `agent-console` for the
rest), which the script makes if it's missing; a table that's somewhere else is reported, not
moved:

```sh
node scripts/setup-tables.mjs --dry-run && node scripts/setup-tables.mjs
```

## Day to day

```sh
node scripts/projects.mjs add my-app --repo me/my-app --workflows claude,review   # measure a repo
npm run collect [-- --project my-app]          # read new runs and PRs into InvokeDB
npm run judge [-- --limit 20]                  # judge finished agent PRs (needs ANTHROPIC_API_KEY)
npm run status [-- --board 2 | --all | --json] # Needs you, In Progress, the next Todo items
npm run scorecard -- <file.json> [--dry-run]   # store a Switchboard model score (Evals → switchboard → Scorecards)
```

## New project

Actions → **New project** → Run workflow (from `main`) stands up a project for the agent
pipeline: it runs [agent-pipeline](https://github.com/stevehetzl/agent-pipeline)'s bootstrap
from `v1` to make the repo (public) with a Next.js starter, its board, workflows, ruleset and
secrets, a Vercel project with its first deploy (`vercel`, on by default), and the row that
makes agent-console measure it. The run's summary links what was made and lists the steps left
to a person. Turn on `dry_run` first to create nothing and read the plan in the log.

```sh
gh workflow run new-project.yml -f name=my-app -f description='What it is' -f dry_run=true
```

The owner can also start it from the console: **New project** on Work (`/projects/new`) takes a
name, a one-line description and whether to deploy to Vercel, refuses a repo that already
exists, then shows the run's jobs and steps as they go, and at the end links the repo, its board
and the live site. A run that stopped part way is started again from Actions.

To take a project down again, **Admin** lists the projects, each with **Tear down**: it shows
what would be lost, links to where you delete the repo, the Vercel project and the board, tells
you to delete your local checkouts (`~/dev/<repo>`, on every computer, after saving any work
that was never pushed), and,
once GitHub answers 404 for the repo and you've typed the name, removes the project's row (with
`INVOKEDB_PROJECTS_KEY`). The console can't delete repos. The console's own repos and a few
others are protected (`lib/teardown.mjs`). Your chats about
the project, any notes on it in `workspace` and any replays of it in `pipeline-sandbox` are
kept. So are the runs and judgements already collected: when
the name is used again, `projects.mjs add` (which New project registers with) first moves them to
a slug no project can have (`my-app~<time>`), so the new project starts empty. A `projects` row
made by hand in InvokeDB skips that.

The name is lower-case letters, digits and hyphens, 40 at most. A failed run can be started
again with the same name: what's done is skipped. It needs, and stops naming what's missing:

| Where | Name | What |
| --- | --- | --- |
| `factory` environment, secret | `FACTORY_GITHUB_TOKEN` | A classic token with `repo`, `workflow`, `project` and `read:org` |
| `factory` environment, secret | `FACTORY_VERCEL_TOKEN` | A token for the team `steve-cfd0` (only with `vercel`) |
| `factory` environment, secret | `FACTORY_PROJECTS_TOKEN` | Optional: a classic token with `project`, set on the new repo as `PROJECTS_TOKEN` |
| `factory` environment, variable | `CLAUDE_INSTALLATION_ID`, `VERCEL_INSTALLATION_ID` | The GitHub apps' installation ids |
| Repo secret | `CLAUDE_CODE_OAUTH_TOKEN` | Set on the new repo for its agents |
| Repo secret | `INVOKEDB_API_KEY`, `INVOKEDB_BASE` | Registers the project (the read-write key) |

Limit the `factory` environment to the `main` branch, and keep the `FACTORY_*` tokens out of
the repo's secrets, where a workflow on any branch could read them
([#328](https://github.com/stevehetzl/agent-console/issues/328) has the steps).

## Replaying cases

Before a `v1` move that changes behaviour, a model switch or a big Claude Code release, replay a
dataset's cases (`eval_cases`) in the private `stevehetzl/pipeline-sandbox` under the candidate
agent-pipeline ref (and model), by hand:

```sh
npm run replay -- --dataset replay-v1 --label <name> --ref <agent-pipeline ref> \
  [--model <id>] [--case <case id>] [--timeout <minutes>] --dry-run   # print the plan first
npm run replay -- --dataset replay-v1 --label <name> --ref <ref>       # then replay
```

`--ref` is resolved to its full commit at the start: every case runs that commit, however `main`
or `v1` move meanwhile, and it's recorded with `--model` in InvokeDB (the `replays` table) for
marking the replay as a baseline (that needs the read-write key; with a read-only one the replay
warns and runs on).

Each case, one at a time, gets a branch `replay/<label>/<case>` in the sandbox (the source repo's
tree at the case's base commit as one fresh commit, without its workflows or `.env*` files, with
the sandbox's workflows calling agent-pipeline at that commit), an issue there labelled `agent` with a
`replay:<label>:<case>` marker line, and `implement.yml` dispatched on that branch; the runner
waits for implement and the review, and prints a line per case. Nothing is pushed to or opened
in the source repos. Pushing workflow files needs a token with the **`workflow` scope**: run it
with the owner's `gh` (`gh auth refresh -s workflow`). A label is used once: a case whose branch
exists is skipped.

**Or in the cloud** (#202): Actions → **Replay** → Run workflow (or
`gh workflow run replay.yml -f label=<name> -f ref=<ref> [-f pr=<agent-pipeline PR number>]`)
does the same on a runner, one replay at a time. Then it collects and judges the replay, compares
it with the newest baseline (or the `baseline` input), and a Claude step reads the comparison and
the PRs of any case that got worse and writes a verdict ("Safe to move `v1`" or what regressed)
to the run's summary, and as a comment on the agent-pipeline PR when `pr` is given. It needs the
secret `SANDBOX_TOKEN`: a fine-grained token for `pipeline-sandbox` and `agent-pipeline` with
Contents, Workflows, Issues, Pull requests and Actions read and write.

Once the hourly collect and `npm run judge` have the results, compare two labels (the same
comparison as `/evals/replay`; the read-only key is enough):

```sh
npm run replay:report                              # the newest label against the newest baseline
npm run replay:report -- --a <label> --b <label>   # or any two
npm run replay:report -- --json                    # the same as JSON
```

It prints Markdown: the two labels and how many cases got worse, each judge's pass rate, checks
passed and the median cost, duration and turns, each case that got worse (what it lost, with
links to its reference PR and both sandbox PRs), and the dataset's cases a label is missing (not
replayed, or not collected yet), so a half-finished replay isn't read as a pass. With only one
label it prints that label's numbers.

**Baselines.** A label named `v1` or `v1-…` is a baseline (the pipeline as released), and so is
a label marked as one. So a replay that passed doesn't have to run again once `v1` moves to the
commit it ran under:

```sh
npm run replay:baseline -- --label <label> --dry-run   # run the checks, write nothing
npm run replay:baseline -- --label <label>             # mark it (needs the read-write key)
```

Move `v1` first: marking refuses a label whose recorded commit isn't the one `v1` points to, an
unknown label, and a label without a finished PR for every case of its dataset (a one-case or
unfinished replay; collect it first). A replay from before commits were recorded needs
`--without-commit`, if you know it ran what `v1` is. A model trial isn't what `v1` runs, so a label
replayed with `--model` is refused unless you add `--allow-model` (once the repos' callers set that
model), and one whose cases ran with different `--model` values is always refused. The marked label
keeps its name and counts as the newest baseline from the moment it's marked: the next replay is compared with it by
default, on `/evals/replay`, the Replays tab, in `replay:report` and in the Replay workflow. To
take a mark back, set `baseline` to 0 on its row in the `replays` table. Replay `v1` itself only
when it moved to a commit that wasn't replayed.

`.github/workflows/collect.yml` collects and judges every hour; the Mac mini also starts it
each hour, since GitHub's schedule skips runs. The board pinger runs on the Mac mini too:

```sh
# .env.local: BOARDS_REFRESH_SECRET=<the same value as in Vercel>
pm2 start scripts/boards-pinger.mjs --name console-pinger && pm2 save
```

The pinger also sends a Telegram message through dash (#213) when an item newly
needs you (⚠️: a PR labelled `needs-owner` or `hold`, an issue labelled `you`, stuck
agent work), each with its link, several in one message (5, then "and N more"). It reads the
boards copy with `INVOKEDB_API_KEY` (or `INVOKEDB_BOARDS_KEY`) from `.env.local`, remembers
what it saw in `~/.console-notify.json` (`NOTIFY_STATE`) and posts to dash at
`http://127.0.0.1:3001/api/notify` (`NOTIFY_URL`). What the agents finish by themselves isn't sent. Its first minute, or one after an hour's
gap, sends nothing, so a restart doesn't replay old items; the replay sandbox never notifies;
if dash is down it logs and goes on. To turn it off, put `NOTIFY_ENABLED=0` in `.env.local`
and `pm2 restart console-pinger`.

It also says when a scheduled agent keeps running with nothing to show (#235): 🔁 when
`security-fix`, `deps-update` or `resolve` used Claude in 3 runs in a row and the pipeline
(`claude[bot]` or `github-actions[bot]`) opened no PR or issue and pushed no branch in that repo
while any of them ran, with what they cost and the latest run's link. One message a row: a run
with something to show ends it. At most every 10 minutes it reads the runs from InvokeDB (this
needs `INVOKEDB_API_KEY`; the boards key can't) and, for new ones, the repo's issues and activity
from GitHub (with `GITHUB_READ_TOKEN` or `GITHUB_TOKEN` in `.env.local`, or your `gh` login), and keeps what it saw in the same state file. Like the
others, its first check, or one after an hour's gap, only records. It can't see a comment, a
label or a dismissed CodeQL alert, and a PR or push by another agent during a run counts as that
run's. After pulling a change to the pinger, `pm2 restart console-pinger`.

## After each deploy (#18)

`.github/workflows/e2e.yml` runs on the `Vercel` commit status of each deploy of `main`. A
successful deploy gets the Playwright test in `e2e/` against https://console.stevehetzel.com:
the main pages load with data and no console errors. A failed deploy, or a failed test, is
reported with the Vercel build log: an issue labelled `bug` (later failures comment on it) and a
Telegram message.

```sh
npx playwright install chromium
npm run e2e                                      # against production
E2E_BASE_URL=http://localhost:3000 npm run e2e   # or any other deploy
```

Its repo secrets are each optional (without one, that part is skipped with a notice):
`VERCEL_TOKEN` (scope `steve-cfd0`, for the build
log), and `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` (the report).

## Configuration (Vercel)

| Env var | What |
| --- | --- |
| `INVOKEDB_API_KEY`, `INVOKEDB_BASE` | A **read-only** InvokeDB key, for everything the app reads |
| `INVOKEDB_BOARDS_KEY` | Read-write on the boards copy's tables only (`board_items`, `board_sync`, `live_pipeline`) |
| `INVOKEDB_PROJECTS_KEY` | Read-write on `projects` only, for Admin's teardown to remove a project's row |
| `GITHUB_READ_TOKEN` | A classic token with `repo` and `read:project`, to refresh the copy and to read the Library’s files (the private workspace repo, and each repo’s instructions) |
| `BOARDS_REFRESH_SECRET` | 32+ random characters, the pinger's bearer secret |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `AUTH_SECRET`, `OWNER_LOGIN` | Sign in with GitHub, owner only (below) |
| `FULL_CHAT_URL` | Full chat's Tailscale address (`FULL_ORIGIN` in `full/.env`), for Chat; without it there is none |

Keys and tokens stay on the server; nothing secret is `NEXT_PUBLIC_*`.

**Signing in:** the app is public and read-only. Only `OWNER_LOGIN` can sign in (GitHub OAuth;
an encrypted, httpOnly session cookie for 7 days), which turns on the Chat panel and page, the `agent`
toggle on Work and on an issue's ticket page (it labels issues with the owner's token), Request
changes on a ticket's page, New project, the Library and Admin (with its project teardown).
Set up a GitHub OAuth App with the callback `https://console.stevehetzel.com/auth/callback`
(and a second one with `http://localhost:3000/auth/callback` for local use), and put the four
sign-in vars in Vercel's Production environment.
