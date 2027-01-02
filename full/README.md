# Full chat

A chat that can do what Claude Code does in a terminal on the owner's Mac mini. That needs more protection
than the console, so it has a service and a page of its own.
The console's Chat page and its Chat panel show it in one frame, which moves between them. A ticket's Chats shows it in another, with only that ticket's chats.

```
console page ── frame ──▶ tailscale serve :8444 ──▶ 127.0.0.1:8790 gate ── runner.sock ──▶ runner ──▶ Claude Code
```

- **The gate** (`gate.mjs`) serves the page, holds the lock and passes messages on. It has no dependencies.
- **The runner** (`runner/`) keeps the Claude sessions, through the Agent SDK. A session stays running between
  messages, so background work can report back; at most so many at once (**Settings**, **Chat**; four until set), and an idle one gives way.

## What Claude can do

**All that the owner can on this Mac.** It runs as the owner, in `~/dev/workspace` or the repo next to it that was picked for the chat (whose own settings and MCP
servers then count too), in auto mode, with their
settings, skills, connectors and Chrome, as in the terminal (the owner's call, 2026-12-30). What auto mode
asks about shows as a card to allow or not. So the protection is at the door: past it, or with a page that
tricks Claude, everything the owner can reach is within reach, the gate's own files and log too.

## The same tabs on every device

The open tabs are kept on the mini (`tabs.mjs`, in `~/.console-full/tabs.json`), so every unlocked device shows the same ones, and so does a new browser window (owner, 2027-01-02): each tab's chat, the projects
ticked, and what's written or attached and not sent yet. What's opened, closed or typed on one shows on the others in about a second. Which tab is in front is each window's own. A ticket's **Chats** keeps its tabs in
the browser.

- **What was done here and isn't on the mini yet stays** (`page/tabs.js`): news from another device never changes a tab that's being typed in, and a tab closed on one device stays if something was written in it on another
  meanwhile. Two devices that wrote in one tab before hearing of each other, at the same moment or after one was offline: the box gets what both did. A chat has one tab: opened on two at once, what each wrote is put together.
- **A reload** with the mini out of reach loses nothing: what it hasn't confirmed is in the browser's `sessionStorage` until it has, or until a lock.
- **A lock** clears the tabs from every page, and the mini keeps them for the next unlock. So unsent text is on the mini's disk, as the chats are, in a file for the owner's account alone. The log has nothing of it.

## Files

Paste, drop or pick them: any kind, up to 50 MB each and 20 a message. The gate keeps each in
`~/.console-full/files/<id>/` under a plain name, and Claude is told the path and opens it itself, as when one is
dropped on a terminal. They're removed after 30 days, as Claude Code removes its chats.

## Images Claude shows

An image attached in the message box opens in the same pane, with the others attached to that message.

Claude has one tool of our own, `show_images` (`runner/show.mjs`): up to 12 images from this Mac, each with a caption, as a card in the chat. A click opens one in a pane beside the chat, or
over it on a narrow screen: larger, smaller, and on to every other image shown in that chat. It runs without asking, as all it does is copy an image into the folder above, where it's kept
as long. What's shown is that copy, so a later change to the file doesn't change it. Only a PNG, JPEG, GIF or WebP up to 20 MB, by its bytes and not its name. The page is given the copy's id, never a path, and takes a card
only from this tool, as another's output could look the same.

## A file the owner edits

Where a file needs something only the owner has, such as a key in `.env.local`, Claude's other tool of our own, `ask_for_edit` (`runner/edit.mjs`), makes a card: the file, the names or the line, and
where to get the value. **Open** shows the file in the same pane. A `.env` file shows as its names, and a value only when asked for (**Show**), or typed over without that; other text files
(up to 200 KB) as they are. **Save** writes it, and Claude is told in a message of the owner's which names changed, never a value.

- **Which files** (`edits.mjs`): those on a card, in a project next to `FULL_CWD` or in the secrets folder in Dropbox, links followed, looked at again at each step. Never a production file (`prod` as a word
  in its path), a worktree's or other repo's within a project, one of git's own, or a `.env` file git doesn't ignore.
- **The original:** where the secrets folder has the same file in the project's folder (`invokedb` is `invoke-db`), the change is written there first and then to the project's copy, so a `secrets:pull` can't undo it. Of a `.env` file only
  the names that change are written, to each of the two, so what else differs stays; another file that differs isn't opened. No copy is made where the project has none. Saving restarts nothing.
- **Whole or not at all:** in one step, with the file's mode, and read back before that. Comments, order, quotes and line ends stay (`env-file.mjs`). If the file changed since it was opened nothing is
  written, and the page says so.
- **The values** go between the gate and the page alone: not through the runner, nor into the log, the transcript, Telegram or the browser's storage. What's typed and not saved stays in the page's memory
  when the pane closes or another tab is picked; a lock or a reload drops it. Claude could still read the file itself, as in the terminal.

## Tickets and project files

**Projects**, ticked in the row under the tabs, are what `#` and `@` search, and Claude is told of them with the next message, and of its
`AGENTS.md`. A chat always runs in the usual folder (`FULL_CWD`), so it has that one's notes whatever is ticked: the list shows it ticked, and it can't be unticked. Under it are the projects of Work's boards, read from InvokeDB every five minutes with the key in the console's `.env.local` (`FULL_PROJECTS`: another such file; without a key, every repo next to the usual folder). The other repos are only left off the list: `@name/` and **Chat about this** still reach them. A new chat (**+**, `/new` or `/clear`) starts with none of them ticked.

`#` in the box finds a ticket or PR of the usual folder's repo and the ticked projects, or with none ticked of any a chat can run in, with the Mac's own `gh` (kept for a minute): by number or
words, the chat's project first. `@` finds a file git knows of in the usual folder, the chat's own if it began in another, and the ticked projects, and `@project/` one in that project. The list shows each as `project/path`.
Either puts its name in the box, and Claude opens it itself. `@` also finds the projects not ticked yet, listed first: picking one ticks it and takes the `@…` out of the box.

**Chat about this**, on a ticket's page or in the Library, opens a new chat with it in the box and its project ticked. Nothing is sent
until the owner sends it. A chat remembers the tickets its messages name (`owner/name#12` or a link), so a new one that names one of
them lists the earlier chats, and **All chats** finds them by number.

A ticket's **Chats** has only the chats that name it: it starts on the newest, the clock lists them all, and a new one has the ticket in its box. If the
owner takes the name out, the page puts it back in the first message, so the chat stays linked. Its tabs are its own.

## Commands

`/` at the start of a message lists the commands and skills Claude Code has in the chat's folder (`runner/commands.mjs`, kept for a minute), found by any part of their
name. Picking one puts it in the box, for what comes after it; one typed in full is sent with **Enter**. `/clear` (also `/new` and `/reset`), `/close` (the tab, and the chat leaves **Running**), `/model` and `/effort` are the page's own.
Left out: the few that only change a terminal's looks. Prompts of MCP servers aren't listed, as none is started for it, but can be typed.

## A message while Claude works

**Enter** queues it: it waits under the chat, marked as queued, until Claude reads it at its next step. **Ctrl+Enter** (or ⌘+Enter), or **Send now** on
a queued one, ends what Claude is doing so that it reads everything queued right away. **Stop** does the same to what's queued. Claude Code says
when it reads each one (`command_lifecycle`). Its own `priority: 'now'` isn't used, as it first waits for a running command to end.

## The model and effort

The button under the box says which model the chat has, and sets it and its effort: from Claude's next step on, also in the middle of a chat. `/model` and `/effort` open it too.
A new chat starts with what was picked last, in any chat (`~/.console-full/model.json`). **Default** is the model in Claude Code's own settings, which this never writes. The
models are those Claude Code lists (`runner/models.mjs`), without the ones that have no auto mode, as every chat runs in it.

## What runs

**Running**, beside **All chats**, lists every chat with a session, with an open tab or not: those that wait for the owner first, then those at work, with
their background tasks, then the idle ones. **Stop** ends one background task; **Close** ends an idle chat's session, which frees its place, and the
chat goes on with its next message. A chat with an open tab has its name and circle in the tabs’ indigo, but the circle of one that waits for the owner stays amber. Closing a tab with its ✕ leaves its chat on the list, and says what still runs without it. `/close` takes the chat off it too: at once if it's idle, or else when its work is done, unless it's opened again before that. After the runner restarts the list is empty, as the restart ended it all.

The console shows how many there are beside its Chat button, on every page, and a click shows this list under it: a small page of the gate's own (`/running`), in a frame. Picking a chat
there opens the panel on it: the chat's frame learns which from the browser's storage the two share, never from the console. For the number it loads the chat's frame out of sight, in a browser where Full chat has been open before.
Claude Code in a terminal isn't in it: the runner didn't start it.

How many run at once is set in the console's **Settings**, under **Chat**: 1 to 12, kept in `~/.console-full/places.json`. It holds right away. A lower number ends idle
sessions over it, never one at work: that one ends when it's done. A session takes about 200 MB, but the tests and builds it runs take far more, and all of them share the subscription's limits.
That pane is a frame of the gate's own small page (`/settings`), which needs the unlock too: the console is never told the number and can't set it.

## The old chat's chats

**All chats** also has those of the read-only chat it replaced, marked **read only**: `runner/old.mjs` reads them where that chat kept them
(`FULL_OLD_CHATS`, default `~/.console-bridge/conversations`) and never writes there. Never delete that folder: it's the only copy.
A ticket's **Chats** never opens one by itself, as nothing can be said in it; a new chat about the ticket lists it.

## A chat's name

A chat is called what its first message starts with until a second, short run of Claude (Haiku, no tools, `runner/title.mjs`) has named it
from what was said. That is tried at each message and each reply until the chat's subject is clear, so one that starts with “test” gets its name later. The same run
writes the short description in its tab's tooltip. Both stay once given. A chat named before there were descriptions gets one when it's opened.

## Telegram

When Claude finishes, asks something or stops with an error, and nobody has looked at that chat for a minute since, the runner
says so through `FULL_NOTIFY`: the project's name, never the words of the chat. Once for each, until the chat is looked at
again. The page counts as looking only while it shows, in the tab in front. What the owner or a lock stopped isn’t told.

The gate also tells of a new passkey, and of a changed line in its log. An unlock is only in the log.

## What it holds to

- **The console's page isn't trusted.** The gate serves its own page from its own address, and the console
  only frames it, so the browser keeps the console from reading it or typing in it. The page listens to
  no message from the console, and no other site may frame it. All it tells the console is two numbers, how many chats run and how many of them wait, and nothing while locked, and whether the pane beside the chat is open, which gives it the window's width: never what it shows. The Running list's page says how tall it is, and that a chat was picked, Esc pressed or the focus gone, never which chat. All the console says is in the frame's address: `?theme=dark` or `light`, `&size=compact` (only the message box's text goes by it), the ticket whose **Chats** it is (`&ticket=`), and after the `#`
  what **Chat about this** named. The mini takes that only when it's a ticket's number in one of the projects here, or a file one of them has, and
  writes the words for the box itself. So a hacked console could open another of the owner's chats, put another of the owner's tickets in the box, or
  cover a frame to draw a click onto a button (on `/running`, **Stop** or **Close**; on `/settings`, how many chats run); it can't write what Claude is asked.
