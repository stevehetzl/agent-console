import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JUDGES } from '../lib/judges.mjs';
import {
    closed_issues,
    closing_time,
    find_ticket,
    is_public_repo,
    project_of_repo,
    run_totals,
    section_href,
    ticket_body,
    ticket_judgments,
    ticket_path,
    ticket_prs,
    ticket_runs,
    ticket_section,
    ticket_sections
} from '../lib/ticket.mjs';

const issue = { kind: 'issue', repo: 'stevehetzl/invoke-db', number: 531, pr: 540, title: 'A' };
const pr_row = { kind: 'pr', repo: 'stevehetzl/invoke-db', number: 540, pr: null, title: 'B' };
const draft = { kind: 'draft', repo: null, number: null, title: 'C' };
const sandbox = { kind: 'issue', repo: 'stevehetzl/pipeline-sandbox', number: 7, title: 'D' };

test('ticket_path: an issue or PR by its repo short name; none for a draft', () => {
    assert.equal(ticket_path(issue), '/boards/invoke-db/531');
    assert.equal(ticket_path(pr_row), '/boards/invoke-db/540');
    assert.equal(ticket_path(draft), null);
    assert.equal(ticket_path({ kind: 'issue', repo: 'a/b', number: null }), null);
});

test('closed_issues: a PR’s page links the issues the copy says it closes, once each', () => {
    const rows = [
        { ...issue, number: 533 },
        issue,
        { ...issue },
        { ...issue, number: 532, pr: 541 },
        { ...issue, number: 534, repo: 'stevehetzl/dash' },
        pr_row,
        draft
    ];
    assert.deepEqual(closed_issues(pr_row, rows), [
        { number: 531, path: '/boards/invoke-db/531' },
        { number: 533, path: '/boards/invoke-db/533' }
    ]);
    assert.deepEqual(closed_issues({ ...pr_row, number: 999 }, rows), []);
    assert.deepEqual(closed_issues(issue, rows), []);
});

const NOW = Date.parse('2026-12-28T17:30:00Z');
const closed = { ...issue, state: 'closed', closed_at: '2026-12-28T15:21:00.000Z' };

test('closing_time: a closed issue says Closed, with its date and time in UTC and its age', () => {
    assert.deepEqual(closing_time(closed, NOW), {
        word: 'Closed',
        iso: '2026-12-28T15:21:00.000Z',
        date: 'Dec 28, 15:21 UTC',
        age: '2 h ago'
    });
});

test('closing_time: a merged PR says Merged, a PR closed without merging says Closed', () => {
    const done = { ...pr_row, closed_at: closed.closed_at };
    assert.equal(closing_time({ ...done, state: 'merged' }, NOW).word, 'Merged');
    assert.equal(closing_time({ ...done, state: 'closed' }, NOW).word, 'Closed');
});

test('closing_time: nothing for an open ticket or without a closing time', () => {
    assert.equal(closing_time({ ...closed, state: 'open' }, NOW), null);
    for (const closed_at of [null, undefined, '', 'soon']) {
        // Never its last update instead
        assert.equal(closing_time({ ...closed, closed_at, updated_at: closed.closed_at }, NOW), null);
    }
});

test('closing_time: the year when it isn’t the current one', () => {
    const old = closing_time({ ...closed, closed_at: '2025-12-28T15:21:00.000Z' }, NOW);
    assert.equal(old.date, 'Dec 28, 2025, 15:21 UTC');
    assert.equal(old.age, null);
    // Last year, yet closed yesterday: the year and the age
    const eve = closing_time(
        { ...closed, closed_at: '2025-12-31T01:00:00.000Z' },
        Date.parse('2026-01-01T12:00:00Z')
    );
    assert.equal(eve.date, 'Dec 31, 2025, 01:00 UTC');
    assert.equal(eve.age, 'yesterday');
});

