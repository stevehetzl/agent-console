# agent-console

**The console for a team of AI coding agents:** what they're working on across every repo, and
how well they do it. Live at **https://console.stevehetzel.com**.

The agents are real. Claude agents running in GitHub Actions, through
[agent-pipeline](https://github.com/stevehetzl/agent-pipeline), pick issues off a project
board, open pull requests, get reviewed by another Claude, fix what the review finds, repair
failed CI and merge. They build [InvokeDB](https://invokedb.com), this repo and more.
agent-console collects every one of those runs and answers three questions:

- **What's happening?** Every board in one view, what needs a person, and which agents are
  working right now.
- **How well are the agents doing?** Traces of every run, cost and success rates, time to
  signal, defects that escaped, and LLM judges that score each pull request.
- **What should they do next?** A chat with Claude that reads the repos and drafts issues for
  the agents.

Its data lives in InvokeDB, "the database for you and your AI agents", so the console is also
a working showcase of the product it measures. (Called agent-evals until 2026-11-29.)

## Screenshots

The sections (Evals, Work, Runs, Docs and Settings; for the owner Chat, Evals, Work, Runs, Library,
Docs, Settings and Admin) are in a **left sidebar** that stays put while the page scrolls; its
button at the foot collapses it to icons, and this browser remembers that. On a phone a menu
button at the top opens the same sections. Sign in, the account menu and the Chat button sit at
the top right of the page.

The console is dark by default; **Settings** (`/settings`, for anyone) makes it light or has it
follow the device. Its text and spacing are **Comfortable** (body text about 15px) by default,
or **Compact** (13px) if you choose it there. This browser remembers both.

The console's home (`/`, and the name at the top of the sidebar) opens **Chat** for the signed-in
owner and **Evals** for everyone else.

### Work: every board in one view

![Work: Running now, Needs you, In Progress and Todo](docs/screenshots/work.webp)

**Running now** lists the agent runs going this minute (here, the implement run on
#275), then the CI and deploy runs on each repo's default branch, so you can see a merged change
build and go live. Below it, every repo's project board in one table: **Needs you** first (PRs held for the
owner, each with its state, such as Ready to merge or Changes requested, and issues labelled
for a person; a held PR and the issue it closes are one row), then In Progress, Todo, Backlog and Done (the last two collapsed until opened). Each row shows its **pipeline stage**
(Queued, Implementing, In review, Waiting on owner…), its labels and its PR. It's read from a
copy of the boards kept in InvokeDB and refreshed every minute, so it loads fast.

A **projects** dropdown above the table (the one Chat has) filters it to the projects you tick,
one, several or all; with none ticked it shows every project, and the button says
**All projects**. The table follows as you tick, and the choice is in the URL
(`/boards?board=2&board=5`), so it survives a reload and can be bookmarked.

The **search box** beside it finds a ticket as you type: by words of its title, in any
order and any case, or by number (`224` or `#224`). It works with the projects filter and looks in
every group, Backlog and all of Done's pages included (Done holds what finished in the last 14
days). Groups with matches open and the others hide, the page says how many tickets match, and
clearing the box puts the groups back as you had them. The search is in the URL
(`/boards?q=…`), so it survives a reload and can be shared. `/` focuses the box and Esc clears
it.

A row's title opens its **ticket page** (`/boards/<repo>/<number>`): the issue's (or PR's)
description, what the agent changed, every agent run on it with its trace, count and total cost,
and the judges' scores of its PR, in one place. Under a header with its stage, labels and PR, a
list on the left (a row on a phone) switches between **Ticket**, **Changes**, **Runs**,
**Judges** and, for the signed-in owner, **Chats**, one at a time; the section is in the address
(`?tab=runs`), so a reload, Back or a shared link keeps it. A repo that isn't a project here has
no Runs or Judges. On an open issue the signed-in owner can hand it to the agents, or take it
back, with **+ agent** / **agent ×** in that header, as on Work. **Changes** shows the linked
PR's description, state and size (`13 files · +928 −232`) and each changed file, which opens to
its diff; very large diffs are cut and binary files have none, each saying so with a link to
GitHub. Its `repo#n` still links GitHub. A private repo's text or PR is never shown.

When an agent's PR isn't what was wanted, the signed-in owner sends it back from that page:
**Request changes** opens a box, and sending it removes `review-ok`, adds `review-changes`,
posts the text on the PR as the owner's comment and starts the repo's **Revise** workflow. It
says how many of the two revise rounds are used, and isn't offered while an agent is working on
the PR, on an `agent-stuck` PR or with no rounds left. If a step fails it says which were done;
sending again finishes it without posting the comment twice.

A ticket that's **stuck** (`agent-stuck`) or waits on the owner (`needs-owner`, `you`) says why at
the top of its page: the agent's latest explanation, who wrote it and when, with links to the
comment and the run (only for a public repo). On Work, a stuck row in Needs you shows its first
line. The signed-in owner can act there: **Reply and retry** posts the text as their comment, takes
`agent-stuck` off and, for a PR, starts the agent that would act on it (Revise, Resolve or
Repair); an empty box only retries. **Chat about this** opens a chat with the explanation attached
as a file (with Full chat, only the ticket's number: its Claude reads the ticket itself). Where a retry would do nothing, it isn't offered, and the panel says why.

An issue marked as the owner's (`you`) shows its "Needs a local session" line as the reason, and
**Give it to an agent** hands it over: the line comes out of the issue's text, an optional note is
posted as a comment, `agent` goes on and `you` comes off, so the queue takes it in its turn or
waits for its open `Blocked by` issues. "+ agent" on such an issue opens this panel. The other way,
**I'll do it myself** swaps `agent` for `you` on any issue no agent is working on and that has no
open PR.

### Runs: what the agents are doing and just did

**Runs** (`/runs`, public and read-only) is every project's agent runs in one list, newest first:
those going now at the top with how long they've run, then the finished ones, each with its issue
or PR, project, agent, outcome and how long ago. Choosing one shows it beside the list: its ticket
(linking to its page on Work), model, duration, turns and cost, with links to its full trace and
to GitHub. Filter by status (Running, Succeeded, Failed), project and agent with three dropdowns,
each taking several (nothing ticked means all); "Only tickets that need you", in the status one,
narrows the rest. The filters and the chosen run are in the URL, so a view can be bookmarked. On a
phone the list shows first and a run opens in its place. Finished runs are stored by the hourly collect, so one that
just ended may be missing for up to an hour.

### Evals: how the agents are doing

The home page for visitors. **Evals** opens on every project at once, over all time by default (or 7, 30 or 90 days):
tiles for runs, cost, success rate, agent PRs merged, median time to signal and escape rate;
runs and cost per day or week stacked by project; the runs that succeeded and failed, and time
to signal, over time; then a table with a row per project. Every chart says the dates it covers. Pick a
project for its own pages:

![A project's overview: agent runs, cost, success rate, median run, runs and cost per day, and a table by agent](docs/screenshots/evals.webp)

One project's overview (InvokeDB here, over 30 days): **417 agent runs**, their cost, a 98%
success rate and the median run time, then runs per day by agent, cost per day and a table by
agent. Cost is what the same tokens would cost on the Claude API, not a bill: the agents run
on a Claude subscription. The other tabs are **Runs** (every run, each opening as a trace
waterfall of its steps), **Time to signal** (from issue to merged and deployed, gap by gap,
plus escaped defects), **Judges** (the LLM judges' scores: pass rates, by week, and
the failures with their reasoning) and **Replays** (the project's replayed cases, label
against label).

### The Chat panel: planning work with Claude

<img src="docs/screenshots/agent-panel.png" alt="The Chat panel: a floating chat, &quot;What should get done?&quot;" width="420">

For the signed-in owner, the **Chat** button at the top right of every page opens a chat with Claude Code running
on the owner's Mac mini. Describe a change in any repo; Claude reads the code and the open
issues, asks what it needs, and drafts issues for the agents. It only plans: it can read the
repos but never edits code. It feels like the Claude Code CLI: conversations are kept and can
be resumed, messages queue while Claude works, Esc stops a turn, ↑/↓ recall history, Claude's
steps show as they run, and `/new`, `/resume` and `/clear` work in the box. `/clear` starts a
new conversation in the same tab, with the same projects; the old one stays under `/resume`.
(While Claude is answering there, the new one opens in a tab beside it, so the reply goes on.)

The panel holds its chats in tabs: + starts another, × closes one (the conversation stays), and
the history button at the right end of the row lists the past ones. The tabs stay while you move
between pages or close the panel, and are remembered in this browser; after a reload the panel
is closed and has the same ones.

The panel floats, and a button in its title bar docks it to the side: a full-height drawer on
the right whose left edge you drag (or move with ← / →) to change its width. On a window wider
than 900px the page makes room for it; narrower, it covers the page. **Float** puts the panel
back where it was, and the mode and width are remembered in this browser.

For longer planning, **Chat** (`/chat`, in the sidebar for the owner) is the same chat full
size: the panel's own tabs, not a copy. What you open, close or switch in one place is so in
the other, and moving between them keeps unsent text, attachments, waiting messages and a reply
that's streaming. `/chat?c=<id>` opens a conversation, so it survives a reload or a bookmark.
The panel links its shown tab's conversation there ("Open in Chat", also while Claude answers)
and is hidden on that page.

Several chats can be answered at the same time, up to 3, each tab marked while Claude answers in
it; Stop, Esc and closing a tab act on that tab alone. A conversation answers one message at a
time. When the bridge is full, a message waits, says so, and sends by itself once there's room.

A new conversation is named by Claude: at first its tab shows the start of the message, and a
few seconds later a short title ("Mobile sign-out button"), which the history menu and a ticket
page's list of chats show too. If that doesn't work, the start of the message stays.

To bring a ticket into the conversation, type **`#`** at the start of a word: a menu lists
Work's tickets (open first, then the recently finished), filtered as you type by number or
title, and picking one (↑/↓ and Enter or Tab, or a click) puts its full reference,
`owner/name#123`, in the box. The menu lists only the tickets of the projects chosen with the
**+ Add projects** button above the conversation, a multi-select dropdown with "All
projects"; with none chosen it offers no tickets, and its one line, "Pick a project first",
opens the dropdown. The choice is remembered per conversation in this browser, and a new chat
from **+** or `/new` starts with the projects of the chat that was showing. A ticket's
page has **Chat about this**, which opens the Chat panel over the ticket, floating or docked as
you last had it, on a new chat with that reference in the box and its project chosen, not sent.
The panel's other chats stay as they are (a reply there goes on), and pressing it again shows
the chat it started. Cmd/Ctrl-click or a middle click opens it on the Chat page instead. With Full chat on, it always
opens there: a new chat with the reference in the box and the ticket's project picked. Any
`owner/name#123` or GitHub
link to an issue or PR in the conversation links to its ticket page when it has one (it's on a
board, or it's the linked PR of an issue there; on the Chat page, in a new browser tab so a
reply isn't cut off), else to GitHub.

To point Claude at a file, type **`@`**: a menu lists the files of the chosen projects and,
always, the owner's notes in `workspace` (first, each with its title), asked of the bridge as
you type. Picking one puts `name/path` (e.g. `invoke-db/AGENTS.md`) in the box. With no project
chosen it offers only the notes, and a line that opens the dropdown. Secret files are never
listed. The chosen projects also go with each message, so "what's left to do?" means them; a
project named in the message wins, and Claude can still read every repo. A ticket's page shows
the **Chats** that mention it or filed it from a draft (for the owner, read by the browser from
the bridge) with the Chat page's tabs: the latest one to start with, to read and reply to there, and **Past chats**
at the end of the row for the others. **+** (or `/new`), or the empty chat a ticket with none
shows, starts one about the ticket right there, with the shown chat's projects (with none
ticked, the ticket's): the first message gets its reference in front, which is what ties the
chat to it. These tabs stay on the ticket's page: they aren't added to
the Chat page's.

### Library: the plans, handoffs and instructions

For the signed-in owner, **Library** (`/library`, in the sidebar) reads Markdown from GitHub,
read-only, in two tabs:

- **Context** (the default): the handoffs and plans, every Markdown file of the private
  `stevehetzl/workspace` repo but its instructions.
- **Instructions**: what the agents are told, a folder per repo: the workspace's, each active
  project's and agent-pipeline's `AGENTS.md` and skills (`.agents/skills/`), a `CLAUDE.md` that
  says more than "import `AGENTS.md`", and what Chat is told (`bridge/planner-prompt.md`), shown
  as **Chat**.

On the left, the files as a folder tree: folders collapse and say how many documents they hold,
each document says how long ago it changed, and a box filters by name (on a phone the tree opens
from a button). On the right, the chosen document, rendered, with its path, when it last changed
and a link to it on GitHub. Code blocks that name a language are syntax-coloured, and so is the
Markdown in the **Raw** view. The tab and the document are in the URL, so either can be
bookmarked; relative links between a repo's documents open there too. **Chat about this** opens
the Chat panel on a new chat with `<repo>/<path>` in the box, not sent, as on a ticket's page (with Full chat, on the Chat page).
When GitHub refuses a
read, the page says what it answered (a wrong or expired token, a rate limit, a token that can't
see the repo), and one repo failing doesn't hide the others. Anyone else gets a card: nothing is
read from GitHub and no name shows.

A document reads much as it does on GitHub:

- **Images** in the same repo (PNG, JPEG, GIF, WebP, SVG) show fitted to the width; a click opens
  one full size. They come through the console (`/library/image`), for the owner only, never
  cached, and an SVG can run nothing. An image on another site is only a link, so opening a
  document contacts no one else; a missing one shows its alt text.
- `- [ ]` and `- [x]` are read-only checkboxes, a leading `---` block (front matter) is a table,
  reference links work, and each heading has GitHub's id, so `#section` links work.
- **Preview / Raw**, at the top right: Raw is the file's text with a Copy button (`&view=raw`).

No raw HTML is rendered: a tag shows as text.

## How it works

```
GitHub (boards, PRs, Actions logs) ──► collector (hourly) ──► InvokeDB tables ──► Next.js app (Vercel)
        │                                                          ▲
        └──────► board refresh (every minute, from the Mac mini) ──┘

Chat panel (browser)  ──► bridge on the Mac mini (Tailscale only) ──► claude -p, read-only tools
```

- **The collector** (`npm run collect`, hourly in Actions) turns every agent job into a trace
  (`runs` and `spans`: workflow, model, turns, tokens, cost, duration, errors) and every
  agent PR into a `work_items` row with its time-to-signal timestamps.
- **The judges** (`npm run judge`, Claude Haiku 5.5 on the Claude API) score each finished
  agent PR on three rubrics: did it stay in its issue's **scope**, does it meet each **"Done
  when"** item, and how good is the **code** by the repo's own `AGENTS.md`.
- **The boards copy** keeps Work fast: the boards, the agent runs going now and the open PRs
  (`board_items`, `live_pipeline`) are copied into InvokeDB, so a Work load makes no GitHub
  call. A visit refreshes a copy over 15 s old in the background, and a small pinger on the
  Mac mini triggers a refresh every minute, so it's current when nobody is looking.
- **The bridge** (`bridge/`) runs Claude Code on the Mac mini for the Chat panel, reachable
  only over the owner's Tailscale and with read-only tools.
- **Full chat** (`full/`) is a page on the Mac mini, locked with a passkey, for a chat that can do what
  Claude Code does in a terminal. The Chat page, the Chat panel and a ticket's Chats show it in one frame that the console can't read or type in.

## What's built

| | |
| --- | --- |
| **Work** | Every board, Needs you, pipeline stages, Running now, Done paged 10 at a time, and for the owner "+ agent" / "agent ×" on each open issue to queue it for the agents |
| **Runs** | Every project's agent runs in one list, those going now first, filtered by status, project and agent |
| **Ticket pages** | Each issue or PR on Work: its description, the PR's changes and diff, agent runs (with traces and total cost) and judge scores |
| **Agent tracing** | Every run as a trace with a step waterfall |
| **Observability** | Runs, cost, success and run time per project and per agent, over time |
| **Time to signal** | Issue → PR → CI → review → merge → deploy → E2E, median and p90 per gap |
| **Escaped defects** | Merged agent PRs that needed fixing within 7 days, with the evidence |
| **LLM as a judge** | Three versioned rubrics, pass rates, pass rates by week, failures with reasoning |
| **Model scorecards** | [Switchboard](https://github.com/stevehetzl/switchboard)'s models on its fixed set of support tickets, side by side: each part's score, time, tokens and cost |
| **Chat panel** | Plans work with Claude, CLI-style, with saved conversations; files the drafted issues across repos in one click, optionally handed to the agents |
| **Chat** | The Chat panel's chat full size, for the owner: the open conversations as tabs, each with its own link, past ones under a history button; `#` picks a ticket and `@` a file from the chosen projects, mentioned tickets link to their pages, and a ticket page starts a chat about it and shows the chats that mention or filed it |
| **Library** | For the owner: the private workspace repo's plans and handoffs, and every repo's instructions for agents, as folder trees and rendered documents |
| **Admin** | Whether the pinger, bridge, boards copy, collect and judges are alive, and a guided teardown of a project |
| **Settings** | The look, for anyone: dark (the default), light or the device's theme; Comfortable (the default) or Compact size |
| **In the terminal** | `npm run status`: the Work view for a CLI session |
| **Deploy checks** | A Playwright test after every Vercel deploy; a failed deploy or test reported with its build log |

**Coming:** a replay harness
([#86](https://github.com/stevehetzl/agent-console/issues/86)) that re-runs a fixed set of past
issues under a candidate model, prompt or pipeline change and compares the judges' scores,
cost and time with the current setup, before the change ships.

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

### Day to day

```sh
node scripts/projects.mjs add my-app --repo me/my-app --workflows claude,review   # measure a repo
npm run collect [-- --project my-app]          # read new runs and PRs into InvokeDB
npm run judge [-- --limit 20]                  # judge finished agent PRs (needs ANTHROPIC_API_KEY)
npm run status [-- --board 2 | --all | --json] # Needs you, In Progress, the next Todo items
npm run scorecard -- <file.json> [--dry-run]   # store a Switchboard model score (Evals → switchboard → Scorecards)
```

### New project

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
others are protected (`lib/teardown.mjs`). The bridge deletes its own clone within about
5 minutes of the repo being gone: wait for that before using the name again. Your chats about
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

### Replaying cases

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

### After each deploy (#18)

`.github/workflows/e2e.yml` runs on every Vercel deploy's status. A successful deploy gets the
Playwright test in `e2e/` (production at https://console.stevehetzel.com, a PR's preview at
its own URL): the main pages load with data and no console errors. A failed deploy, or a
failed test, is reported with the Vercel build log: an issue labelled `bug` for production
(later failures comment on it), a comment on the PR for a preview, and a Telegram message.

```sh
npx playwright install chromium
npm run e2e                                      # against production
E2E_BASE_URL=http://localhost:3000 npm run e2e   # or any other deploy
```

Its repo secrets are each optional (without one, that part is skipped with a notice):
`VERCEL_AUTOMATION_BYPASS_SECRET` (Vercel → Settings → Deployment Protection → Protection
Bypass for Automation, to test previews), `VERCEL_TOKEN` (scope `steve-cfd0`, for the build
log), and `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` (the report).

### Configuration (Vercel)

| Env var | What |
| --- | --- |
| `INVOKEDB_API_KEY`, `INVOKEDB_BASE` | A **read-only** InvokeDB key, for everything the app reads |
| `INVOKEDB_BOARDS_KEY` | Read-write on the boards copy's tables only (`board_items`, `board_sync`, `live_pipeline`) |
| `INVOKEDB_PROJECTS_KEY` | Read-write on `projects` only, for Admin's teardown to remove a project's row |
| `GITHUB_READ_TOKEN` | A classic token with `repo` and `read:project`, to refresh the copy and to read the Library’s files (the private workspace repo, and each repo’s instructions) |
| `BOARDS_REFRESH_SECRET` | 32+ random characters, the pinger's bearer secret |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `AUTH_SECRET`, `OWNER_LOGIN` | Sign in with GitHub, owner only (below) |
| `NEXT_PUBLIC_BRIDGE_URL` | The bridge's Tailscale address, for the Chat panel and page |
| `FULL_CHAT_URL` | Full chat's Tailscale address (`FULL_ORIGIN` in `full/.env`), for the Chat page; without it the page is the panel's chat |

Keys and tokens stay on the server; nothing secret is `NEXT_PUBLIC_*`.

**Signing in:** the app is public and read-only. Only `OWNER_LOGIN` can sign in (GitHub OAuth;
an encrypted, httpOnly session cookie for 7 days), which turns on the Chat panel and page, the `agent`
toggle on Work and on an issue's ticket page (it labels issues with the owner's token), Request
changes on a ticket's page, New project, the Library and Admin (with its project teardown).
Set up a GitHub OAuth App with the callback `https://console.stevehetzel.com/auth/callback`
(and a second one with `http://localhost:3000/auth/callback` for local use), and put the four
sign-in vars in Vercel's Production environment.

## More

- [`AGENTS.md`](AGENTS.md): how everything works in detail (the rules for stages, escapes,
  judges, the boards copy, the bridge), for people and agents changing this repo.
- [`docs/PLAN.md`](docs/PLAN.md): the design. [`bridge/README.md`](bridge/README.md): the
  bridge and its security. [`full/README.md`](full/README.md): Full chat and its security.
- [Docs](https://console.stevehetzel.com/about): the glossary of every term the app uses.
