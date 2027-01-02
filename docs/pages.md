# What each page does

The console, page by page. The short version is in the [README](../README.md).

## Getting around

The sections (Chat, Evals, Work, Runs, Library, Docs, Settings and Admin; Chat and Library with a
lock for anyone but the owner) are in a **left sidebar** that stays put while the page scrolls; its
button at the foot collapses it to icons, and this browser remembers that. On a phone a menu
button at the top opens the same sections. Sign in, the account menu and the Chat button sit at
the top right of the page.

The console is dark by default; **Settings** (`/settings`, for anyone) makes it light or has it
follow the device. Its text and spacing are **Comfortable** (body text about 15px) by default,
or **Compact** (13px) if you choose it there. This browser remembers both. It also has
**Chat**: how many chats can run at once on the Mac mini, which only the signed-in owner can see and change.

The console's home (`/`, and the name at the top of the sidebar) opens **Chat**. A visitor gets
a short introduction there, a message box that is off, and links to Evals, Work and Runs.

## Work: every board in one view

![Work: Running now, Needs you, In Progress and Todo](screenshots/work.webp)

**Running now** lists the agent runs going this minute (here, the implement run on
#275), then the CI and deploy runs on each repo's default branch, so you can see a merged change
build and go live. Below it, every repo's project board in one table: **Needs you** first (PRs held for the
owner, each with its state, such as Ready to merge or Changes requested, and issues labelled
for a person; a held PR and the issue it closes are one row), then In Progress, Todo, Backlog and Done (the last two collapsed until opened, and Done paged 10 at a time). Each row shows its **pipeline stage**
(Queued, Implementing, In review, Waiting on owner…), its labels and its PR. It's read from a
copy of the boards kept in InvokeDB and refreshed every minute, so it loads fast.

A **projects** dropdown above the table filters it to the projects you tick,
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
list on the left (a row above, where the page is narrow) switches between **Ticket**, **Changes**, **Runs**,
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
Repair); an empty box only retries. **Chat about this** opens a chat that names the ticket, not sent (its
Claude reads the ticket itself). Where a retry would do nothing, it isn't offered, and the panel says why.

An issue marked as the owner's (`you`) shows its "Needs a local session" line as the reason, and
**Give it to an agent** hands it over: the line comes out of the issue's text, an optional note is
posted as a comment, `agent` goes on and `you` comes off, so the queue takes it in its turn or
waits for its open `Blocked by` issues. "+ agent" on such an issue opens this panel. The other way,
**I'll do it myself** swaps `agent` for `you` on any issue no agent is working on and that has no
open PR.

## Runs: what the agents are doing and just did

**Runs** (`/runs`, public and read-only) is every project's agent runs in one list, newest first:
those going now at the top with how long they've run, then the finished ones, each with its issue
or PR, project, agent, outcome and how long ago. Choosing one shows it beside the list: its ticket
(linking to its page on Work), model, duration, turns and cost, with links to its full trace and
to GitHub. Filter by status (Running, Succeeded, Failed), project and agent with three dropdowns,
each taking several (nothing ticked means all); "Only tickets that need you", in the status one,
narrows the rest. The filters and the chosen run are in the URL, so a view can be bookmarked. On a
phone the list shows first and a run opens in its place. Finished runs are stored by the hourly collect, so one that
just ended may be missing for up to an hour.

## Evals: how the agents are doing

**Evals** opens on every project at once, over all time by default (or 7, 30 or 90 days):
tiles for runs, cost, success rate, agent PRs merged, median time to signal and escape rate;
runs and cost per day or week stacked by project; the runs that succeeded and failed, and time
to signal, over time; then a table with a row per project. Every chart says the dates it covers. Pick a
project for its own pages:

