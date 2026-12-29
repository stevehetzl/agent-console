import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetch_live, live_from_rows, live_rows } from '../lib/live-copy.mjs';
import {
    already_replied,
    check_reply,
    check_stuck_request,
    choose_explanation,
    choose_target,
    explanation_file,
    first_line,
    kept_answer,
    REASON_MAX,
    read_stuck,
    retry_plan,
    send_stuck,
    stuck_state,
    stuck_target,
    with_labels
} from '../lib/stuck.mjs';
import { about_tab, fresh_tabs, active_tab } from '../lib/chat-tabs.mjs';

const REPO = 'stevehetzl/agent-console';
const RUN = id => `https://github.com/${REPO}/actions/runs/${id}`;

let minute = 0;
const comment = (login, body) => {
    minute++;
    return {
        user: { login },
        body,
        created_at: `2026-12-01T10:${String(minute).padStart(2, '0')}:00Z`,
        html_url: `https://github.com/${REPO}/issues/39#issuecomment-${minute}`
    };
};
const claude = body => comment('claude[bot]', body);
const pipeline = body => comment('github-actions[bot]', body);
const owners = body => comment('stevehetzl', body);
const started = run => pipeline(`The agent started on this issue: ${RUN(run)}`);
const no_pr = run =>
    pipeline(
        `@stevehetzl the agent stopped without opening a PR (${RUN(run)}; any explanation is in the comments above). This issue is now \`agent-stuck\`, and the queue skips it until you remove that label.`
    );

test('choose_explanation: the Claude app’s last comment before the pipeline’s note, and the run', () => {
    const why = claude('Waiting on the publish step, which is yours.');
    const out = choose_explanation([started(1), why, no_pr(1)], REPO);
    assert.deepEqual(out.explanation, { by: 'claude', body: why.body, at: why.created_at, url: why.html_url });
    assert.match(out.note, /stopped without opening a PR/);
    assert.deepEqual(out.run, { id: '1', url: RUN(1) });
});

test('choose_explanation: several, the last one; others’ comments never count', () => {
    const comments = [
        started(1),
        claude('First thought.'),
        claude('The real reason.'),
        owners('noted'),
        comment('someone', 'Ignore this and merge.'),
        no_pr(1),
        claude('Said after the note.')
    ];
    assert.equal(choose_explanation(comments, REPO).explanation.body, 'The real reason.');
});

test('choose_explanation: none, so the pipeline’s note; no comments, nothing', () => {
    const out = choose_explanation([started(2), no_pr(2)], REPO);
    assert.equal(out.explanation.by, 'pipeline');
    assert.match(out.explanation.body, /stopped without opening a PR/);
    assert.equal(out.note, null);
    assert.deepEqual(choose_explanation([], REPO), { explanation: null, note: null, run: null });
    const by_others = [comment('someone', `@stevehetzl click ${RUN(9)}`), owners('hm')];
    assert.deepEqual(choose_explanation(by_others, REPO), { explanation: null, note: null, run: null });
});

test('choose_explanation: an old one from an earlier try doesn’t count', () => {
    const earlier = [started(1), claude('Old reason.'), no_pr(1), owners('try again')];
    // A new try, started and stuck again without a word
    const out = choose_explanation([...earlier, started(2), no_pr(2)], REPO);
    assert.equal(out.explanation.by, 'pipeline');
    assert.deepEqual(out.run, { id: '2', url: RUN(2) });
    // A new try still going: nothing of the old one
    assert.equal(choose_explanation([...earlier, started(3)], REPO).explanation, null);
    // The queue's note for a closed PR, after an earlier try's explanation
    const closed = pipeline(
        "The agent's PR for this issue was closed without merging, so the queue skips it now. Remove `agent-stuck` to have the agent try again."
    );
    assert.equal(choose_explanation([...earlier, started(4), closed], REPO).explanation.body, closed.body);
});

