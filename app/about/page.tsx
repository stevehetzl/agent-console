import type { Metadata } from 'next';
import Link from 'next/link';
import { entries, GROUPS } from '@/lib/glossary';

export const metadata: Metadata = { title: 'Docs · agent-console' };

/** What agent-console is, where its data comes from, the glossary and how a project is added. */
export default function AboutPage() {
    return (
        <div className="prose">
            <h1>Docs</h1>
            <p className="sub">
                agent-console is the console for a team of AI coding agents: what they’re working
                on across every board, and how they do it: how often they succeed, what they
                cost, how long a change takes to prove itself, how many of their merges needed
                fixing, and what LLM judges make of their pull requests.
            </p>

            <section className="card">
                <h2>What’s here</h2>
                <dl className="glossary">
                    <dt>
                        <Link href="/evals">Evals</Link>
                    </dt>
                    <dd>
                        How the agents do, per project or all together: runs, cost and success
                        rate, each run’s trace, time to signal, escaped defects and what the LLM
                        judges make of each PR. Pick a project from the Project menu.
                    </dd>
                    <dt>
                        <Link href="/chat">Chat</Link> (owner only)
                    </dt>
                    <dd>
                        Chat with Claude, which runs on the owner’s Mac mini and reads the repos,
                        to plan work and draft issues. The Chat button at the top of every other
                        page opens it in a floating panel, which can also be docked to the side.
                    </dd>
                    <dt>
                        <Link href="/boards">Work</Link>
                    </dt>
                    <dd>
                        Every Project board in one table, grouped into Needs you, In Progress, Todo,
                        Backlog and Done. Backlog is on a board but not planned yet (closed until
                        you open it); the agents only work an item labelled <code>agent</code>,
                        whatever its Status. Needs you is anything waiting on the owner: a PR held for review
                        (<code>needs-owner</code>), an agent that got stuck (<code>agent-stuck</code>)
                        or a task only a person can do (<code>you</code>).
                    </dd>
                    <dt>
                        <Link href="/runs">Runs</Link>
                    </dt>
                    <dd>
                        Every project’s agent runs in one list: those going now first, then the
                        finished ones, newest first. Filter by status, project and agent, and open
                        one for its summary and links to its ticket, its trace and GitHub. Finished
                        runs come from the hourly collect.
                    </dd>
                    <dt>
                        <Link href="/library">Library</Link> (owner only)
                    </dt>
                    <dd>
                        The plans and handoffs of the owner’s private workspace repo, and each repo’s
                        instructions for agents, as folder trees and rendered pages. Read-only.
                    </dd>
                    <dt>
                        <Link href="/about">Docs</Link>
                    </dt>
                    <dd>
                        This page: what’s here, how the agents work, where the data comes from and
                        what the terms mean.
                    </dd>
                    <dt>
                        <Link href="/settings">Settings</Link>
                    </dt>
                    <dd>
                        How the console looks in this browser: the theme, Dark (the default), Light
                        or System, which follows the device.
                    </dd>
                    <dt>
                        <Link href="/admin">Admin</Link> (owner only)
                    </dt>
                    <dd>
                        Whether what keeps the console running is alive: the Mac mini’s pinger, the
                        copy of the boards, the chat’s bridge, the hourly collect and the judges.
                    </dd>
                </dl>
            </section>

            <section className="card">
                <h2>How the agents work</h2>
                <p>
                    Each project runs{' '}
                    <a href="https://github.com/stevehetzl/agent-pipeline">agent-pipeline</a>: GitHub
                    Actions workflows in which Claude Code works the repo’s issues. The owner hands an
                    issue over by labelling it <code>agent</code>; from there:
                </p>
                <ol>
                    <li>
                        <strong>Queue</strong> starts one issue at a time, in board order.
                    </li>
                    <li>
                        <strong>Implement</strong> branches, makes the change, runs the checks and
                        opens a PR labelled <code>agent-pr</code>.
                    </li>
                    <li>
                        <strong>Review</strong> (another Claude run) labels the PR{' '}
                        <code>review-ok</code> or <code>review-changes</code>.
                    </li>
                    <li>
                        <strong>Revise</strong> answers the review (two rounds at most),{' '}
                        <strong>repair</strong> fixes failed CI and <strong>resolve</strong> fixes
                        merge conflicts.
                    </li>
                    <li>
                        <strong>Auto-merge</strong> merges once CI passes and the review says{' '}
                        <code>review-ok</code>. A PR labelled <code>hold</code> waits for the owner,
                        and one touching a held path (such as <code>.github/</code>) is labelled{' '}
                        <code>needs-owner</code> instead.
                    </li>
                </ol>
                <p>
                    Security fixes and dependency updates open their own PRs on a schedule. An
                    issue an agent files as a follow-up is labelled <code>agent-found</code>.
                </p>
            </section>

            <section className="card">
                <h2>Where the data comes from</h2>
                <p>
                    Each project under Evals is a GitHub repo on the pipeline. Every hour a
                    collector reads it: each agent job and its log becomes a run with its trace,
                    and each agent pull request a work item with the times of its steps. Three LLM
                    judges then score the finished PRs. Everything is stored in{' '}
                    <a href="https://invokedb.com">InvokeDB</a>, and this app reads it from there.
                </p>
                <p>
                    Work shows a copy of the owner’s Project boards kept in InvokeDB, which a
                    pinger on the owner’s Mac mini has read again from GitHub every minute. While
                    its tab is visible, the page refreshes itself every 15 seconds and says how
                    long ago GitHub was read. A visit that finds the copy at least 15 seconds old
                    has it read again in the background; one at least 2 minutes old is read again
                    before it’s shown.
                </p>
                <p>
                    To add a project: <code>node scripts/projects.mjs add &lt;slug&gt; --repo
                    owner/name --workflows a,b</code> (plus its agent PR label and CI, deploy and
                    E2E workflows, if it has them); the next hourly collect backfills it.
                </p>
            </section>

            <section className="card">
                <h2>Signing in</h2>
                <p>
                    Everything but Chat, Library, Admin and a ticket’s chats can be read without
                    an account. Signing in with GitHub is for the owner only; anyone else is turned
                    away and keeps the read-only view. It adds:
                </p>
                <ul>
                    <li>The Chat button and page, the Library and Admin.</li>
                    <li>
                        On Work and on an issue’s ticket page, adding or removing the{' '}
                        <code>agent</code> label while it’s open (“+ agent” or “agent ×”), which
                        hands it to the agents or takes it back.
                    </li>
                    <li>
                        In the chat, filing its draft issues: “Create”, or “Create and Assign
                        Agent”, which also adds <code>agent</code>.
                    </li>
                    <li>
                        On a ticket’s page, “Request changes”, which sends an agent’s open PR back
                        to the agents with the owner’s comment; “Chat about this”; and the list of
                        chats that mention the ticket or filed it.
                    </li>
                    <li>
                        On a stuck ticket’s page, “Reply and retry”, which posts the owner’s reply
                        and takes <code>agent-stuck</code> off so the agents try again, or “I’ll do
                        it myself”, which swaps it for <code>you</code>.
                    </li>
                    <li>
                        On Work, “New project”, which starts the workflow that makes a public repo
                        for the agents, with its board and workflows, and shows its steps.
                    </li>
                </ul>
                <p>Every change to GitHub made from here is written as the owner.</p>
            </section>

            <section className="card">
                <h2>Glossary</h2>
                <p className="card-note">
                    The same definitions show when you hover, focus or tap a term marked with a
                    dotted underline.
                </p>
                {GROUPS.map(g => (
                    <div key={g}>
                        <h3>{g}</h3>
                        <dl className="glossary">
                            {entries(g).map(([key, e]) => (
                                <div key={key} style={{ display: 'contents' }}>
                                    <dt id={key}>{e.term}</dt>
                                    <dd>{e.definition}</dd>
                                </div>
                            ))}
                        </dl>
                    </div>
                ))}
            </section>
        </div>
    );
}
