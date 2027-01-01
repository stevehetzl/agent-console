# agent-console

**The console for a team of AI coding agents:** what they're working on, and how well they do it.

**See it live: <https://console.stevehetzel.com>**

Claude agents in GitHub Actions pick issues off a project board, open pull requests, review each other's work, fix what fails and merge. They run on [agent-pipeline](https://github.com/stevehetzl/agent-pipeline), and they build [InvokeDB](https://invokedb.com), this repo and more. agent-console collects every run and shows it in one place.

![Work: Running now, Needs you, In Progress and Todo](docs/screenshots/work.webp)

## What's in it

- **Work:** every project's board in one table, with what's running now and what needs a person. Each ticket has a page with its changes, runs, cost and scores.
- **Runs:** every agent run across the projects, newest first.
- **Evals:** cost, success rate, time from issue to deploy, and defects that got through. Every run opens as a step-by-step trace, and an LLM judge scores each agent's pull request.

Anyone can look around. The owner can also sign in to hand issues to the agents, send a pull request back, start a new project, read the plans and handoffs (**Library**), and chat with Claude Code on their own Mac.

![A project's overview: agent runs, cost, success rate, median run, runs and cost per day, and a table by agent](docs/screenshots/evals.webp)

[What each page does](docs/pages.md) has the details.

## How it works

```
GitHub (boards, PRs, Actions logs) ──► collector (hourly) ──► InvokeDB tables ──► Next.js app (Vercel)
        │                                                          ▲
        └──────► board refresh (every minute, from a Mac mini) ────┘
```

- **The collector** turns each agent job into a trace, and each agent pull request into a timeline from issue to deploy.
- **The judges** (Claude Haiku) score finished pull requests on three things: staying in scope, meeting the issue's "Done when" list, and code quality.
- **The board copy** in InvokeDB keeps Work fast: loading it makes no GitHub call.
- **Chat** is a separate page on the Mac mini, behind a passkey and Tailscale. The console shows it in a frame that it can't read ([more](full/README.md)).

## Run it

You need Node 22 and an InvokeDB account. Put `INVOKEDB_BASE` and `INVOKEDB_API_KEY` in `.env.local`, then:

```sh
npm install
node scripts/setup-tables.mjs --dry-run   # shows the tables it would add; run without the flag to add them
npm run dev                               # http://localhost:3000
npm test
```

[Setup](docs/setup.md) covers the rest: every setting, sign-in, adding a project, the hourly jobs and the checks after a deploy.

### Replaying cases

Before the pipeline or its model changes, past issues can be run again under the new version and compared with the current one. See [Replaying cases](docs/setup.md#replaying-cases).

## More

- [`docs/PLAN.md`](docs/PLAN.md): the design
- [`AGENTS.md`](AGENTS.md): the rules for changing this repo, with a map of `docs/`
- [Glossary](https://console.stevehetzel.com/about): the terms the app uses