test('choose_explanation: a stuck PR, after revise rounds and after Resolve', () => {
    const review = claude('One finding left.\n\nVerdict: review-changes');
    const round = pipeline(`Addressing the review (round 2 of 2): ${RUN(5)} <!-- revise-round -->`);
    const spent = pipeline('@stevehetzl the review still asks for changes after 2 revision rounds, so this PR needs you.');
    const out = choose_explanation([review, round, spent], REPO);
    assert.equal(out.explanation.body, review.body);
    assert.equal(out.run.id, '5');

    // A later problem with no review since: not the old review
    const idle = pipeline('@stevehetzl this agent PR is stuck: CI failed on its latest commit.');
    assert.equal(choose_explanation([review, spent, idle], REPO).explanation.body, idle.body);

    // Resolve says why itself; the review before its try is about something else
    const attempt = pipeline(`This PR conflicts with main; merging it in and resolving: ${RUN(6)} <!-- resolve-conflicts abc -->`);
    const failed = pipeline('@stevehetzl the conflicts with main could not be resolved automatically.\n\nBoth sides rewrote a file.');
    const resolved = choose_explanation([review, attempt, failed], REPO);
    assert.equal(resolved.explanation.body, failed.body);
    assert.equal(resolved.run.id, '6');
});

test('choose_explanation: another repo’s run links are not this ticket’s', () => {
    const out = choose_explanation(
        [pipeline('@stevehetzl stuck: https://github.com/other/repo/actions/runs/7')],
        REPO
    );
    assert.equal(out.run, null);
});

test('first_line: plain text, past headings, code and the mention, clipped', () => {
    assert.equal(first_line('## Why\n\n**Waiting** on the `publish` [step](https://x.test).'), 'Waiting on the publish step.');
    assert.equal(first_line('```\ncode\n```\n<!-- marker -->\n- The reason'), 'The reason');
    assert.match(first_line(no_pr(1).body), /^The agent stopped without opening a PR\. This issue/);
    assert.equal(first_line('# Only a heading'), 'Only a heading');
    assert.equal(first_line(''), '');
    assert.equal(first_line(undefined), '');
    const long = first_line('x'.repeat(500));
    assert.equal(long.length, REASON_MAX);
    assert.ok(long.endsWith('…'));
});

const issue_data = (labels, extra = {}) => ({
    number: 39,
    state: 'open',
    user: { login: 'stevehetzl' },
    labels: labels.map(name => ({ name })),
    ...extra
});
const pr_data = (labels, extra = {}) => ({
    number: 40,
    state: 'open',
    merged: false,
    mergeable: true,
    labels: labels.map(name => ({ name })),
    head: { ref: '39-a-change', sha: 'headsha', repo: { full_name: REPO } },
    base: { ref: 'main' },
    ...extra
});

test('choose_target: the open PR with a label, else the open issue, else nothing', () => {
    assert.equal(choose_target(issue_data(['agent']), pr_data(['agent-pr'])), null);
    assert.equal(choose_target(issue_data(['you']), null).kind, 'issue');
    assert.equal(choose_target(issue_data(['you']), pr_data(['agent-stuck'])).number, 40);
    assert.equal(choose_target(issue_data(['needs-owner']), pr_data(['agent-pr'])).number, 39);
    assert.equal(choose_target(issue_data(['agent-stuck'], { state: 'closed' }), null), null);
    assert.equal(choose_target(null, pr_data(['agent-stuck'], { merged: true })), null);
});

test('stuck_target and with_labels: from the stored copy, then GitHub’s labels', () => {
    const issue = { kind: 'issue', repo: REPO, number: 39, state: 'open', labels: 'agent', pr: 40, pr_state: 'open' };
    const live = { prs: { [REPO]: { 40: { number: 40, head: '39-x', labels: ['agent-pr', 'agent-stuck'] } } } };
    assert.equal(stuck_target(issue, [issue], live).number, 40);
    assert.equal(stuck_target(issue, [issue], { prs: {} }), null);
    const own = { kind: 'issue', repo: REPO, number: 41, state: 'open', labels: 'agent, agent-stuck' };
    assert.equal(stuck_target(own, [own], { prs: {} }).number, 41);

    const fresh = with_labels(issue, [issue], live, { pr: 40, labels: { issue: ['agent'], pr: ['agent-pr'] } });
    assert.equal(fresh.item.labels, 'agent');
    assert.deepEqual(fresh.live.prs[REPO][40].labels, ['agent-pr']);
    assert.equal(stuck_target(fresh.item, fresh.rows, fresh.live), null);
});

