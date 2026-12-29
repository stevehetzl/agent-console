// #424: Switchboard's model scorecards. The files here are made up, in the shape its
// `npm run eval` writes.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { current_tab, picker_href } from '../lib/evals-nav.mjs';
import { retire_rows } from '../lib/retire.mjs';
import { TABLES } from '../lib/schema.mjs';
import {
    PARTS,
    scorecard_errors,
    scorecard_rows,
    scorecard_versions,
    store_scorecard
} from '../lib/scorecards.mjs';

const SHA = 'a'.repeat(40);

/** A ticket with every part right, but for `wrong`: { part: got }. */
function ticket(id, { hard = false, wrong = {} } = {}) {
    const marks = Object.fromEntries(
        PARTS.map(({ key }) => {
            const facts = key === 'must' || key === 'mustNot';
            const expected = facts ? ['a fact'] : 'x';
            const right = { ok: true, expected, got: facts ? [] : 'x' };
            return [key, key in wrong ? { ok: false, expected, got: wrong[key] } : right];
        })
    );
    return { id, hard, passed: !Object.keys(wrong).length, marks, ms: 1200, reply: 'Hello.' };
}

/** The summary Switchboard would write of these tickets. */
function summary(tickets, medianMs = 1200) {
    const count = oks => ({
        right: oks.filter(ok => ok === true).length,
        of: oks.filter(ok => ok !== null).length
    });
    return {
        passed: count(tickets.map(t => t.passed)),
        plain: count(tickets.filter(t => !t.hard).map(t => t.passed)),
        hard: count(tickets.filter(t => t.hard).map(t => t.passed)),
        parts: Object.fromEntries(
            PARTS.map(({ key }) => [key, count(tickets.map(t => t.marks[key].ok))])
        ),
        medianMs
    };
}

function file({ version = 1, model = 'small-model', side = 'cloud', at, tickets, ...rest } = {}) {
    const list = tickets ?? [
        ticket('plain-one'),
        ticket('hard-one', { hard: true, wrong: { category: 'other', must: ['the date'] } })
    ];
    return {
        set: { version, tickets: 2, today: '2030-03-15' },
        commit: SHA,
        dirty: false,
        side,
        model,
        startedAt: at ?? '2026-12-29T10:00:00.000Z',
        limit: null,
        maxUsd: 0.25,
        stopped: null,
        totals: { tokensIn: 900, tokensOut: 120, costUsd: 0.0012 },
        summary: summary(list),
        tickets: list,
        ...rest
    };
}

/** A fake InvokeDB with `eq` filters; `fail` names a table whose insert fails. */
function fake_db(tables = {}, { fail = null } = {}) {
    const rows = table => (tables[table] ??= []);
    let next = 0;
    return {
        tables,
        query_all: async (table, { filters = [] } = {}) =>
            rows(table)
                .filter(r => filters.every(f => r[f.column] === f.value))
                .map(r => ({ ...r })),
        insert: async (table, added) => {
            if (table === fail) throw new Error('HTTP 503');
            rows(table).push(...added.map(r => ({ _id: `${table}${++next}`, ...r })));
        },
        update: async (table, changed) => {
            for (const c of changed) Object.assign(rows(table).find(r => r._id === c._id), c);
        }
    };
}

const view = db =>
    scorecard_versions(db.tables.scorecards ?? [], db.tables.scorecard_misses ?? []);

test('a good file becomes a scorecard row and a row for each ticket it missed', () => {
    const { card, misses } = scorecard_rows(file());
    assert.equal(card.project, 'switchboard');
    assert.equal(card.scorecard_id, 'v1:cloud:small-model:2026-12-29T10:00:00.000Z');
    assert.deepEqual(
        [card.set_version, card.commit, card.side, card.model, card.ran_at, card.dirty],
        [1, SHA, 'cloud', 'small-model', '2026-12-29T10:00:00.000Z', 0]
    );
    assert.deepEqual(
        [card.passed, card.tickets, card.median_ms, card.tokens_in, card.tokens_out, card.cost_usd],
        [1, 2, 1200, 900, 120, 0.0012]
    );
    assert.deepEqual(JSON.parse(card.parts).category, [1, 2]);
    assert.deepEqual(JSON.parse(card.parts).policy, [2, 2]);
    assert.equal(misses.length, 1);
    assert.equal(misses[0].ticket, 'hard-one');
    assert.equal(misses[0].hard, 1);
    assert.deepEqual(misses[0].lines.split('\n'), [
        'category: expected x, got other',
        "the reply doesn't say: the date",
        'the reply: "Hello."'
    ]);
    // Every column it writes is in the schema
    for (const [table, row] of [
        ['scorecards', card],
        ['scorecard_misses', misses[0]]
    ]) {
        const columns = TABLES.find(t => t.name === table).columns.map(c => c.name);
        assert.deepEqual(Object.keys(row).sort(), columns.sort(), table);
    }
});

test('numbers not reported, no commit and a long reply still store, within a cell', () => {
    const long = { ...ticket('a', { wrong: { mustNot: ['that it was sent'] } }), reply: 'y'.repeat(5000) };
    const { card, misses } = scorecard_rows(
        file({
            tickets: [long],
            commit: null,
            dirty: null,
            stopped: 's'.repeat(3000),
            totals: { tokensIn: null, tokensOut: null, costUsd: null }
        })
    );
    assert.deepEqual([card.commit, card.dirty, card.cost_usd], ['', null, null]);
    for (const cell of [...Object.values(card), ...Object.values(misses[0])]) {
        if (typeof cell === 'string') assert.ok(cell.length <= 2000);
    }
});