- **Unlocking takes a passkey** with the person verified (Touch ID, Face ID), in a window of its own that
  nothing can frame. The passkey's reply must name this exact address, port included, as other services on
  the same Mac share its domain.
- **Every chat request needs the unlock:** reading, sending, answering, stopping, and files either way. An open chat is cut off within five
  seconds of the unlock's end, and the page clears what it shows.
- **An unlock** is for one device, and each device needs its own, with the passkey (owner, 2027-01-02; before, one at a time). It ends after 12 hours, used or not, when it's unlocked again on
  that device, when any listed device locks (**Lock it there** on a locked one, **Lock** under **Running** on an unlocked one: either ends every device's), and when the gate restarts. The browser keeps it (`localStorage`), so closing the tab doesn't
  lock: whoever has the unlocked device in that time has the chat. Locking also stops every session and its
  background work; an unlock that runs out lets work finish.
- **Adding a passkey** takes a code made on the mini: 10 minutes, five tries, one passkey.
- **Only the owner's Tailscale login on a listed device** reaches it at all. A program on the mini itself can
  fake both, by connecting to the port directly; the passkey is what stops it.
- **The log** (`log.jsonl`) has every start, unlock, refusal, new passkey, lock, by hand or by time, and that a message,
  file, answer or stop was sent, a file to edit opened or saved, a value shown, or a model picked, never its words or name: what Claude did is in Claude Code's own transcripts (the same
  request turned away again within ten minutes is logged once). Each line holds the hash
  of the one before, so a changed line shows, and the gate says so when it starts. Someone who can write the
  whole file can still make a new one: a copy off the mini is to come.
