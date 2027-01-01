# Sign-in, keys, hosting, E2E, Admin, the pinger and Telegram

Covers `lib/auth.mjs`, `session.ts`, `app/auth`, `lib/admin-health.mjs`, `app/admin`, `lib/notify.mjs`, `scripts/boards-pinger.mjs`, `e2e/`, and
`.github/workflows/collect.yml` and `e2e.yml`. Setting up the env vars, secrets and pinger: [setup.md](setup.md), "Configuration (Vercel)", "Day to day" and "After
each deploy".

## Sign in (#38)

- A hand-written GitHub OAuth flow, scope `public_repo`. Only `OWNER_LOGIN` gets a session: a sealed httpOnly cookie with the login and token, 7 days, its
  expiry inside. `session()` checks the login again each time. The token never reaches a client component or a log.
- Its env vars are in Vercel's Production only. Without them there's no Sign in link and the app is read-only.
- The OAuth App's callback is on `console.stevehetzel.com`: from the old `agent-evals-app.vercel.app` GitHub refuses it.

## Hosting

- Vercel, on the owner's **personal Hobby account** (team `steve-cfd0`, "Continue with GitHub"; signing in by email lands on another account). Its GitHub
  integration deploys `main` to production and each PR to a preview behind Vercel's login. Nothing in the repo configures Vercel. A new env var is added in
  the project's settings, in Production **and** Preview (only the sign-in ones are Production alone), then redeployed.
- `console.stevehetzel.com` is a CNAME in the owner's Cloudflare zone, **DNS only**: proxied, Vercel couldn't issue its certificate. Use this address for
  anything new.
- **Names that stay `agent-evals`** (the repo's name until 2026-11-29) belong to other services: the old domain, the read-only InvokeDB key
  `agent-evals-vercel`, and the Anthropic Console workspace. `agent-evals.vercel.app` is someone else's.
- `GITHUB_READ_TOKEN` is a **classic** token with `repo` and `read:project`, used only to read (owner's call: a fine-grained one can't read a user's
  Projects).

## The hourly collect (#6)

- `collect.yml` runs `collect`, then `judge --limit 20`, with the read-write InvokeDB key. Without the secrets it leaves a notice and stops. The Mac mini
  starts it each hour too, since GitHub's schedule skips runs.
- The key is only in the steps that need it, never while `npm ci` runs install scripts.

## E2E after each deploy (#18)

- Runs on the commit status `Vercel` on `main`, against production, and only opens pages. When markup changes, keep `e2e/` in step.
- **Not on `deployment_status`** (#478): Vercel makes no GitHub Deployment here, so until then it never tested one. **Nor on `push`:** a merge by Auto-merge
  starts no push workflow.
- **A run that tested nothing must never pass:** time to signal counts every successful run. For other statuses it ends as skipped, for a failed deploy the
  report's last step fails it.
- A failed deploy or test goes to one open issue (labelled `bug`, later failures comment on it) and to Telegram.

## Admin (#79)

- The health rows and the projects are public and read-only (#504), **but never an error's own text**: it can name what a visitor shouldn't see. Nor the replay sandbox, whose repo is private. The one write,
  teardown ([projects.md](projects.md)), is the owner's, checked by its page, and so are the links to it.
- The rules for alive, behind and down are in `lib/admin-health.mjs`.

## The pinger and Telegram (#213, #235, `lib/notify.mjs`, the one place)

- pm2's `console-pinger` on the Mac mini calls `/api/boards/refresh` every minute, then compares the boards' copy with what it saw last
  (`~/.console-notify.json`) and posts to dash, which sends it on. After a change here it needs `pm2 restart console-pinger` there.
- **Only what newly needs the owner is sent**, not what the agents finish by themselves (owner, 2026-12-30: too many messages). An item is sent again only
  after it left and came back.
- One message a PR, never a second for the issue whose row stands for it. The sandbox never notifies.
- The first tick, or one over an hour after the last, only records, so a restart replays nothing. An empty read changes nothing, and a failed one only logs.
- **A scheduled agent with nothing to show:** 3 runs in a row that cost something and left no PR, issue or push send one message, until a run with something
  to show. It can't see comments, labels or dismissed alerts, and another agent's PR during a run counts too: it may miss a message, never send a false one.
  It needs `INVOKEDB_API_KEY`, since the boards key can't read `runs`, and the tick never waits for it.
