# Chat: the panel, the Chat page, a ticket's Chats

Covers `components/agent-panel.tsx`, `full-chat`, `chat-about-link`, and `lib/full-chat.mjs`, `agent-panel`, `chat-place`, `chat-links`,
`panel-requests`. The services on the Mac mini have their own file, read first when you touch them: [full/README.md](../full/README.md).

There is one chat, **Full chat**: a frame from the Mac mini (`FULL_CHAT_URL`) that can do what Claude Code does in a terminal. The panel and `/chat`
show the same frame; a ticket's Chats has one of its own (`?ticket=`), with only the chats about that ticket, so the panel works beside it (#485). Without the address there's no chat. The read-only chat before it, and its bridge, were removed in #481.

## Rules

- For the signed-in owner only: `/chat` checks `session()`, and anyone else never gets the frame's address.
- **Conversation text goes only between the browser and the Mac mini**, never through this app's server, InvokeDB or a log.
- **Never remount the frame (#401).** It's rendered once, through a portal into one element that moves between the panel's body and a page's slot
  (`lib/chat-place.mjs`). Changing the portal's container, or rendering it elsewhere, loads it again. The drawer (#319) is the same element with other
  styles.
- Next keeps a left page hidden (3 routes at most), so a hidden page isn't unmounted: move the element back in the layout effect's cleanup.

## The frame

- **The gate doesn't trust the console's page.** All the console tells the frame is in its address: the theme, the size when it's Compact (only the message box goes by it), a ticket's Chats' ticket, and after `#` what "Chat about this" named. The Mac checks that and writes the words itself.
- **All the frame tells the console is two numbers**, how many chats run and how many wait for the owner, null while locked (`read_counts`), **and whether its side pane is open**
  (`read_pane`), taken only from the frame's own window and origin. Never add a name to that, or what the pane shows.
- **With the pane open the Chat page takes the whole width, both ways (#503, #526):** `data-chat-pane` on the root lifts the column's `max-width`, so the chat moves to the left. In the frame the chat's width
  is capped (`.with-pane main`) at what it has in the column, so only the pane grows, until the owner drags the line between them (`page/pane.js`, #531): that width is
  kept in the frame's own storage (`full-chat-width`), and the console isn't told.
- **The list of what runs, under the header's count, is a second, small frame** (the gate's `/running`, #496), as the console may not know a chat's name. It says
  its height, `open`, `close` or `left` (`read_running`). Which chat was picked goes to the chat's frame through the `sessionStorage` the two share (`full-picked`), taken once that frame is in sight.
- For those numbers the frame loads hidden on every page, in a browser that has had Full chat open (`full-chat-used`). So its page mustn't take being loaded
  for being seen.
- **Settings' Chat pane is a second, small frame** (the gate's `/settings`), with how many chats run at once. What the mini keeps is set on a page of the gate's like that one,
  never by the console's own page.
- It moves with `moveBefore` where the browser has it. Safari loads it again, so its page takes its tabs and unsent text from the mini again, and is told nothing on the way
  (`is_there`).
- **Default in the model picker is what Claude Code's settings say**, and the Agent SDK has no word for it: `setModel(undefined)` is the account's model, `effortLevel: null` the
  model's effort, and a resumed session keeps the model it had. So the runner always names both (`models.mjs`).
- In `full/`: every chat route goes in the gate's `chat_routes`, which needs the unlock. The Agent SDK is only in `full/runner/package.json`: Vercel
  installs the root's. An approval card shows all of what a tool would do: cut nothing. Claude is told attached files' paths, never sent their bytes.
  `full/page/` has no build step and its own copy of the colours: change them with `app/globals.css`.
  A `title` there shows as the page's own tooltip (`tooltips` in `dom.js`), at once but for a tab's (600 ms), only when it says more than can be read: set a `title`, never build another.
- **Images Claude shows (#502)** come from a tool of our own in the runner (`show.mjs`), made anew for each session: one MCP server serves one session. It's allowed by name, so the approval
  card never sees it: give it nothing more to do than copying an image. `page/pane.js` is the pane, `images.js` and `edit.js` what it shows; Esc closes it only from inside it or where it covers the chat, as elsewhere Esc stops Claude.
- **A file the owner edits (#503)**: the runner's tool (`runner/edit.mjs`) only makes a card, so it's allowed by name too. Opening and saving are the gate's (`edits.mjs`), and no value may reach the runner, an
  error's words or the log. Test with made-up files, never the owner's.
- **The old chat's conversations** (`~/.console-bridge/conversations` on the mini) are the owner's history and the only copy. `runner/old.mjs` reads them
  and never writes there.

## Chat about this (#348)

- It opens the panel, through `lib/panel-requests.mjs`. Its `href` (`lib/chat-links.mjs`) stays a real address of the Chat page, for other clicks and before
  hydration.

## The panel's geometry (`lib/agent-panel.mjs`)

- **The box the owner chose is kept apart from the one shown (#323).** Only their own drag or resize changes it; a smaller window just fits what's shown.
  The drawer's width goes the same way.
- Up to 560px wide it's a sheet, up to 900px a drawer covers the page, above that it pushes it. Media queries don't see a pushed page: see
  [look.md](look.md), "Layout".
- Its box, handles and limits are in real pixels, not `--pxN`.
- Browser storage, all localStorage: `agent-panel-box`, `agent-panel-mode`, `agent-panel-width`, `full-chat-used`.
