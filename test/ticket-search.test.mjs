// Work's search (#234): lib/ticket-search.mjs, and the groups it filters (lib/boards.mjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ticket_count, work_groups, work_view } from '../lib/boards.mjs';
import {
    follow_url,
    is_text_field,
    matches_search,
    number_query,
    SEARCH_MAX,
    search_href,
    search_note,
    search_text,
    work_href
} from '../lib/ticket-search.mjs';

const ticket = { number: 224, title: 'Work: one look for the Sidebar' };

test('matches_search: every word of the title, in any order and any case', () => {
    assert.ok(matches_search(ticket, 'sidebar'));
    assert.ok(matches_search(ticket, 'SIDE'));
    assert.ok(matches_search(ticket, 'sidebar  work'));
    assert.ok(matches_search(ticket, '  look one '));
    assert.ok(!matches_search(ticket, 'sidebar chat'));
});

test('matches_search: a number, with or without #, goes by the ticket’s number', () => {
    for (const q of ['224', '#224', '22', '#2', '#']) assert.ok(matches_search(ticket, q), q);
    for (const q of ['24', '2240', '#225']) assert.ok(!matches_search(ticket, q), q);
    // Not by a number in the title
    assert.ok(!matches_search({ number: 7, title: 'Answer 404' }, '404'));
    // Among words it's a word of the title
    assert.ok(matches_search({ number: 7, title: 'Answer 404 pages' }, '404 answer'));
    // A draft has no number
    assert.ok(!matches_search({ number: null, title: 'A draft' }, '#'));
    assert.ok(matches_search({ number: null, title: 'A draft' }, 'draft'));
});

test('matches_search: an empty search matches everything', () => {
    for (const q of ['', '   ', null, undefined]) assert.ok(matches_search(ticket, q));
});

test('search_text and number_query', () => {
    assert.equal(search_text('  a b  '), 'a b');
    assert.equal(search_text(undefined), '');
    assert.equal(search_text('x'.repeat(SEARCH_MAX + 5)).length, SEARCH_MAX);
    assert.equal(number_query(' #12 '), '12');
    assert.equal(number_query('12'), '12');
    assert.equal(number_query('#'), '');
    assert.equal(number_query('12 a'), null);
    assert.equal(number_query(''), null);
});

test('work_href and search_href keep the boards and Done page with the search', () => {
    assert.equal(work_href([]), '/boards');
    assert.equal(work_href([2], 3), '/boards?board=2&done=3');
    assert.equal(work_href([2], 1, ' #12 '), '/boards?board=2&q=%2312');
    assert.equal(work_href([2, 5], 2), '/boards?board=2&board=5&done=2');
    assert.equal(search_href('?board=2&board=5&done=3', 'a'), '/boards?board=2&board=5&done=3&q=a');
    assert.equal(search_href('?board=2&board=5&q=a', ''), '/boards?board=2&board=5');
    assert.equal(search_href('?board=2&done=3', 'a b'), '/boards?board=2&done=3&q=a+b');
    assert.equal(search_href('?board=2&q=old', ''), '/boards?board=2');
    assert.equal(search_href('?q=old', '  '), '/boards');
});

test('search_note says how many match, or that none do', () => {
    assert.equal(search_note(0, 'x'), 'No tickets match “x”.');
    assert.equal(search_note(1, 'x'), '1 ticket matches “x”.');
    assert.equal(search_note(12, 'x', 1), '12 tickets match “x” on this board.');
    assert.equal(search_note(12, 'x', 2), '12 tickets match “x” on these boards.');
    assert.equal(search_note(0, 'x', 3), 'No tickets match “x” on these boards.');
});

