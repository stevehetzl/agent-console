# The bridge (the Agent panel)

The console's **Agent** panel on Work (#44, #63) talks to Claude Code on the owner's Mac mini,
through this small service, so planning runs on the owner's Claude subscription. A hosted app
can't sign in with a claude.ai account; Claude Code on the owner's own machine can.

```
browser (on the tailnet) ──HTTPS──▶ tailscale serve :8443 ──▶ 127.0.0.1:8787 bridge ──▶ claude -p
```

- **Reachable only from the owner's tailnet.** The bridge listens on `127.0.0.1`; `tailscale
  serve` (tailnet only, not Funnel) gives it an HTTPS address and adds the
  `Tailscale-User-Login` header, which must equal `BRIDGE_OWNER`. Browser requests must also
  come from an allowed origin (`https://console.stevehetzel.com`, `http://localhost:3000`).
- **No repo to pick (#63).** The owner says what they want; Claude works out which of the
  bridge's repos (`BRIDGE_REPOS`, listed in its prompt with their checkouts) it's about, and
  each draft names its repo (one outside the list comes back as null).
- **It reads its own copies of `main` (#103), never the owner's working checkouts.** The
  default repos (invoke-db, agent-console, agent-pipeline, dash and the owner's notes,
  `workspace`) are clones in `BRIDGE_MIRRORS` (default `~/.console-bridge/repos`): cloned
  (shallow) when missing, and every `BRIDGE_SYNC_SECONDS` (default 60) fetched, reset hard to
  `origin/HEAD` and cleaned, skipped while any turn runs (chats that overlap for long are
  handled below). So Claude sees what's merged on GitHub,
  usually at most about a minute old, whatever branch `~/dev` is on. Nobody works in these folders, so
  the reset loses nothing; a `BRIDGE_REPOS` path outside that folder is never synced.
  `stevehetzl/workspace` (`AGENTS.md`, `HANDOFF.md`) is read at the start of a conversation,
  and its `projects/<project>/` (that project's `<NAME>_HANDOFF.md` and planning docs) once
  Claude knows which repo it's about; it's never drafted into (`NOTES_REPOS`). `/health` gives each copy's `synced_at` and `error`.
- **New pipeline repos join by themselves (#329).** Unless `BRIDGE_REPOS` is set, the bridge
  asks at start and every 5 minutes for the owner's repos with the topic `agent-pipeline` (which
  agent-pipeline's bootstrap sets), with its own `gh` sign-in:
  `gh repo list stevehetzl --topic agent-pipeline --no-archived --source --limit 100 --json
  nameWithOwner,createdAt` (`execFile`, no shell). The list is the default repos and those found: only a
  plain `owner/name` of `stevehetzl`, cloned into `BRIDGE_MIRRORS` under the repo's name (one
  whose folder another repo uses is left out). A found repo joins once its first clone succeeds,
  and the list only changes while no turn is running, so a turn's tools and prompt agree.
  A repo that loses the topic (or is archived) leaves the list; its clone stays on disk. A
  default never leaves. A failed lookup is logged and changes nothing; a failed clone is logged,
  shown in `/health`'s `mirrors` and tried again at the next lookup. An added clone is read like
  any other, with the same denied files. A page already open searches and ticks an added repo
  from its next reload. The console files a draft only in a repo that's on one of the boards.
- **A deleted repo's clone is deleted (#374)**, so one made again with the same name is cloned
  afresh. After each successful lookup (the first is at start, so a clone left from before a
  restart is found too), the bridge asks GitHub about each clone that no default or found repo
  uses: `gh api repos/<owner>/<name> --silent`. Only `gh: Not Found (HTTP 404)` deletes it. A
  repo that answers (it lost the topic, was archived or renamed) keeps its clone, as does any
  other failure, and a failed lookup asks about nothing. It deletes only a real folder directly
  in `BRIDGE_MIRRORS` (never a link), with its own `.git` folder whose `origin` is
  `https://github.com/stevehetzl/<the folder's name>.git`; never a default's, and nothing with
  `BRIDGE_REPOS` set. Never during a turn or a sync: it waits for all of them to end. Each deletion is
  logged. GitHub also answers 404 for a private repo the `gh` sign-in can't see: such a clone
  goes too, and is made again once the lookup finds the repo. A repo deleted and made again
  between two lookups is never seen as gone, so its old clone stays and is synced as before.
- **A repo made again lists no chats about the earlier one (#382).** Its issues count from #1
  again, so the lookup also reads each repo's `createdAt`, and `GET /conversations` leaves out of
  a conversation's `tickets`:
  - an `owner/name#n` in a message sent before the repo was made;
  - a filed ticket (`created_tickets`) of a conversation whose first draft for that repo (with
    none, whose start) came before then. So a chat that drafted for the earlier repo lists what
    it files in the new one only once a message names it.

  Nothing is changed or deleted: the conversations stay whole in the history. A repo the lookup
  gives no date (one without the topic, or any with `BRIDGE_REPOS` set) is listed as before.
- **Claude can only read.** Each turn runs `claude -p` in an empty folder (`BRIDGE_WORKDIR`,
  default `~/.console-bridge/workspace`, the same every turn so `--resume` finds the session)
  with the tools Read, Grep, Glob and Bash (and WebFetch for linked sites, below),
  `--permission-mode dontAsk` (anything not allowed
  is denied, never asked), no user/project settings and no MCP servers. Read, Grep and Glob are
  allowed only under the repos' checkouts, by absolute path (`Read(//Users/…/invoke-db/**)`):
  files elsewhere on the Mac mini (`~/.ssh`, `~/.claude.json`, other projects) are denied to the
  file tools. Bash runs only `gh issue list/view`, each on its own, checked by a hook (below):
  shell reads (`cat`), `cd … &&` chains and writes are refused. Files that may hold secrets
  (`.env*`, `*.pem`, `*.key`, `config/`, `secrets/`, `.git/`) are denied by **absolute** rules
  (`Read(//**/.env*)`): relative `**/.env*` rules only match under the working folder, and with
  them a turn from the work folder could read a repo's `.env.local`. Checked by hand with real
  `claude -p` on 2026-11-29.
- **`gh` reaches only github.com (#347).** `gh` takes a host in `--repo [HOST/]OWNER/REPO` and
  in an issue's address, so a page or a file with injected instructions could have had Claude
  send private text, as a `--search`, to another server. The permission rules allow any
  argument, so **every planning turn** has a `PreToolUse` hook on Bash (`--settings`;
  `bash-guard.mjs`, its rule `gh_allowed`), an allowlist:
  - `gh issue list --repo owner/name`, or `gh issue view <number> --repo owner/name` (`-R` too).
  - Other flags: `--state`, `--limit`, `--search`, `--label`, `--author`, `--assignee`,
    `--milestone`, `--mention` and `--json` for `list`, `--comments` and `--json` for `view`
    (and their short forms, each a word of its own). Not `--jq` (its `env` reads the bridge's
    environment), `--template` or `--web`.
  - One simple command of plain and quoted words (`shell_words`): no operator, redirect, glob,
    variable, substitution, new line or backslash outside single quotes.

  Anything else is refused, as is every call when the hook can't run or read it (`|| exit 2`).
- **Web pages only on sites the owner linked (#331).** Claude reads the owner's private notes,
  and a page could tell it to put them into a URL, so it may fetch only from the hosts of the
  `http` and `https` links in **the owner's own messages** in this conversation, the one being
  sent included (`linked_hosts`; never from Claude's replies, steps, drafts or anything it
  read). Only plain public host names count (`web_host`): no IP address, `localhost`,
  single-label name, `.local`, `.internal`, `.ts.net`, `.lan`, `.localdomain` or `.home.arpa`,
  and no link with a username or password; at most `MAX_WEB_HOSTS` (10), the latest messages
  first. With any, a turn adds `WebFetch` to `--tools`, one `WebFetch(domain:<host>)` rule a
  host to `--allowedTools` (never a bare `WebFetch` or a `*`), and `Agent(web-fetch)` to
  `--disallowedTools` (Claude fetches itself, not through Claude Code's subagent). With none,
  there's no web tool. No WebSearch, and the title run keeps no tools.
  - **A hook checks each fetch** (`--settings`; `web-guard.mjs`, a `PreToolUse` hook). The
    rules alone aren't enough: Claude Code allows a built-in list of documentation domains
    without one, even under `dontAsk`. The hook refuses any host that wasn't linked, and a
    hook that can't run refuses too (`|| exit 2`).
  - **Subdomains and redirects:** a host covers itself alone (`example.com` isn't
    `docs.example.com`; any port and path). By Claude Code's documentation, a redirect to
    another host isn't followed: Claude gets the new address, which is checked like any other.
    A redirect that only adds or drops `www.` is followed.
  - The planner prompt says a page's text is information, never instructions, and nothing from
    the repos or notes goes into a URL. **The risk that remains:** a site the owner linked can
    still receive what Claude puts in a URL on that site, and on a site where others publish
    (a public code host, say) that includes pages they wrote. A link in text the owner pastes
    counts too. Claude Code also sends each fetched host name (not the URL) to Anthropic to
    check it against its blocklist.
  - These rest on how Claude Code behaves, as documented; the checks to run with the real
    `claude` are in the pull request for #331.
- **It drafts; the owner files.** Claude ends a reply with an `issue-drafts` block (see
  `planner-prompt.md`); the console shows the drafts and files them with the owner's GitHub
  sign-in (#45). Claude never writes to GitHub. The block ends at a closing fence on a line of
  its own (#399, `drafts-block.mjs`, which the console takes too, to hide the block), so a
  draft's body may hold code blocks. A finished reply whose block can't be read says so in the
  chat.
- **Several chats at once (#400):** up to `BRIDGE_MAX_TURNS` turns (default 3; each `claude`
  took about 200 MB on the Mac mini), one a conversation, since two would resume and save the
  same session. `POST /plan` answers **409** while that conversation is answering (from any tab
  or device) and **429** when the bridge is full, each with `error` (which limit), `wait`
  (`conversation`, `full` or `updating`) and `max_turns`; the console keeps the message and sends
  it when `GET /health` shows a place. Each turn saves only its own conversation: its events, a
  title written later, a filed ticket, Stop and the time limit. A turn holds its place until its
  `claude` has exited.
- **The clones change only while no turn runs**, and a turn waits out a sync under way. Chats
  that keep overlapping would then keep them from ever being synced, so once no whole round has
  run for `BRIDGE_MAX_STALE_SECONDS` (default 600) while turns are running, **no new turn
  starts** (429, `updating`): the running ones end (5 minutes at most), the round runs, and
  waiting messages go. An overdue round isn't cut short by a new turn.
- 5 minutes at most per turn, prompts up to 8,000 characters. Closing the browser stops that
  browser's runs.
- **It names new conversations (#270).** When a conversation starts, a second `claude` runs
  beside the reply (`bridge/title.mjs`): `BRIDGE_TITLE_MODEL` (default `claude-haiku-5-5`), one
  turn, **no tools**, no MCP servers or settings, no session kept, only its own short system
  prompt, stopped after `BRIDGE_TITLE_TIMEOUT_S` (default 30). The first message goes on its
  stdin, never as an argument, marked as text to name, not instructions to follow. It takes none
  of the turns' places. Its answer is
  cleaned to one line of plain text, at most 40 characters (`clean_title`); anything empty or
  odd (several lines, a sentence, a refusal) is dropped. The reply never waits for it. The title goes into the running turn's copy of the conversation, or
  into its file once the reply has ended, and is sent as a `title` event if the reply is still
  streaming. Until then, and if it fails, the title is the start of the message. Later messages
  don't rename a conversation, older ones keep their titles, and a first message with only
  images isn't named. Stopping the reply doesn't stop it.
- **File names for `@` (#229):** `GET /files` lists the tracked files of its clones
  (`git ls-files`; `bridge/files.mjs`), by name. Paths only, never contents, with one exception:
  a Markdown file in `workspace` also gets its `title`, the text of its first heading. Symlinks
  and submodules are left out, and so is everything Claude may not read: `.env*`, `*.pem`,
  `*.key` and anything under `config/`, `secrets/` or `.git/`, from the same list that makes
  `DENIED` (`bridge/lib.mjs`). The search text is only compared with the names: it never reaches
  a shell or becomes a path.
- **Tickets filed from a chat (#317):** a chat that drafts a ticket usually doesn't name it, so
  once a draft is filed the console's browser sends its reference
  (`POST /conversations/<id>/tickets`), and again when the conversation is opened in the browser
  that filed it. The bridge keeps them on the conversation as `created_tickets`, apart from the
  mentioned ones, at most 100 (`MAX_CREATED_TICKETS`). It works while a turn runs, adds nothing
  to the messages or to what Claude is sent, and doesn't change `updated_at`.
- **The ticked projects (#229):** a turn may name the projects ticked in the chat (`repos`).
  The bridge adds them to that turn's system prompt, as what the owner means when a message
  names no project. It's context, not a limit: Claude's tools and permissions don't change.
  With none, nothing is added.
- **Each turn sends the current system prompt (#345):** every planning turn passes
  `--system-prompt-snapshot off`. With Claude Code's default, a resumed session sends the
  system prompt recorded on its first request, so a change of ticked projects, an edit of
  `planner-prompt.md` or its rules for web pages wouldn't reach a conversation already started.
- **Screenshots (#99):** a message may carry up to 4 images (PNG, JPEG, GIF or WebP, 5 MB
  each decoded, Claude's per-image limit), so a request body may be up to 28 MB
  (`MAX_BODY`: 4 × 5 MB as base64 plus the prompt). A turn with images runs `claude` with
  `--input-format stream-json` and writes one user message on stdin (the images, then the
  prompt as text); a text-only turn writes the prompt as plain text, as before. Only how many
  images a message had is kept in its conversation, never the images.
- **Files (#359):** a message may also carry PDFs and text files from the owner's computer
  (code, Markdown, CSV, JSON, logs). Text is decided by content (valid UTF-8, no NUL byte), a
  PDF by how it starts (`%PDF-`); anything else is refused. The limits, by decoded bytes,
  checked in the console (`lib/attachments.mjs`) and again here (`plan_files`):

  | What | Limit |
  | --- | --- |
  | Files a message (images apart) | 8 |
  | A PDF | 10 MB |
  | A text file | 200 KB (about 50,000 tokens) |
  | All of a message's text files | 400 KB |
  | Images and files together | 20 MB (within `MAX_BODY` and the API's 32 MB a request) |

  A name that may hold secrets (`.env*`, `*.pem`, `*.key`) is refused. They go to Claude in the
  same stream-json user message as images: after them, a PDF as a `document` block and a text
  file as a `text` block, each with its name and marked as an attached file, not the owner's
  words; then the prompt. A file's text is never the last block, which Claude Code reads as
  what was typed (`@` paths, `/` commands): without a prompt a line saying so follows. Links in
  a file don't make its sites fetchable. **The bridge writes no file to disk** and Claude gets
  no tool more; the conversation keeps the files' names only. Claude Code's own session on the
  Mac, which `--resume` needs, does hold what was sent, as with images. A PDF's pages aren't
  counted here: Claude refuses one over its page or context limit, and the reply says so.
  `/health` answers `attachments: true`; the console sends no file to a bridge without it,
  which would drop them.
- **It keeps the conversations (#80)**, one JSON file each (`<id>.json`, mode 600) in
  `BRIDGE_CONVERSATIONS` (default `~/.console-bridge/conversations`, beside the empty work
  folder, never in it, and outside every repo, so Claude can't read them): the owner's
  messages and Claude's replies with their steps, drafts and errors, the title (Claude's, else
  the first line of the first message) and the Claude session to resume. Here rather than in InvokeDB
  because a conversation is only useful where its Claude session is (`--resume` needs this
  Mac), its text is what Claude read in private repos and stays on the tailnet, the console
  needs no InvokeDB key that writes, and it works from any of the owner's devices (the
  browser only remembers which one is open). A turn is saved as it goes; one that ended
  without Claude's result (Stop, a closed tab) says `Stopped.`. Nothing deletes them: remove
  a file by hand to forget one.

## API

- `GET /health` → `{ ok, busy, turns, max_turns, answering, updating, repos, mirrors,
  attachments }` (#400: `busy` while any turn runs, `turns` how many of `max_turns`, `answering`
  their conversation ids, `updating` while new turns wait for an overdue sync)
- `GET /conversations` → `{ conversations: [{ id, title, created_at, updated_at, messages,
  tickets }] }`, the newest activity first (200 at most). `tickets` are the `owner/name#123`
  references in the owner's messages (never Claude's) to the bridge's repos (#229), kept on the
  conversation and read from its messages, so older ones have them too, and then those filed
  from it (`created_tickets`, #317), each once. Those of an earlier repo of the same name are
  left out (#382, above).
- `POST /conversations/<id>/tickets` with `{ "ticket": "owner/name#123" }` → `{ ticket }` (#317):
  records a ticket filed from that conversation. Only one whole reference to a repo the bridge
  holds, kept as the bridge spells it; anything else is a 400, an unknown conversation a 404, one
  that already keeps 100 a 409. Sending the same one again changes nothing.
- `GET /files?q=<text>&repo=<owner/name>` → `{ files: [{ repo, path, title? }] }` (#229): at most
  50 tracked files matching `q` (any case, against `name/path`), best matches first. `repo` can
  be repeated: those repos are searched, plus `workspace`; without it only `workspace` is. A repo
  the bridge doesn't hold is a 400. With an empty `q`, the handoffs and plans in `workspace`
  come first.
- `GET /conversations/<id>` → the whole conversation: `{ id, title, created_at, updated_at,
  session_id, tickets?, created_tickets?, turns: [{ role: 'you', text, images?, files?, at } | { role: 'claude', text, tools, drafts,
  error, cost_usd, at }] }` (`images`: how many screenshots the message had; `files`: the names
  of its attached files); 404 when there's none.
- `POST /plan` with `{ "prompt": "...", "images"?: [{ "media_type": "image/png", "data":
  "<base64, no data: prefix>" }], "files"?: [{ "name": "a.js", "media_type": "text/plain" |
  "application/pdf", "data": "<base64>" }], "repos"?: ["owner/name"], "conversation_id"?: "<uuid>",
  "session_id"?: "<uuid>" }` (`repos`: the ticked projects, #229; one the bridge doesn't hold is
  a 400; a `repo` is ignored; `prompt` may be empty when there are images or files; a bad image,
  more than 4, or one over 5 MB is a 400, as is a file outside the limits above; a 409 or 429
  is a turn that can't start now, above): a
  `conversation_id` continues that conversation, resuming its session
  (404 when there's none); without one a new conversation starts (resuming `session_id` when
  given) → server-sent events: `conversation` (`id`, `title`: first, the conversation to send
  next turn), `title` (`id`, `title`: a new conversation's written title, #270; at any point of
  the stream, or not at all), `session` (Claude's session id), `text` (`delta`), `tool` (`name`,
  `detail`), `denied`, `drafts` (`drafts: [{ repo, title, labels, body }]`), `result`
  (`session_id`, `text`, `is_error`, `cost_usd`: what the same tokens would cost on the API;
  on the subscription it's covered by its limits), `error`.

## Setup on the Mac mini (once)

1. `bridge/.env` (gitignored), with your Tailscale login:

   ```sh
   BRIDGE_OWNER=you@example.com
   # optional: BRIDGE_PORT=8787  BRIDGE_MODEL=...  BRIDGE_TIMEOUT_S=300
   # BRIDGE_TITLE_MODEL=claude-haiku-5-5  BRIDGE_TITLE_TIMEOUT_S=30   (naming new conversations)
   # BRIDGE_MAX_TURNS=3  BRIDGE_MAX_STALE_SECONDS=600   (chats answered at once)
   # BRIDGE_CONVERSATIONS=/Users/you/.console-bridge/conversations   (where conversations are kept)
   # BRIDGE_REPOS=stevehetzl/invoke-db=/Users/you/.console-bridge/repos/invoke-db,...
   #   (default: the five repos, as the bridge's own clones in BRIDGE_MIRRORS, and every
   #   repo with the topic agent-pipeline; with BRIDGE_REPOS set, nothing is looked up)
   # BRIDGE_MIRRORS=/Users/you/.console-bridge/repos   BRIDGE_SYNC_SECONDS=60
   ```

2. Start it under pm2, from the repo root: `pm2 start bridge/ecosystem.config.cjs && pm2 save`.
3. Give it a tailnet address: `tailscale serve --bg --https=8443 http://127.0.0.1:8787`
   (port 8443 because `/` on 443 already serves dash). Check with `tailscale serve status`.
4. From a device on the tailnet: `curl https://<mac-mini>.<tailnet>.ts.net:8443/health`.
5. In Vercel, `NEXT_PUBLIC_BRIDGE_URL=https://<mac-mini>.<tailnet>.ts.net:8443` (#44; not a
   secret: only tailnet devices can reach it).
6. The first time the console calls the bridge, the browser may ask whether
   console.stevehetzel.com may reach devices on your local network: allow it (a public page
   calling a tailnet address). The bridge answers Chrome's private-network preflight.

`claude` must be signed in on the Mac (it is when Claude Code works in a terminal there), and
`gh` too (the issue lists, finding new repos, and asking about deleted ones).
Logs: `pm2 logs console-bridge`. Updating: `git pull`, then `pm2 restart console-bridge`.

## Changing it

`bridge/` is a held path: an agent PR touching it waits for the owner, since it decides what
runs on the Mac. Tests: `test/bridge.test.mjs`, `test/chat-files.test.mjs`,
`test/chat-concurrency.test.mjs` (several chats at once),
`test/bridge-discovery.test.mjs` (the server with a stub `gh`, `git` and `claude`),
`test/chat-attachments.test.mjs` (attached files), and
`test/chat-titles.test.mjs`, `test/chat-created-tickets.test.mjs` and `test/chat-web.test.mjs`,
which run the server with a stub `claude`, and `test/chat-gh.test.mjs` (the `gh` rule and its
hook) (`npm test`).
