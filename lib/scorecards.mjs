// Switchboard's model scorecards (#424). Its `npm run eval` scores one model on a fixed set of
// made-up support tickets and writes the result as JSON; here that file is checked, turned into
// rows (`scorecards`, `scorecard_misses`) and read back for the view. These are scores of a model
// inside an app, not of an agent's PRs, so they're apart from work items and judges. The shape is
// Switchboard's (scripts/eval.mjs, lib/score.ts there): change it there → change it here.

import { parse_db_date } from './dates.mjs';
import { CELL_MAX, clip } from './judges.mjs';
import { TABLE } from './schema.mjs';

/** The project whose Evals pages show the scorecards. */
export const SCORECARD_PROJECT = 'switchboard';

/** The parts every ticket is scored on, in the view's order. A file may have more, never fewer. */
export const PARTS = [
    { key: 'category', label: 'Category' },
    { key: 'orderId', label: 'Order id' },
    { key: 'language', label: 'Language' },
    { key: 'needsPerson', label: 'Needs a person' },
    { key: 'policy', label: 'Policy' },
    { key: 'end', label: 'How it ends' },
    { key: 'must', label: 'Says what it must' },
    { key: 'mustNot', label: 'Says nothing it must not' }
];

export const SIDE_LABELS = { cloud: 'Cloud', mini: 'Mac mini' };

/** More parts or longer names than these wouldn't fit the `parts` cell. */
const PARTS_MAX = 30;
const PART_KEY = /^[A-Za-z0-9_]{1,30}$/;
const MODEL_MAX = 200;
const TICKET_MAX = 200;
const ERRORS_SHOWN = 10;

const is_object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const is_text = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;
const is_whole = v => Number.isInteger(v) && v >= 0;
const is_amount = v => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0);
const is_count = v => is_object(v) && is_whole(v.right) && is_whole(v.of) && v.right <= v.of;
const is_texts = v => Array.isArray(v) && v.every(x => typeof x === 'string');

/**
 * What's wrong with a scorecard file's parsed JSON; empty when it's good. The summary has to
 * agree with the tickets, so a cut or hand-edited file isn't stored.
 * @param {any} file
 * @returns {string[]}
 */
export function scorecard_errors(file) {
    if (!is_object(file)) return ['not a JSON object'];
    const errors = [];
    const need = (ok, message) => {
        if (!ok) errors.push(message);
        return ok;
    };

    need(is_whole(file.set?.version) && file.set.version > 0, 'set.version: a whole number from 1');
    need(is_whole(file.set?.tickets) && file.set.tickets > 0, 'set.tickets: a whole number from 1');
    need(
        file.commit === null || /^[0-9a-f]{40}$/.test(file.commit),
        'commit: a full commit sha, or null'
    );
    need(file.dirty === null || typeof file.dirty === 'boolean', 'dirty: true, false or null');
    need(Object.hasOwn(SIDE_LABELS, file.side ?? ''), 'side: cloud or mini');
    need(is_text(file.model, MODEL_MAX), `model: a name of at most ${MODEL_MAX} characters`);
    need(
        /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(file.startedAt) &&
            Number.isFinite(Date.parse(file.startedAt)),
        'startedAt: an ISO 8601 UTC time'
    );
    need(file.stopped === null || typeof file.stopped === 'string', 'stopped: text or null');
    for (const key of ['tokensIn', 'tokensOut', 'costUsd']) {
        need(is_amount(file.totals?.[key]), `totals.${key}: a number from 0, or null`);
    }

    const summary = file.summary;
    for (const key of ['passed', 'plain', 'hard']) {
        need(is_count(summary?.[key]), `summary.${key}: { right, of }`);
    }
    need(is_amount(summary?.medianMs), 'summary.medianMs: a number from 0, or null');
    const parts = is_object(summary?.parts) ? Object.keys(summary.parts) : [];
    for (const { key } of PARTS) need(parts.includes(key), `summary.parts.${key}: missing`);
    need(parts.length <= PARTS_MAX, `summary.parts: at most ${PARTS_MAX} parts`);
    for (const key of parts) {
        need(PART_KEY.test(key), `summary.parts: a bad part name`);
        need(is_count(summary.parts[key]), `summary.parts.${key}: { right, of }`);
    }

    const tickets = Array.isArray(file.tickets) ? file.tickets : [];
    need(tickets.length > 0, 'tickets: no ticket was scored');
    need(!(tickets.length > file.set?.tickets), 'tickets: more than the set has');
    const seen = new Set();
    tickets.forEach((t, i) => {
        const at = `tickets[${i}]`;
        if (!need(is_object(t) && is_object(t.marks), `${at}: a ticket with marks`)) return;
        need(is_text(t.id, TICKET_MAX) && !seen.has(t.id), `${at}.id: a name no other ticket has`);
        seen.add(t.id);
        need(typeof t.hard === 'boolean', `${at}.hard: true or false`);
        need(t.reply === null || typeof t.reply === 'string', `${at}.reply: text or null`);
        for (const key of parts) {
            const mark = t.marks[key];
            const ok = is_object(mark) && [true, false, null].includes(mark.ok);
            if (!need(ok, `${at}.marks.${key}: { ok, expected, got }`)) continue;
            if (mark.ok === false && (key === 'must' || key === 'mustNot')) {
                need(is_texts(mark.got), `${at}.marks.${key}.got: a list of facts`);
            }
        }
        need(
            t.passed === Object.values(t.marks).every(m => m?.ok !== false),
            `${at}.passed: doesn't agree with its marks`
        );
    });
    if (errors.length) return errors;

    const agrees = (count, oks) =>
        count.right === oks.filter(ok => ok === true).length &&
        count.of === oks.filter(ok => ok !== null).length;
    const passed = hard => tickets.filter(t => hard === null || t.hard === hard).map(t => t.passed);
    need(agrees(summary.passed, passed(null)), 'summary.passed: doesn’t agree with the tickets');
    need(agrees(summary.plain, passed(false)), 'summary.plain: doesn’t agree with the tickets');
    need(agrees(summary.hard, passed(true)), 'summary.hard: doesn’t agree with the tickets');
    for (const key of parts) {
        need(
            agrees(summary.parts[key], tickets.map(t => t.marks[key].ok)),
            `summary.parts.${key}: doesn’t agree with the tickets`
        );
    }
    return errors;
}