test('closing_time: the age only while relative_time gives one, never a second date', () => {
    const age = closed_at => closing_time({ ...closed, closed_at }, NOW).age;
    assert.equal(age('2026-12-28T17:29:30Z'), 'just now');
    assert.equal(age('2026-12-28T17:25:00Z'), '5 min ago');
    assert.equal(age('2026-12-27T01:00:00Z'), 'yesterday');
    assert.equal(age('2026-12-26T23:00:00Z'), null);
    assert.equal(age('2026-11-24T12:00:00Z'), null);
});

test('find_ticket: only a row of the stored copy, never the sandbox', () => {
    const rows = [draft, issue, pr_row, sandbox];
    assert.equal(find_ticket(rows, 'invoke-db', '531'), issue);
    assert.equal(find_ticket(rows, 'Invoke-DB', '540'), pr_row);
    assert.equal(find_ticket(rows, 'invoke-db', '999'), null);
    assert.equal(find_ticket(rows, 'dash', '531'), null);
    assert.equal(find_ticket(rows, 'pipeline-sandbox', '7'), null);
    for (const bad of ['531abc', '0', '-1', '', '1e3', '0531']) assert.equal(find_ticket(rows, 'invoke-db', bad), null);
    assert.equal(find_ticket(rows, '', '531'), null);
});

test('project_of_repo: by repo in any case, never the sandbox', () => {
    const ps = [
        { project: 'invokedb', repo: 'stevehetzl/invoke-db' },
        { project: 'replay', repo: 'stevehetzl/pipeline-sandbox' }
    ];
    assert.equal(project_of_repo(ps, 'StevehetzL/invoke-db')?.project, 'invokedb');
    assert.equal(project_of_repo(ps, 'stevehetzl/pipeline-sandbox'), null);
    assert.equal(project_of_repo(ps, 'stevehetzl/dash'), null);
    assert.equal(project_of_repo(ps, null), null);
});

test('ticket_prs: an issue has its board PR and every work item naming it; a PR itself', () => {
    const items = [
        { issue: 531, pr: 535 },
        { issue: 531, pr: 540 },
        { issue: 12, pr: 13 }
    ];
    assert.deepEqual(ticket_prs(issue, items), [535, 540]);
    assert.deepEqual(ticket_prs({ ...issue, pr: null }, []), []);
    assert.deepEqual(ticket_prs(pr_row, items), [540]);
});

test('ticket_runs: runs naming the issue or its PRs, oldest first; a PR only its own', () => {
    const runs = [
        { run_id: 'c', issue: null, pr: 540, started_at: '2026-12-03T00:00:00.000Z' },
        { run_id: 'a', issue: 531, pr: null, started_at: '2026-12-01T00:00:00.000Z' },
        { run_id: 'b', issue: null, pr: 535, started_at: '2026-12-02T00:00:00.000Z' },
        { run_id: 'x', issue: 12, pr: 13, started_at: '2026-12-01T00:00:00.000Z' }
    ];
    assert.deepEqual(
        ticket_runs(issue, runs, [535, 540]).map(r => r.run_id),
        ['a', 'b', 'c']
    );
    assert.deepEqual(
        ticket_runs(pr_row, runs, [540]).map(r => r.run_id),
        ['c']
    );
    assert.deepEqual(ticket_runs(issue, [], [540]), []);
});

test('run_totals: count and summed cost, null when none reported one', () => {
    assert.deepEqual(run_totals([{ cost_usd: 0.5 }, { cost_usd: null }, { cost_usd: 1.25 }]), {
        count: 3,
        cost_usd: 1.75
    });
    assert.deepEqual(run_totals([{ cost_usd: null }]), { count: 1, cost_usd: null });
    assert.deepEqual(run_totals([]), { count: 0, cost_usd: null });
});

