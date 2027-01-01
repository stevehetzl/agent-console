# Look, sidebar, Settings, layout and terms

Covers `app/globals.css`, `app/layout.tsx`, `app/route.ts`, `app/settings`, `lib/appearance.mjs`, `sidebar.mjs`, `glossary.ts`, and
`components/sidebar.tsx`, `nav.tsx`, `nav-lock.tsx`, `theme.tsx`, `term.tsx`.

## Style (#224)

One look, a terminal style: monospace system fonts, flat panels (`--surface` on `--page`) with 1px `--border` and `--radius`, no shadows (a floating panel
takes the stronger `--axis` border). A new page uses the tokens and shared classes of `app/globals.css`, never its own values.

- **Status text** uses `--good-text`, `--warning-text`, `--critical-text` (4.5:1 or more in both themes). Plain `--good`, `--warning` and `--critical` are
  for marks and charts only.
- **Badges and buttons are outlined**, the word and its border in the colour, no fill: green good, amber warning, red critical, accent running, grey muted.
- `--accent` is for the current item, focus, links and primary buttons. Keyboard focus is a 2px `--accent` outline on everything that takes it.
- Charts keep the `--series-*` colours, a checked palette from the dataviz reference: only their text, grid and frame follow the look.
- **A dropdown is a plain `<select>`** (#500): `globals.css` gives it the caret, and its open list the console's look with `appearance: base-select`. A browser
  without that opens its own list. A frame cuts the list off at its edge, so `.settings-frame` reaches below its card.
- Text runs wide: keep tables in `.table-wrap`, and let rows of links wrap.

## Themes and sizes (#384, #385, `lib/appearance.mjs`)

- `<html data-theme>` is `dark` (the default, what the server renders), `light` or `system`. **The dark values are in two blocks** of `globals.css`, one for
  `system` and one for `dark`: change both.
- Comfortable is the default (no `data-size`), Compact is `data-size="compact"`. One `--scale` token makes the difference (1.15, and 1 in Compact), through
  the `--pxN` tokens, named by their Compact pixels.
- **Use `--pxN` for every font size and every px size that holds or spaces text**: heights, paddings, gaps, column widths. Add a missing one in `:root`.
  `test/appearance.test.mjs` fails on a fixed px `font-size`.
- **Real pixels:** 1px borders, `--radius`, focus outlines, media and container query widths, a page's maximum width, text in the SVG charts, and the Chat
  panel's box and limits.
- **Never CSS `zoom` or a `transform` on the page**: it upsets the Chat panel's dragging and where popups land.
- An SVG icon beside text keeps its Compact `width` and `height`, and a rule in `globals.css` scales it.
- Where Comfortable doesn't fit, let it wrap or scroll in its own box, in Comfortable only (`:where(:root:not([data-size='compact']))`). A container query
  that depends on how wide text is goes in `em`, so one serves both sizes, or needs a Comfortable copy 1.15 times as wide.
- Choices are in localStorage and set on `<html>` by inline scripts in `<head>` before the first paint, so nothing flashes. A refused storage keeps the
  choice until a reload.
- **Times are the reader's** (#471): show one through `components/local-time.tsx`, never formatted on the server, which only knows UTC. Charts and tables by day or
  week stay in UTC, and say so: the server groups them once for every reader.
- **Settings**: its Appearance pane (`/settings`) is public and static: every choice belongs to the browser, with no sign-in, read or server write. A setting of how the
  console looks goes there. Its Chat pane (`/settings/chat`) frames a page of the Mac mini's for the owner ([chat.md](chat.md)), and shows anyone else
  the setting turned off.

## Sidebar and home (#223, #267, `lib/sidebar.mjs`)

- `SECTIONS` is the order. A new section goes between Work and Docs; Settings stays right below Docs, Admin last. Everyone sees them all
  (#504): this is also a portfolio piece. The `locked` ones (Chat, Library) end in a lock for anyone but the owner (`nav-lock.tsx`).
- **What a visitor gets on an owner's page is fixed text that says what it is**, with no screenshots and no made-up content (owner, 2027-01-01).
- `/` opens Chat for everyone (owner, 2027-01-01). The redirect is temporary and `no-store`.
  **`next.config.ts` must not redirect a plain `/`**: redirects run before pages. `test/redirects.test.mjs` fails if one takes a section's address (#264).

## Layout

- Up to 700px wide there's no sidebar, only a header with a menu. **A new button in that header must still fit at 360px**, with the brand on one line
  (#306).
- **The Chat drawer (#319) narrows the page, and media queries don't see that.** Under 700px of page, `<html data-drawer-narrow>` stacks what wouldn't fit.
  A new layout of several columns needs a rule there, or a container query as Work's tables have.
- **Beside a drawer that pushes the page, the page's scrollbar is a stand-in** (#511, `components/page-scrollbar.tsx`): the window still scrolls, its own
  scrollbar hidden. So `innerWidth - clientWidth` is 0 there, and the room taken on the right is `.shell`'s `padding-right`.
- **A ticket's sections and Settings' panes** sit in `.ticket-box`, a container: under 900px the list is a row above, and `.section-title` (the section's own
  title, which the list already says) is hidden (#494). So the section needs an `aria-label` or `aria-labelledby`.
- Pages are at most 1440px wide, `.prose` 720px.

## Terms (#27)

- `lib/glossary.ts` is the one place a term is defined, in a sentence or two. A new term gets an entry there, not an explanation on the page.
- Mark it with `<Term id>` where it first appears on a page (a tile's label, a table's header, a chart's title). `/about` renders them all. Each project
  page opens with one `page-note` line saying what it answers.