test('a malformed file is refused, saying what is wrong, and nothing is stored', async () => {
    const good = file();
    const bad = {
        'not an object': [],
        'no version': { ...good, set: { tickets: 2 } },
        'a short commit': { ...good, commit: 'abc1234' },
        'another side': { ...good, side: 'moon' },
        'no model': { ...good, model: '' },
        'no time': { ...good, startedAt: 'yesterday' },
        'a negative cost': { ...good, totals: { ...good.totals, costUsd: -1 } },
        'no tickets': { ...good, tickets: [] },
        'a part missing': {
            ...good,
            summary: { ...good.summary, parts: { ...good.summary.parts, policy: undefined } }
        },
        'a cut list of tickets': { ...good, tickets: good.tickets.slice(0, 1) },
        'a score that isn’t the tickets’': {
            ...good,
            summary: { ...good.summary, passed: { right: 2, of: 2 } }
        },
        'a ticket twice': file({ tickets: [ticket('a'), ticket('a')] }),
        'a ticket that passed with a miss': file({
            tickets: [{ ...ticket('a', { wrong: { end: 'person' } }), passed: true }]
        })
    };
    const db = fake_db();
    for (const [name, value] of Object.entries(bad)) {
        assert.ok(scorecard_errors(value).length, name);
        await assert.rejects(store_scorecard({ db, file: value }), /Not a scorecard/, name);
    }
    assert.deepEqual(db.tables, {});
    assert.deepEqual(scorecard_errors(good), []);
});

test('the same file twice does nothing extra', async () => {
    const db = fake_db();
    assert.equal((await store_scorecard({ db, file: file() })).stored, true);
    const before = structuredClone(db.tables);
    assert.equal((await store_scorecard({ db, file: file() })).stored, false);
    assert.deepEqual(db.tables, before);
});

test('after a failure part way, a second go adds only what is missing', async () => {
    const half = fake_db({}, { fail: 'scorecards' });
    await assert.rejects(store_scorecard({ db: half, file: file() }), /503/);
    assert.equal(half.tables.scorecard_misses.length, 1);
    const db = fake_db(half.tables);
    assert.equal((await store_scorecard({ db, file: file() })).stored, true);
    assert.equal(db.tables.scorecards.length, 1);
    assert.equal(db.tables.scorecard_misses.length, 1);
});

test('two versions of the set stay apart, and a version’s models sit together', async () => {
    const db = fake_db();
    for (const f of [
        file({ model: 'small-model', at: '2026-12-29T10:00:00.000Z' }),
        file({ model: 'big-model', at: '2026-12-29T11:00:00.000Z' }),
        file({ model: 'small-model', at: '2026-12-29T12:00:00.000Z' }),
        file({ model: 'small-model', side: 'mini', at: '2026-12-29T13:00:00.000Z' }),
        file({ version: 2, model: 'small-model', at: '2026-12-30T10:00:00.000Z' })
    ]) {
        await store_scorecard({ db, file: f });
    }
    const versions = view(db);
    assert.deepEqual(
        versions.map(v => [v.version, v.rows.length]),
        [
            [2, 1],
            [1, 4]
        ]
    );
    assert.deepEqual(
        versions[1].rows.map(r => `${r.model} ${r.side} ${r.ran_at.slice(11, 13)}`),
        ['big-model cloud 11', 'small-model cloud 12', 'small-model cloud 10', 'small-model mini 13']
    );
    const [run] = versions[0].rows;
    assert.deepEqual(run.parts.category, [1, 2]);
    assert.deepEqual([run.median_ms, run.cost_usd, run.commit], [1200, 0.0012, SHA]);
    assert.deepEqual(
        run.misses.map(m => [m.ticket, m.hard]),
        [['hard-one', true]]
    );
    assert.deepEqual(
        versions[0].parts.map(p => p.key),
        PARTS.map(p => p.key)
    );
});

test('the view takes empty cells, a new part and no rows', () => {
    assert.deepEqual(scorecard_versions([], []), []);
    const [v] = scorecard_versions(
        [
            {
                scorecard_id: 'x',
                set_version: 3,
                tickets: 5,
                set_tickets: 40,
                cost_usd: '',
                parts: '{"tone":[4,5]}'
            }
        ],
        []
    );
    assert.equal(v.parts.at(-1).key, 'tone');
    assert.deepEqual(
        [v.rows[0].cost_usd, v.rows[0].median_ms, v.rows[0].tickets, v.rows[0].set_tickets],
        [null, null, 5, 40]
    );
});

test('a torn-down project’s scorecards move aside, so the same file stores again', async () => {
    const db = fake_db();
    await store_scorecard({ db, file: file() });
    const { counts } = await retire_rows({ db, slug: 'switchboard' });
    assert.deepEqual(counts, { scorecards: 1, scorecard_misses: 1 });
    assert.equal((await store_scorecard({ db, file: file() })).stored, true);
});

test('the picker leaves Scorecards, which other projects don’t have, for an overview', () => {
    assert.equal(current_tab('/evals/switchboard/scorecards'), '');
    assert.equal(picker_href('/evals/switchboard/scorecards', 'dash'), '/evals/dash');
});