![A project's overview: agent runs, cost, success rate, median run, runs and cost per day, and a table by agent](screenshots/evals.webp)

One project's overview (InvokeDB here, over 30 days): **417 agent runs**, their cost, a 98%
success rate and the median run time, then runs per day by agent, cost per day and a table by
agent. Cost is what the same tokens would cost on the Claude API, not a bill: the agents run
on a Claude subscription. The other tabs are **Runs** (every run, each opening as a trace
waterfall of its steps), **Time to signal** (from issue to merged and deployed, gap by gap,
plus escaped defects), **Judges** (the LLM judges' scores: pass rates, by week, and
the failures with their reasoning) and **Replays** (the project's replayed cases, label
against label).

A project's **Scorecards** tab shows [Switchboard](https://github.com/stevehetzl/switchboard)'s models on its fixed set of support tickets, side by
side: each part's score, time, tokens and cost.

## Chat: Claude Code on the Mac mini

For the signed-in owner, the **Chat** button at the top right of every page opens a chat with Claude Code running
on the owner's Mac mini, as able as in a terminal: it reads and changes the repos, files issues and opens PRs, and asks
before what needs the owner's word. It's a page of the Mac mini's own, locked with a passkey and reachable only over
the owner's Tailscale, shown here in a frame that the console can't read or type in ([`full/README.md`](../full/README.md)).

The panel floats, and a button in its title bar docks it to the side: a full-height drawer on
the right whose left edge you drag (or move with ← / →) to change its width. On a window wider
than 900px the page makes room for it; narrower, it covers the page. **Float** puts the panel
back where it was, and the mode and width are remembered in this browser.
When the tabs don’t all fit, the mouse wheel or the arrows at the ends of the row reach the rest.

For the owner, **Chat** (`/chat`, in the sidebar) is the same frame full size, and so is a ticket's **Chats**, which opens
on the newest chat about that ticket. All have the same tabs, the same chat and the same unsent text. Beside the Chat button is how many
chats are running: a click lists them under it, and picking one opens the panel on it. Images Claude shows, such as
designs to pick from, are cards in the chat; a click opens one large in a pane beside it. When a file on the Mac needs a value only the
owner has, a card opens it in the same pane, with a `.env` file's values hidden, and saving tells Claude which names changed. On a wide
window the open pane takes the room beside the page's column.

A ticket's page and a Library document have **Chat about this**, which opens the panel over the page on a new chat that
names it, not sent. Cmd/Ctrl-click or a middle click opens it on the Chat page instead.

## Library: the plans, handoffs and instructions

For the signed-in owner, **Library** (`/library`, in the sidebar) reads Markdown from GitHub,
read-only, in two tabs:

- **Context** (the default): the handoffs and plans, every Markdown file of the private
  `stevehetzl/workspace` repo but its instructions.
- **Instructions**: what the agents are told, a folder per repo: the workspace's, each active
  project's and agent-pipeline's `AGENTS.md` and skills (`.agents/skills/`), a `CLAUDE.md` that
  says more than "import `AGENTS.md`".

On the left, the files as a folder tree: folders collapse and say how many documents they hold,
each document says how long ago it changed, a box filters by name, and a button beside it
expands every folder, or collapses them all once they're open (on a phone the tree opens
from a button). On the right, the chosen document, rendered, with its path, when it last changed
and a link to it on GitHub. Code blocks that name a language are syntax-coloured, and so is the
Markdown in the **Raw** view. The tab and the document are in the URL, so either can be
bookmarked; relative links between a repo's documents open there too. **Chat about this** opens
the Chat panel on a new chat with `<repo>/<path>` in the box, not sent, as on a ticket's page.
When GitHub refuses a
read, the page says what it answered (a wrong or expired token, a rate limit, a token that can't
see the repo), and one repo failing doesn't hide the others. Anyone else gets a card that says what
the Library is: nothing is read from GitHub and no name shows.

A document reads much as it does on GitHub:

- **Images** in the same repo (PNG, JPEG, GIF, WebP, SVG) show fitted to the width; a click opens
  one full size. They come through the console (`/library/image`), for the owner only, never
  cached, and an SVG can run nothing. An image on another site is only a link, so opening a
  document contacts no one else; a missing one shows its alt text.
- `- [ ]` and `- [x]` are read-only checkboxes, a leading `---` block (front matter) is a table,
  reference links work, and each heading has GitHub's id, so `#section` links work.
- **Preview / Raw**, at the top right: Raw is the file's text with a Copy button (`&view=raw`).

No raw HTML is rendered: a tag shows as text.

## Admin

**Admin** (`/admin`) shows everyone whether the pinger, the boards copy, the hourly collect and the judges are alive, and lists the projects.
For the signed-in owner it also shows an error's own text and takes a project down step by step ([New project](setup.md#new-project)).

## Where the data comes from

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
- **Full chat** (`full/`) is a page on the Mac mini, locked with a passkey, for a chat that can do what
  Claude Code does in a terminal. The Chat page, the Chat panel and a ticket's Chats (only the chats about it) show it in a frame that the console can't read or type in.