test('ticket_judgments: current versions of its PRs only, newest PR first, judges in order', () => {
    const v = Object.fromEntries(JUDGES.map(j => [j.judge, j.version]));
    const row = (pr, judge, passed, extra = {}) => ({
        pr,
        judge,
        judge_version: v[judge],
        passed,
        score: passed,
        reasoning: `${judge} on ${pr}`,
        details: null,
        ...extra
    });
    const results = [
        row(535, 'quality', 0),
        row(540, 'quality', 1),
        row(540, 'scope', 1),
        row(540, 'done_when', null),
        row(540, 'scope', 1, { judge_version: v.scope + 100 }),
        row(13, 'scope', 1),
        row(540, 'scope', 1, { replay_label: 'v1', case_id: 'x' })
    ];
    const got = ticket_judgments(results, [535, 540]);
    assert.deepEqual(
        got.map(j => [j.pr, j.judge, j.kind]),
        [
            [540, 'scope', 'passed'],
            [540, 'done_when', 'none'],
            [540, 'quality', 'passed'],
            [535, 'quality', 'failed']
        ]
    );
    assert.equal(got[0].label, JUDGES.find(j => j.judge === 'scope').label);
    assert.deepEqual(ticket_judgments(results, []), []);
});

test('a private repo’s body is never shown', () => {
    const body = { body: 'secret plans' };
    assert.deepEqual(ticket_body({ private: true, visibility: 'private' }, body), { ok: false, reason: 'private' });
    assert.deepEqual(ticket_body({ private: false, visibility: 'internal' }, body), {
        ok: false,
        reason: 'private'
    });
    // An answer that doesn't say counts as private
    assert.deepEqual(ticket_body({}, body), { ok: false, reason: 'private' });
    assert.deepEqual(ticket_body(null, body), { ok: false, reason: 'private' });
    assert.equal(is_public_repo({ private: 'false' }), false);
    assert.equal(is_public_repo({ private: false, visibility: 'public' }), true);
    assert.equal(is_public_repo({ private: false }), true);
});

test('a public repo’s body shows, empty as empty', () => {
    const pub = { private: false, visibility: 'public' };
    assert.deepEqual(ticket_body(pub, { body: '## Done when\n- [ ] x' }), {
        ok: true,
        body: '## Done when\n- [ ] x'
    });
    assert.deepEqual(ticket_body(pub, { body: null }), { ok: true, body: '' });
    assert.deepEqual(ticket_body(pub, null), { ok: false, reason: 'error' });
});

const tabs_of = has => ticket_sections(has).map(s => s.tab);

test('ticket_sections: in order; Runs and Judges for a project, Chats for the owner with a bridge', () => {
    assert.deepEqual(tabs_of({ project: true, chats: true }), ['ticket', 'changes', 'runs', 'judges', 'chats']);
    assert.deepEqual(tabs_of({ project: true, chats: false }), ['ticket', 'changes', 'runs', 'judges']);
    assert.deepEqual(tabs_of({ project: false, chats: true }), ['ticket', 'changes', 'chats']);
    assert.deepEqual(tabs_of({ project: false, chats: false }), ['ticket', 'changes']);
});

test('ticket_sections: with the projects unreadable, Runs and Judges stay listed and open', () => {
    const has = { project: false, unreadable: true, chats: false };
    assert.deepEqual(tabs_of(has), ['ticket', 'changes', 'runs', 'judges']);
    for (const tab of ['runs', 'judges']) assert.equal(ticket_section(tab, ticket_sections(has)), tab);
});

test('ticket_section: the URL’s tab, else the Ticket', () => {
    const all = ticket_sections({ project: true, chats: true });
    for (const tab of ['ticket', 'changes', 'runs', 'judges', 'chats']) assert.equal(ticket_section(tab, all), tab);
    for (const unknown of [undefined, null, '', 'Runs', 'context', []]) {
        assert.equal(ticket_section(unknown, all), 'ticket');
    }
    assert.equal(ticket_section(['runs', 'chats'], all), 'runs');
    // One this viewer doesn't have
    const signed_out = ticket_sections({ project: false, chats: false });
    for (const tab of ['chats', 'runs', 'judges']) assert.equal(ticket_section(tab, signed_out), 'ticket');
});

test('section_href: the Ticket’s is the page itself', () => {
    assert.equal(section_href('/boards/invoke-db/531', 'ticket'), '/boards/invoke-db/531');
    assert.equal(section_href('/boards/invoke-db/531', 'runs'), '/boards/invoke-db/531?tab=runs');
});