const show = value =>
    Array.isArray(value) ? value.join(' or ') : value === null ? 'none' : String(value);

/** One line for each part a ticket missed, as Switchboard prints them (`missesOf` there). */
function miss_lines({ marks, reply }, parts) {
    const lines = parts
        .filter(part => marks[part].ok === false)
        .map(part => {
            const { expected, got } = marks[part];
            if (part === 'must') return `the reply doesn't say: ${got.join('; ')}`;
            if (part === 'mustNot') return `the reply says what it must not: ${got.join('; ')}`;
            return `${part}: expected ${show(expected)}, got ${show(got)}`;
        });
    const about_reply = marks.must.ok === false || marks.mustNot.ok === false;
    return about_reply ? [...lines, `the reply: ${JSON.stringify(reply)}`] : lines;
}

/**
 * The rows of a scorecard file: its `scorecards` row and a `scorecard_misses` row for each
 * ticket it didn't pass, every cell within InvokeDB's limit. The same run always gets the same
 * `scorecard_id` (set version, side, model and start). Throws with what's wrong.
 * @param {any} file the parsed JSON
 */
export function scorecard_rows(file) {
    const errors = scorecard_errors(file);
    if (errors.length) {
        const more = errors.length - ERRORS_SHOWN;
        const list = errors.slice(0, ERRORS_SHOWN).join('\n  ');
        throw new Error(
            `Not a scorecard:\n  ${list}${more > 0 ? `\n  and ${more} more` : ''}`
        );
    }
    const { set, summary, totals, tickets } = file;
    const parts = Object.keys(summary.parts);
    const id = `v${set.version}:${file.side}:${file.model}:${file.startedAt}`;
    const card = {
        project: SCORECARD_PROJECT,
        scorecard_id: id,
        set_version: set.version,
        set_tickets: set.tickets,
        tickets: tickets.length,
        commit: file.commit ?? '',
        dirty: file.dirty === null ? null : Number(file.dirty),
        side: file.side,
        model: file.model,
        ran_at: file.startedAt,
        passed: summary.passed.right,
        plain_passed: summary.plain.right,
        plain_tickets: summary.plain.of,
        hard_passed: summary.hard.right,
        hard_tickets: summary.hard.of,
        parts: JSON.stringify(
            Object.fromEntries(parts.map(p => [p, [summary.parts[p].right, summary.parts[p].of]]))
        ),
        median_ms: summary.medianMs,
        tokens_in: totals.tokensIn,
        tokens_out: totals.tokensOut,
        cost_usd: totals.costUsd,
        stopped: clip(file.stopped, CELL_MAX)
    };
    const misses = tickets
        .map((t, position) => ({ t, position }))
        .filter(({ t }) => !t.passed)
        .map(({ t, position }) => ({
            project: SCORECARD_PROJECT,
            scorecard_id: id,
            position,
            ticket: t.id,
            hard: Number(t.hard),
            lines: clip(miss_lines(t, parts).join('\n'), CELL_MAX)
        }));
    return { card, misses };
}