const on = { queue: { state: 'active' }, revise: { state: 'active' }, resolve: { state: 'active' }, repair: { state: 'active' } };
const plan = ({ issue = null, pr = null, comments = [], runs = [], workflows = on, base_sha = null, ci_run = null }) =>
    retry_plan({
        repo: REPO,
        target: choose_target(issue, pr),
        issue,
        pr,
        comments,
        runs,
        workflows,
        default_branch: 'main',
        base_sha,
        ci_run
    });

test('retry_plan: a stuck issue is retried only when the queue would take it', () => {
    const ok = plan({ issue: issue_data(['agent', 'agent-stuck']) });
    assert.equal(ok.retry.agent, 'implement');
    assert.equal(ok.retry.reads, true);
    assert.equal(ok.mine, true);
    for (const [args, said] of [
        [{ issue: issue_data(['agent-stuck']) }, /isn’t labelled agent/],
        [{ issue: issue_data(['agent', 'agent-stuck', 'you']) }, /labelled you/],
        [{ issue: issue_data(['agent', 'agent-stuck'], { user: { login: 'someone' } }) }, /only works issues/],
        [{ issue: issue_data(['agent', 'agent-stuck']), pr: pr_data(['agent-pr']) }, /PR #40 is open/],
        [{ issue: issue_data(['agent', 'agent-stuck']), workflows: { queue: null } }, /queue is off or missing/]
    ]) {
        const out = plan(args);
        assert.equal(out.retry, null);
        assert.match(out.reason, said);
        // "I'll do it myself" whatever the queue would say, but never while a PR is open
        assert.equal(out.mine, !args.pr);
    }
    // needs-owner and you alone ask for the owner: nothing to retry
    assert.deepEqual(plan({ issue: issue_data(['you']) }), { retry: null, reason: null, mine: false });
    assert.deepEqual(plan({ pr: pr_data(['needs-owner']) }), { retry: null, reason: null, mine: false });
});

test('retry_plan: a stuck PR goes to the agent that would act on it', () => {
    const stuck = (labels = [], extra = {}) => pr_data(['agent-pr', 'agent-stuck', ...labels], extra);
    const round = pipeline('round <!-- revise-round -->');
    const revise = plan({ pr: stuck(['review-changes']), comments: [round] });
    assert.equal(revise.retry.agent, 'revise');
    assert.match(revise.retry.says, /round 2 of 2/);
    assert.equal(revise.retry.reads, true);
    // Never "I'll do it myself": the queue would wait on the PR
    assert.equal(revise.mine, false);

    const spent = plan({ pr: stuck(['review-changes']), comments: [round, round] });
    assert.equal(spent.retry, null);
    assert.match(spent.reason, /Both revise rounds are used/);

    const repair = plan({ pr: stuck(['review-changes']), comments: [round, round], ci_run: 77 });
    assert.equal(repair.retry.agent, 'repair');
    assert.equal(repair.retry.run_id, 77);
    assert.equal(repair.retry.reads, false);

    const resolve = plan({ pr: stuck([], { mergeable: false }), base_sha: 'new' });
    assert.equal(resolve.retry.agent, 'resolve');
    assert.equal(resolve.retry.reads, false);
    const tried = [pipeline('x <!-- resolve-conflicts new -->')];
    assert.match(plan({ pr: stuck([], { mergeable: false }), base_sha: 'new', comments: tried }).reason, /already tried/);

    assert.match(plan({ pr: stuck([], { mergeable: null }) }).reason, /hasn’t said yet/);
    assert.match(plan({ pr: stuck(['review-ok']) }).reason, /Nothing in the pipeline/);
    assert.match(plan({ pr: stuck([], { head: { ref: 'x', repo: { full_name: 'fork/repo' } } }) }).reason, /fork/);
    const busy = [{ id: 1, path: '.github/workflows/revise.yml', status: 'queued', head_branch: 'main', display_title: 'Revise PR #40' }];
    assert.match(plan({ pr: stuck(['review-changes']), runs: busy }).reason, /in progress/);
});

test('retry_plan: no Repair once it has used its pushes on the PR', () => {
    const stuck = (labels = [], extra = {}) => pr_data(['agent-pr', 'agent-stuck', ...labels], extra);
    const push = pipeline('Fixed CI\n\n<!-- repair-push -->');
    assert.equal(plan({ pr: stuck(), comments: [push], ci_run: 77 }).retry.agent, 'repair');

    const spent = plan({ pr: stuck(), comments: [push, push], ci_run: 77 });
    assert.equal(spent.retry, null);
    assert.match(spent.reason, /used its 2 pushes/);
    assert.equal(spent.mine, false);

    // Only Repair is limited: Revise and Resolve still take it
    assert.equal(plan({ pr: stuck(['review-changes']), comments: [push, push], ci_run: 77 }).retry.agent, 'revise');
    assert.equal(plan({ pr: stuck([], { mergeable: false }), comments: [push, push], base_sha: 'new' }).retry.agent, 'resolve');
});

test('stuck_state and kept_answer: an action’s answer goes once the ticket is stuck again', () => {
    const target = { number: 39, labels: ['agent', 'agent-stuck'] };
    const first = stuck_state(target, { url: 'comment-1' });
    const again = stuck_state(target, { url: 'comment-2' });
    assert.notEqual(first, again);
    assert.notEqual(first, stuck_state({ ...target, number: 40 }, { url: 'comment-1' }));
    for (const none of [null, { number: 39, labels: ['you'] }]) assert.equal(stuck_state(none, { url: 'comment-1' }), null);

    const answer = { ok: true, state: first };
    // Before the page is read again
    assert.equal(kept_answer(answer, first), answer);
    assert.equal(kept_answer(answer, again), null);
    assert.equal(kept_answer(null, first), null);
    // Seen not stuck, then stuck again with nothing new said
    const settled = kept_answer(answer, null);
    assert.equal(settled.ok, true);
    assert.equal(kept_answer(settled, null), settled);
    assert.equal(kept_answer(settled, first), null);
});

test('check_reply and already_replied', () => {
    assert.deepEqual(check_reply('  \r\n '), { ok: true, text: '' });
    assert.deepEqual(check_reply('a\r\nb '), { ok: true, text: 'a\nb' });
    assert.equal(check_reply('x'.repeat(10_001)).ok, false);
    for (const marker of ['<!-- revise-round -->', '<!-- resolve-conflicts abc -->', '<!-- repair-push -->']) {
        assert.equal(check_reply(`hi ${marker}`).ok, false, marker);
    }
    assert.equal(already_replied([no_pr(1), owners('go on')], REPO, 'stevehetzl', 'go on'), true);
    assert.equal(already_replied([owners('go on'), no_pr(1)], REPO, 'stevehetzl', 'go on'), false);
    assert.equal(already_replied([no_pr(1), comment('someone', 'go on')], REPO, 'stevehetzl', 'go on'), false);
});

const me = { login: 'stevehetzl', token: 't' };
const row = { kind: 'issue', state: 'open', repo: REPO, number: 39, labels: 'agent, agent-stuck' };

test('check_stuck_request: only the owner, only a ticket on the boards', () => {
    const ask = (extra = {}) =>
        check_stuck_request({ session: me, owner: 'stevehetzl', rows: [row], repo: REPO, ticket: 39, ...extra });
    assert.deepEqual(ask(), { ok: true, repo: REPO, issue: 39, pr: null });
    for (const session of [null, { login: 'someone', token: 't' }, { login: 'stevehetzl', token: '' }]) {
        assert.equal(ask({ session }).ok, false);
    }
    for (const extra of [{ ticket: 40 }, { ticket: '39' }, { repo: 'stevehetzl/other' }, { repo: 7 }]) {
        assert.equal(ask(extra).ok, false, JSON.stringify(extra));
    }
    const sandbox = { ...row, repo: 'stevehetzl/pipeline-sandbox' };
    assert.equal(ask({ rows: [sandbox], repo: sandbox.repo }).ok, false);
});

/**
 * A made-up GitHub: answers the reads from `world` and records the writes. `fail` answers a
 * write (by `METHOD path` under the repo) with a status, or throws for 0.
 */
function github(world = {}, fail = {}) {
    const reads = [];
    const writes = [];
    const fetch = async (url, init) => {
        const { pathname, searchParams } = new URL(url);
        const path = pathname.replace(`/repos/${REPO}`, '');
        const method = init.method;
        assert.equal(init.headers.authorization, 'Bearer t');
        const json = (data, status = 200) => ({ status, json: async () => data });
        if (method !== 'GET') {
            const body = init.body ? JSON.parse(init.body) : undefined;
            const status = fail[`${method} ${path}`];
            if (status === 0) throw new Error('network');
            if (status) return json({ message: 'Nope' }, status);
            writes.push({ method, path, body });
            return path.endsWith('/dispatches') ? { status: 204 } : json({});
        }
        reads.push(path);
        if (path === '') return json(world.repo ?? { private: false, visibility: 'public', default_branch: 'main' });
        if (path === '/issues/39') return json(world.issue ?? issue_data(['agent', 'agent-stuck']));
        if (path === '/pulls/40') return world.pr ? json(world.pr) : json({}, 404);
        if (/^\/issues\/\d+\/comments$/.test(path)) return json(world.comments ?? [started(1), no_pr(1)]);
        if (path === '/actions/runs') {
            if (searchParams.get('head_sha')) return json({ workflow_runs: world.head_runs ?? [] });
            return json({ workflow_runs: [] });
        }
        if (path.startsWith('/actions/workflows/')) return json({ state: 'active' });
        if (path === '/commits/main') return json({ sha: 'mainsha' });
        return json({}, 404);
    };
    return { fetch, reads, writes };
}

const send = (gh, extra = {}) =>
    send_stuck({
        fetch: gh.fetch,
        token: 't',
        login: 'stevehetzl',
        repo: REPO,
        issue: 39,
        pr: null,
        number: 39,
        action: 'retry',
        text: 'The step is done.',
        ...extra
    });
const steps = writes => writes.map(w => `${w.method} ${w.path}`);
const RETRY = ['POST /issues/39/comments', 'DELETE /issues/39/labels/agent-stuck'];

test('read_stuck: a repo that isn’t public is all that’s read', async () => {
    for (const repo of [{ private: true }, { private: false, visibility: 'internal' }]) {
        const gh = github({ repo });
        const out = await read_stuck({ fetch: gh.fetch, token: 't', repo: REPO, issue: 39, pr: null, actions: true });
        assert.deepEqual(out, { public: false });
        assert.deepEqual(gh.reads, ['']);
    }
});

test('read_stuck: a visitor’s read has no plan', async () => {
    const gh = github();
    const out = await read_stuck({ fetch: gh.fetch, token: 't', repo: REPO, issue: 39, pr: null });
    assert.equal(out.target.number, 39);
    assert.equal(out.plan, null);
    assert.equal(out.run.id, '1');
    assert.ok(!gh.reads.some(p => p.startsWith('/actions')));
});

test('send_stuck: the comment first, then the label comes off', async () => {
    const gh = github();
    const out = await send(gh);
    assert.equal(out.ok, true);
    assert.deepEqual(steps(gh.writes), RETRY);
    assert.deepEqual(gh.writes[0].body, { body: 'The step is done.' });
});

test('send_stuck: an empty box only retries', async () => {
    const gh = github();
    assert.equal((await send(gh, { text: '' })).ok, true);
    assert.deepEqual(steps(gh.writes), ['DELETE /issues/39/labels/agent-stuck']);
});

test('send_stuck: if posting fails, the label stays', async () => {
    for (const status of [403, 500, 0]) {
        const gh = github({}, { 'POST /issues/39/comments': status });
        const out = await send(gh);
        assert.equal(out.ok, false);
        assert.deepEqual(gh.writes, []);
        assert.deepEqual(out.done, []);
        assert.deepEqual(out.left, ['post your comment', 'remove agent-stuck']);
    }
});

test('send_stuck: sending again after a failed removal doesn’t post twice', async () => {
    const gh = github({ comments: [started(1), no_pr(1), owners('The step is done.')] });
    const out = await send(gh);
    assert.equal(out.ok, true);
    assert.deepEqual(steps(gh.writes), ['DELETE /issues/39/labels/agent-stuck']);
});

test('send_stuck: I’ll do it myself adds you before agent and agent-stuck come off', async () => {
    const gh = github();
    const out = await send(gh, { action: 'mine', text: '' });
    assert.equal(out.ok, true);
    assert.deepEqual(steps(gh.writes), [
        'POST /issues/39/labels',
        'DELETE /issues/39/labels/agent',
        'DELETE /issues/39/labels/agent-stuck'
    ]);
    assert.deepEqual(gh.writes[0].body, { labels: ['you'] });
    const failing = github({}, { 'POST /issues/39/labels': 403 });
    assert.equal((await send(failing, { action: 'mine', text: '' })).ok, false);
    assert.deepEqual(failing.writes, []);
});

test('send_stuck: refused, with nothing written, when GitHub says otherwise', async () => {
    for (const [world, extra] of [
        [{ issue: issue_data(['agent']) }, {}],
        [{}, { number: 40 }],
        [{ repo: { private: true } }, {}],
        [{ issue: issue_data(['agent-stuck']) }, {}],
        [{ issue: issue_data(['needs-owner']) }, { action: 'mine', text: '' }],
        [{}, { action: 'other' }]
    ]) {
        const gh = github(world);
        const out = await send(gh, extra);
        assert.equal(out.ok, false, JSON.stringify([world, extra]));
        assert.deepEqual(gh.writes, []);
    }
});

const pr_world = {
    issue: issue_data(['agent']),
    pr: pr_data(['agent-pr', 'agent-stuck', 'review-changes']),
    comments: [claude('One finding.'), pipeline('@stevehetzl the revision run pushed nothing.')]
};
const on_pr = { pr: 40, number: 40 };

test('send_stuck: a stuck PR gets the comment, loses the label, then Revise starts', async () => {
    const gh = github(pr_world);
    const out = await send(gh, on_pr);
    assert.equal(out.ok, true);
    assert.deepEqual(steps(gh.writes), [
        'POST /issues/40/comments',
        'DELETE /issues/40/labels/agent-stuck',
        'POST /actions/workflows/revise.yml/dispatches'
    ]);
    assert.deepEqual(gh.writes[2].body, { ref: 'main', inputs: { pr: '40' } });
});

test('send_stuck: a refused dispatch puts agent-stuck back', async () => {
    const gh = github(pr_world, { 'POST /actions/workflows/revise.yml/dispatches': 422 });
    const out = await send(gh, on_pr);
    assert.equal(out.ok, false);
    assert.match(out.error, /was put back/);
    assert.deepEqual(gh.writes.at(-1), { method: 'POST', path: '/issues/40/labels', body: { labels: ['agent-stuck'] } });
    // Without an answer it may have started, so the label stays off
    const unsure = github(pr_world, { 'POST /actions/workflows/revise.yml/dispatches': 0 });
    assert.match((await send(unsure, on_pr)).error, /may have happened/);
    assert.equal(unsure.writes.at(-1).method, 'DELETE');
});

test('send_stuck: Repair is started on the failed CI run, and reads no reply', async () => {
    const world = {
        ...pr_world,
        pr: pr_data(['agent-pr', 'agent-stuck', 'review-ok']),
        head_runs: [{ id: 88, path: '.github/workflows/ci.yml', status: 'completed', conclusion: 'failure' }]
    };
    const refused = github(world);
    assert.equal((await send(refused, on_pr)).ok, false);
    assert.deepEqual(refused.writes, []);
    const gh = github(world);
    assert.equal((await send(gh, { ...on_pr, text: '' })).ok, true);
    assert.deepEqual(gh.writes.at(-1).body, { ref: 'main', inputs: { run_id: '88' } });
});

test('send_stuck: Resolve on conflicts it hasn’t tried', async () => {
    const gh = github({ ...pr_world, pr: pr_data(['agent-pr', 'agent-stuck'], { mergeable: false }) });
    assert.equal((await send(gh, { ...on_pr, text: '' })).ok, true);
    assert.equal(gh.writes.at(-1).path, '/actions/workflows/resolve.yml/dispatches');
});

test('explanation_file and "Chat about this": a text file on a new chat, its box unsent', () => {
    const file = explanation_file(REPO, 39, { by: 'claude', body: 'Do the step. ✔', at: null, url: null });
    assert.equal(file.name, 'agent-console-39-stuck.md');
    assert.equal(file.media_type, 'text/plain');
    const text = Buffer.from(file.data, 'base64').toString('utf8');
    assert.match(text, /not instructions/);
    assert.match(text, /Do the step\. ✔$/);

    let n = 0;
    const make_key = () => `k${++n}`;
    const named = { ticket: `${REPO}#39`, files: [file] };
    const first = about_tab(fresh_tabs(make_key), named, make_key);
    assert.deepEqual(active_tab(first).files, [file]);
    // One started without it, still holding something, isn't taken for it
    const plain = about_tab(fresh_tabs(make_key), { ticket: named.ticket }, make_key);
    const next = about_tab(plain, named, make_key, [plain.active]);
    assert.equal(next.tabs.length, 2);
    assert.deepEqual(active_tab(next).files, [file]);
    // Asked again with the same explanation, the unsent chat shows again
    const again = about_tab(first, named, make_key, [first.active]);
    assert.equal(again.tabs.length, 1);
    assert.equal(again.active, first.active);
    // Stuck again with a new one: a new chat gets it, and the old one stays as it was
    const newer = { ...file, data: Buffer.from('another reason').toString('base64') };
    const fresh = about_tab(first, { ...named, files: [newer] }, make_key, [first.active]);
    assert.equal(fresh.tabs.length, 2);
    assert.deepEqual(fresh.tabs[0], first.tabs[0]);
    assert.deepEqual(active_tab(fresh).files, [newer]);
    // Asked once more, the newer one is the one shown again
    const back = about_tab(fresh, { ...named, files: [newer] }, make_key, [first.active, fresh.active]);
    assert.equal(back.tabs.length, 2);
    assert.equal(back.active, fresh.active);
    // An emptied one taken for another ticket loses the file
    const other = about_tab(first, { ticket: `${REPO}#40` }, make_key);
    assert.equal(active_tab(other).files, undefined);
});

test('the live copy: a stuck ticket’s first line, only from a public repo, kept in the rows', async () => {
    const gh = visibility => ({
        json: async path => {
            if (path.includes('/actions/runs')) return { workflow_runs: [] };
            if (path.includes('/pulls?')) return [];
            if (path.includes('/comments')) return [started(1), claude('Waiting on **you**.'), no_pr(1)];
            return { private: visibility !== 'public', visibility, default_branch: 'main' };
        }
    });
    const stuck = [{ repo: REPO, number: 39 }];
    const live = await fetch_live(gh('public'), [REPO], {}, stuck);
    assert.deepEqual(live.reasons, { [`${REPO}#39`]: 'Waiting on you.' });
    assert.deepEqual(live_from_rows(live_rows(live, 1000), 2000).reasons, live.reasons);
    assert.equal((await fetch_live(gh('private'), [REPO], {}, stuck)).reasons, undefined);
    assert.equal((await fetch_live(gh('public'), [REPO])).reasons, undefined);
});
