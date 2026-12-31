# New project, teardown, and a name used again

Covers `.github/workflows/new-project.yml`, `lib/new-project.mjs`, `app/projects/new`, `app/new-project-actions.ts`, `lib/teardown.mjs`,
`app/admin/projects`, `app/teardown-actions.ts`, `lib/retire.mjs` and `scripts/projects.mjs`. How to use them, and the workflow's secrets: `README.md`, "New
project".

## The New project workflow (#333)

- It runs agent-pipeline's bootstrap from `v1`. Two jobs: **`starter`** has no secrets, since making the app runs other people's npm packages; **`create`**
  has them (`environment: factory`, limited to `main`, #328) and never runs any of that app. Keep it so.
- **`FACTORY_*` tokens live only in the `factory` environment**, never in repo secrets, where a workflow on any branch could read them. No input goes into a
  `run:` script. `test/new-project.test.mjs` holds both.
- `create` stops, naming what's missing, before anything is made. A failed run is started again with the same name.
- A name is at most 40 characters: `SLUG`'s limit, or it couldn't be registered.
- It runs no Claude, so its runs aren't agent runs. Agents can't run it.

## The New project page (#334)

- **The run is found by its run name** (`run_title`): change it together with the workflow's `run-name`.
- A dispatch is never retried: with no clear answer, the run is looked for by its request id first.
- "The repo exists" is asked with the owner's token **and** `GITHUB_READ_TOKEN`, since `public_repo` can't see a private repo. Without that token nothing
  starts.
- The links at the end come from GitHub's API, never from logs.

## Teardown (#373)

- **The console can't delete repos, and must not be able to** (owner's call). The owner deletes the repo, the Vercel project, the board and the local
  checkouts by hand; the console then deletes exactly one `projects` row, with `INVOKEDB_PROJECTS_KEY`.
- **Protected repos** (`PROTECTED_REPOS`) are matched by repo name, whoever owns it, never by slug. The page and the action both refuse them.
- The repo is **gone** only when the owner's token and `GITHUB_READ_TOKEN` both get a 404 (`public_repo` gets one for a private repo too). Anything else is
  "couldn't check".
- **Whatever a teardown leaves behind gets a step or a mention on the page.** Today it names the bridge's clone (gone by itself in about 5 minutes; wait for
  that before using the name again), collected rows, chats, notes and replays.

## A name used again (#375)

- A new repo counts its PRs from 1, so old `work_items` and result ids would stand for new ones. `add_project`, finding no row for the slug, first moves
  every row under it to `<slug>~<UTC time>`, which no project can have. Nothing is deleted.
- **A new table with a `project` column goes in `PROJECT_TABLES`.** `spans` go with their run.
- A protected repo's rows never move. A `projects` row made by hand in InvokeDB skips all this.
- Chats are kept whole; the bridge leaves those about the earlier repo off the new one's tickets (#382, `bridge/README.md`).