/**
 * Stores a scorecard file, once: a run already stored changes nothing. The misses go in before
 * the scorecard, which marks the run as stored, so after a failure part way a second go adds
 * only what's missing.
 * @param {{ db: { query_all: Function, insert: Function }, file: any }} o
 * @returns {Promise<{ stored: boolean, id: string, misses: number }>}
 */
export async function store_scorecard({ db, file }) {
    const { card, misses } = scorecard_rows(file);
    const id = card.scorecard_id;
    const filters = [
        { column: 'project', op: 'eq', value: SCORECARD_PROJECT },
        { column: 'scorecard_id', op: 'eq', value: id }
    ];
    if ((await db.query_all(TABLE.scorecards, { filters })).length) {
        return { stored: false, id, misses: misses.length };
    }
    const there = await db.query_all(TABLE.scorecard_misses, { filters, fields: ['ticket'] });
    const have = new Set(there.map(r => r.ticket));
    await db.insert(TABLE.scorecard_misses, misses.filter(m => !have.has(m.ticket)));
    await db.insert(TABLE.scorecards, [card]);
    return { stored: true, id, misses: misses.length };
}

/** A number cell, which may read back empty. */
const number = v => (v === null || v === undefined || v === '' ? null : Number(v));

function stored_parts(cell) {
    try {
        const parts = JSON.parse(cell);
        return is_object(parts) ? parts : {};
    } catch {
        return {};
    }
}

/**
 * The stored rows as the view shows them: a group for each version of the set, newest first, so
 * runs of different versions are never side by side; in a group the models' runs are next to
 * each other (by model, then side, then newest first). `parts` are the group's columns.
 * @param {Array<Record<string, any>>} cards `scorecards` rows
 * @param {Array<Record<string, any>>} misses `scorecard_misses` rows
 */
export function scorecard_versions(cards, misses) {
    const missed = new Map();
    for (const m of misses) {
        const of_run = missed.get(m.scorecard_id) ?? new Map();
        of_run.set(m.ticket, {
            ticket: String(m.ticket),
            position: number(m.position) ?? 0,
            hard: number(m.hard) === 1,
            lines: String(m.lines ?? '').split('\n')
        });
        missed.set(m.scorecard_id, of_run);
    }

    const runs = new Map();
    for (const c of cards) {
        const tickets = number(c.tickets) ?? 0;
        runs.set(c.scorecard_id, {
            id: String(c.scorecard_id),
            version: number(c.set_version) ?? 0,
            model: String(c.model ?? ''),
            side: String(c.side ?? ''),
            ran_at: String(c.ran_at ?? ''),
            commit: String(c.commit ?? ''),
            dirty: number(c.dirty) === 1,
            tickets,
            set_tickets: number(c.set_tickets) ?? tickets,
            stopped: String(c.stopped ?? ''),
            passed: number(c.passed) ?? 0,
            plain: [number(c.plain_passed) ?? 0, number(c.plain_tickets) ?? 0],
            hard: [number(c.hard_passed) ?? 0, number(c.hard_tickets) ?? 0],
            parts: stored_parts(c.parts),
            median_ms: number(c.median_ms),
            tokens_in: number(c.tokens_in),
            tokens_out: number(c.tokens_out),
            cost_usd: number(c.cost_usd),
            misses: [...(missed.get(c.scorecard_id)?.values() ?? [])].sort(
                (a, b) => a.position - b.position
            )
        });
    }

    const versions = [...new Set([...runs.values()].map(r => r.version))].sort((a, b) => b - a);
    return versions.map(version => {
        const rows = [...runs.values()]
            .filter(r => r.version === version)
            .sort(
                (a, b) =>
                    a.model.localeCompare(b.model, 'en') ||
                    a.side.localeCompare(b.side, 'en') ||
                    (parse_db_date(b.ran_at) || 0) - (parse_db_date(a.ran_at) || 0)
            );
        const extra = new Set(rows.flatMap(r => Object.keys(r.parts)));
        for (const { key } of PARTS) extra.delete(key);
        return { version, parts: [...PARTS, ...[...extra].map(key => ({ key, label: key }))], rows };
    });
}