test('follow_url: the box’s own searches leave the text, others replace it', () => {
    const typing = { text: 'abc', seen: '', sent: ['a', 'ab'] };
    assert.deepEqual(follow_url(typing, 'a', false), { text: 'abc', seen: 'a', sent: ['ab'] });
    // One the router skipped goes with the next
    assert.deepEqual(follow_url(typing, 'ab', false), { text: 'abc', seen: 'ab', sent: [] });
    // A link or Back
    assert.deepEqual(follow_url(typing, 'zzz', false), { text: 'zzz', seen: 'zzz', sent: [] });
    assert.deepEqual(follow_url({ text: 'a', seen: 'a', sent: [] }, '', true), { text: '', seen: '', sent: [] });
    // Already in the box: left as typed
    assert.deepEqual(follow_url({ text: 'ab ', seen: 'a', sent: [] }, 'ab', true), { text: 'ab ', seen: 'ab', sent: [] });
});

test('follow_url: the same object with nothing to do, and nothing kept once settled', () => {
    const idle = { text: 'a ', seen: 'a', sent: [] };
    assert.equal(follow_url(idle, 'a', true), idle);
    const waiting = { text: '', seen: '', sent: ['a', ''] };
    assert.equal(follow_url(waiting, '', false), waiting);
    assert.deepEqual(follow_url(waiting, '', true), { text: '', seen: '', sent: [] });
});

test('is_text_field: where / is typed rather than a shortcut', () => {
    assert.ok(is_text_field('TEXTAREA'));
    assert.ok(is_text_field('select'));
    assert.ok(is_text_field('INPUT'));
    assert.ok(is_text_field('INPUT', 'search'));
    assert.ok(is_text_field('DIV', null, true));
    assert.ok(!is_text_field('INPUT', 'checkbox'));
    assert.ok(!is_text_field('BUTTON'));
    assert.ok(!is_text_field('A'));
    assert.ok(!is_text_field(undefined));
});

const NOW = Date.parse('2026-12-25T12:00:00Z');
const hours = n => new Date(NOW - n * 3_600_000).toISOString();
const row = (number, over = {}) => ({
    item_id: `i${number}`,
    board: 1,
    board_title: 'console',
    position: number,
    kind: 'issue',
    repo: 'o/r',
    number,
    title: `Ticket ${number}`,
    state: 'open',
    status: 'Todo',
    labels: null,
    updated_at: hours(1),
    closed_at: null,
    ...over
});

const ROWS = [
    row(1, { labels: 'you', title: 'Login breaks' }),
    row(2, { status: 'Backlog', title: 'Login later' }),
    row(3, { title: 'Sidebar' }),
    ...Array.from({ length: 25 }, (_, i) =>
        row(100 + i, { state: 'closed', closed_at: hours(i + 1), title: `Done login ${i}` })
    ),
    row(200, { board: 2, board_title: 'dash', repo: 'o/dash', title: 'Login on dash' })
];

const search = (q, o = {}) =>
    work_groups(work_view(ROWS, { now: NOW, ...o }), { done_page: 2, match: r => matches_search(r, q) });
const numbers = groups => Object.fromEntries(groups.map(g => [g.key, g.rows.map(r => r.number)]));

test('work_groups with a search: every group, Backlog and every page of Done', () => {
    const groups = search('login');
    const found = numbers(groups);
    assert.deepEqual(found.needs_you, [1]);
    assert.deepEqual(found.todo, [200]);
    assert.deepEqual(found.backlog, [2]);
    assert.equal(found.done.length, 25);
    assert.deepEqual(found.in_progress, []);
    const done = groups.find(g => g.key === 'done');
    assert.equal(done.count, 25);
    assert.equal(done.hidden, 0);
    assert.equal(done.page, undefined);
    assert.equal(ticket_count(groups), 28);
});

test('work_groups with a search: with the board filter, by number, and what isn’t repeated', () => {
    assert.equal(ticket_count(search('login', { boards: [2] })), 1);
    assert.deepEqual(numbers(search('#124')).done, [124]);
    // In Needs you, so not in Todo too
    assert.deepEqual(numbers(search('1', { boards: [1] })).todo, []);
    assert.equal(ticket_count(search('nothing like this')), 0);
});

test('ticket_count counts a ticket on two boards once', () => {
    assert.equal(ticket_count([{ rows: [row(1), row(1, { item_id: 'other', board: 2 })] }, { rows: [row(2)] }]), 2);
});
