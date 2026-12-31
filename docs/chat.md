# Chat: the panel, the Chat page, a ticket's chats, the bridge, Full chat

Covers `components/agent-panel.tsx`, `agent-chat`, `chat-*`, `conversation-history`, `ticket-chats`, `draft-batch`, `full-chat`, and `lib/agent-chat.mjs`,
`agent-panel`, `chat-tabs`, `chat-turns`, `chat-place`, `panel-requests`, `attachments`, `plan-stream`, `full-chat`. The services on the Mac mini have their
own files, read first when you touch them: [bridge/README.md](../bridge/README.md) and [full/README.md](../full/README.md). Filing drafts:
[ticket-actions.md](ticket-actions.md).

There are two chats. The **read-only chat** talks to the bridge at `NEXT_PUBLIC_BRIDGE_URL` and drafts issues. **Full chat** is a frame from the Mac mini
that can do what Claude Code does in a terminal. With `FULL_CHAT_URL` set the frame takes the panel, `/chat` and a ticket's Chats, and the read-only chat
shows only on `/chat?c=…` and `/chat?new=1` (`OldChats`).

## Rules for both

- For the signed-in owner only: `/chat` checks `session()`, and anyone else never gets the bridge's address.
- **Conversation text goes only between the browser and the Mac mini**, never through this app's server, InvokeDB or a log.
- **Never remount the chats (#401).** They're rendered once, through a portal into one element that moves between the panel's body and the Chat page's slot
  (`lib/chat-place.mjs`). Changing the portal's container, or rendering them elsewhere, loses tabs, unsent text, attachments, waiting messages and a
  streaming reply. The drawer (#319) is the same element with other styles.
- Next keeps a left page hidden (3 routes at most), so a hidden page isn't unmounted: move the element back in the layout effect's cleanup.

## Full chat's frame

- **The gate doesn't trust the console's page.** All the console tells the frame is in its address: the theme, and after `#` what "Chat about this" named or
  `running=1`. The Mac checks that and writes the words itself.
- **All the frame tells the console is two numbers**, how many chats run and how many wait for the owner, null while locked (`read_counts`, taken only from
  the frame's own window and origin). Never add a name to that.
- For those numbers the frame loads hidden on every page, in a browser that has had Full chat open (`full-chat-used`). So its page mustn't take being loaded
  for being seen.
- It moves with `moveBefore` where the browser has it. Safari loads it again, so its page restores its tabs and unsent text, and is told nothing on the way
  (`is_there`).
- **Default in the model picker is what Claude Code's settings say**, and the Agent SDK has no word for it: `setModel(undefined)` is the account's model, `effortLevel: null` the
  model's effort, and a resumed session keeps the model it had. So the runner always names both (`models.mjs`).
- In `full/`: every chat route goes in the gate's `chat_routes`, which needs the unlock. The Agent SDK is only in `full/runner/package.json`: Vercel
  installs the root's. An approval card shows all of what a tool would do: cut nothing. Claude is told attached files' paths, never sent their bytes.
  `runner/old.mjs` never writes to the old chats. `full/page/` has no build step and its own copy of the colours: change them with `app/globals.css`.

## The bridge

- Its security, limits and API are in its README. Never loosen its tool lists or checks without the owner.
- `bridge/drafts-block.mjs` (where an `issue-drafts` block ends, #399) is read by the bridge and bundled into the console: it must keep having no imports.
- `SECRET_NAMES` and `SECRET_DIRS` in `bridge/lib.mjs` make both what Claude is denied and what `@` leaves out: change them there.
- The bridge is updated by hand (`pm2 restart`), so the console may be newer. Handle an older one: it sends no files unless `/health` says
  `attachments: true`, and takes a 429 without `wait` as "one at a time".
- Its list of repos changes while a page is open (#342, #362): `send_with_projects` and `ask_files` read `/health` again before giving up on a ticked
  project.

## Tabs (`lib/chat-tabs.mjs`)

- `useChatTabs` and `ChatTabs` serve the panel, the page and a ticket's Chats (#309): a change there changes all three.
- Closing a tab never deletes the conversation, but it stops its reply, so it asks first while one is answering or waiting. Several can answer at once;
  Stop, Esc and × act on their own tab.
- **Nothing takes over a tab that's answering, waiting or holds text or files**, whether a conversation opened from history, `/new`, a link or "Chat about
  this". Only an untouched empty tab gives way. **+** always adds one.
- A new tab starts with the ticked projects of the chat that was showing (#411). `/clear` starts a new conversation in the same tab, or beside it while the
  old one answers (#367).
- **Saved in sessionStorage** `chat-tabs`, ids only (#419), so each browser tab has its own set and a new one starts with one New chat. A browser that
  restores or duplicates a tab may restore them: expected, not a bug. A `chat-tabs` in localStorage is from before: removed, never read.
- On `/chat` only, the URL names the shown one (`replaceState`). What a URL names is used once: Back to it doesn't reopen a tab closed since
  (`named_of_visit`).
- A ticket's Chats keeps its tabs in the page alone, never saved. It starts with the ticket's newest chat and never switches by itself.

## Sending, and coming back to a chat

- **Turns (#400):** a chat sends at once. A refusal (409 or 429) puts the message back at the head of its queue, and `lib/chat-turns.mjs` asks `/health`
  every 2 s and sends when there's a place, the longest waiting first, so chats in another tab or device count. Just after a Stop a refusal is retried
  quietly: the stopped `claude` takes a moment to exit.
- A chat that goes away sends nothing more; what it had queued goes back in its box (#293).
- **The bridge's copy never just replaces the view (`merge_turns`, #302)**, since after a stop it can be poorer. Never show less text or fewer steps than
  are on screen. Read the function's comments and `test/agent-chat.test.mjs` before changing it.
- A chat reads its conversation again when it's shown again, and after any chat's turn ends. `updated_at` doesn't move while a reply fills in, so it
  compares what the turns say (`turns_mark`).
- A stored turn shows its steps, then its text: the bridge keeps the two apart, so the streamed order is lost.
- Attachments (#99, #359): the console and the bridge check the same limits (`lib/attachments.mjs`, `plan_files`). Change both.

## Tickets, files and projects in the box

- `#` lists the ticked projects' tickets from the stored boards copy, through a Server Action that checks `session()`; with none ticked it offers none. `@`
  asks the bridge for file names.
- Ticked projects are context for Claude, never a limit.
- A reference or GitHub address links to its ticket page only when there is one, else to GitHub, so none lands on a 404. A bare `#123` is never linked.
  Links open in place in the panel, and in a new browser tab elsewhere, since leaving the page would hide the chat or stop its reply.
- **A chat belongs to a ticket** when the owner's messages name it (`owner/name#n`), so a new chat from a ticket's page puts the reference in front of the
  first message (`with_ticket_ref`, the same word boundaries as the bridge's `mentioned_tickets`), or when it filed the ticket (#317).
- "Chat about this" (#348) opens the panel, through `lib/panel-requests.mjs`. Its `href` stays a real address of the Chat page, for other clicks and before
  hydration.
- Replies are Markdown read into plain data (`lib/markdown.mjs`), never HTML, with only http(s) and mailto links.

## The panel's geometry (`lib/agent-panel.mjs`)

- **The box the owner chose is kept apart from the one shown (#323).** Only their own drag or resize changes it; a smaller window just fits what's shown.
  The drawer's width goes the same way.
- Up to 560px wide it's a sheet, up to 900px a drawer covers the page, above that it pushes it. Media queries don't see a pushed page: see
  [look.md](look.md), "Layout".
- Its box, handles and limits are in real pixels, not `--pxN`.
- Other browser storage: `agent-panel-box`, `agent-panel-mode`, `agent-panel-width`, `chat-working` (projects ticked per conversation), `agent-history`,
  `agent-created`, all localStorage.
