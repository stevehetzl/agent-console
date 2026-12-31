# Library, Markdown and syntax colours

Covers `app/library`, `lib/library.mjs`, `library-read.ts`, `markdown.mjs`, `highlight.mjs`, `markdown-grammar.mjs`, and `components/library-tree.tsx`,
`markdown.tsx`, `hash-scroll.tsx`.

## Private documents on a public site (#228)

The Library shows the private `stevehetzl/workspace` and each repo's instructions for agents, to the owner alone.

- `layout.tsx`, `page.tsx` and the image route **each call `session()` before any read**. Anyone else gets a card: no GitHub call, no tabs, no names.
- GitHub is read on the server with `GITHUB_READ_TOKEN`. **Contents and names are never cached, stored or logged**: no `'use cache'`, no InvokeDB,
  `cache: 'no-store'`, React's `cache` for one request. An error carries only GitHub's status, never a token or a path.
- **Tests, docs and PRs use made-up documents**, never the workspace's text or names.
- Only a `.md` file of a repo's own tree opens (`is_doc_path`, then `find_doc`; no symlinks or submodules), and of a repo other than the workspace only its
  instructions (`allowed_docs`).
- An unknown path returns a 404 card from the page, not `notFound()`, whose boundary would stay up over the next `?doc=`. The status is 200, as the response
  is already streaming.
- One repo that can't be read says so, and the others still show.

## Images (#274)

- `/library/image` checks `session()` first, serves only an image in that repo's tree, `private, no-store`, `nosniff`, and with `IMAGE_CSP` so an SVG runs
  nothing. Never `next/image`.
- An image on another site is only a link, so opening a document contacts no one else.

## Addresses and layout

- The document decides the tab, so old `?doc=` links still land. The layout reads the trees (it gets no search params), so choosing a document re-renders
  only the page.
- "Instructions" are a root `AGENTS.md` or `CLAUDE.md` and `.agents/skills/**/*.md` (`is_instruction_path`), without a `CLAUDE.md` that only imports
  `AGENTS.md`, plus `bridge/planner-prompt.md` as "Chat".

## Markdown (`lib/markdown.mjs`)

- One reader for chat, tickets, PR descriptions and documents. It makes plain data that React renders, **never HTML**.
- Checklists, front matter, reference links, heading ids, joined lines and images are for documents only (`parse_markdown` with a resolver). Chat and
  tickets have none of it.

## Syntax colours (#325, `lib/highlight.mjs`)

- **Server only:** just the Library's page imports it and passes it on as a prop, since the chat runs `components/markdown.tsx` in the browser.
  `test/highlight.test.mjs` holds this.
- Code stays plain with no language or an unknown one (never guessed), over the size limits, on an error, or if a character would change.
- Markdown's grammar is our own: highlight.js's italicises from any `_`, and takes minutes on some text.
- Colours are the `--syn-*` tokens, not a theme from the package and not the charts' `--series-*`.