- **The gate has no dependencies** (the runner has two, the Agent SDK and the zod it needs, at fixed versions), and the mini never updates it by itself. A PR that touches `full/` waits for the owner.

## Set it up on the mini

1. `full/.env` (gitignored):

    ```
    FULL_OWNER=<Tailscale login>
    FULL_ORIGIN=https://<the mini's name>.ts.net:8444
    FULL_DEVICES=macbook=100.x.y.z,iphone=100.x.y.z
    FULL_NOTIFY=<a program that is given one line of text, optional>
    ```

    The addresses are in `tailscale status`. Also: `FULL_CONSOLES` (who may frame the page), `FULL_PORT`,
    `FULL_DATA` (default `~/.console-full`), `FULL_CWD` (where every chat runs; the repos next to it are the projects, default `~/dev/workspace`), `FULL_CLAUDE` (default
    `~/.local/bin/claude`).

2. `npm ci --omit=optional --prefix full/runner` (the SDK without its own copy of Claude Code: it uses the Mac's), then
   `pm2 start full/ecosystem.config.cjs`, then `pm2 save`.
3. `tailscale serve --bg --https=8444 http://127.0.0.1:8790`
4. `node full/new-passkey-code.mjs`, and enter the code at `/unlock`.
5. In Vercel, `FULL_CHAT_URL` = the `FULL_ORIGIN` above, then redeploy. Chrome asks once whether the console may
   reach the local network: allow it.

To take an update: look at what changed in `full/`, `git pull`, the `npm ci` above, then
`pm2 restart console-full console-runner`. It ends any running session; the chats go on from where they were.

A lost passkey: remove it from `~/.console-full/passkeys.json`, then restart.
