// Work's projects dropdown (#269): which boards the URL chooses (lib/boards.mjs), what they show,
// the URL a choice makes (lib/ticket-search.mjs) and the button’s words (lib/filter-label.mjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filter_label } from '../lib/filter-label.mjs';
import { chosen_boards, toggle_choice, work_groups, work_view } from '../lib/boards.mjs';
import { matches_search, work_href } from '../lib/ticket-search.mjs';

const KNOWN = [2, 3, 5];
const NOW = Date.parse('2026-12-26T12:00:00Z');
const hours = n => new Date(NOW - n * 3_600_000).toISOString();

const row = (board, number, over = {}) => ({
    item_id: `${board}-${number}`,
    board,
    board_title: `board ${board}`,
    position: number,
    kind: 'issue',
    repo: `o/r${board}`,
    number,
    title: `Ticket ${number}`,
    state: 'open',
    status: 'Todo',
    labels: null,
    updated_at: hours(1),
    closed_at: null,
    ...over
});

// Each board: one Todo and twelve Done; and a held PR of a repo on no board
const ROWS = [
    ...KNOWN.flatMap(board => [
        row(board, board * 100),
        ...Array.from({ length: 12 }, (_, i) =>
            row(board, board * 100 + i + 1, { state: 'closed', closed_at: hours(i + 1) })
        )
    ]),
    row(null, 9, { repo: 'o/loose', kind: 'pr', labels: 'needs-owner', board_title: null })
];

/** Work as the page builds it from the URL's `board`. */
function shown(asked, { q = '', done_page = 1 } = {}) {
    const { ticked, filter } = chosen_boards(asked, KNOWN);
    const view = work_view(ROWS, { now: NOW, boards: filter });
    const groups = work_groups(view, { done_page, match: q ? r => matches_search(r, q) : null });
    const by = Object.fromEntries(groups.map(g => [g.key, g]));
    return {
        ticked,
        todo: by.todo.rows.map(r => r.number),
        needs_you: by.needs_you.rows.map(r => r.number),
        done: by.done.count,
        pages: by.done.page?.pages
    };
}

const EVERYTHING = { todo: [200, 300, 500], needs_you: [9], done: 36, pages: 4 };

test('no board chosen shows every one, the PR of a repo on no board too', () => {
    assert.deepEqual(shown(undefined), { ticked: [], ...EVERYTHING });
});

test('one board, as an old link has it', () => {
    assert.deepEqual(shown('3'), { ticked: [3], todo: [300], needs_you: [], done: 12, pages: 2 });
});

test('several boards: every group, the counts, the Done pages and the search follow them', () => {
    assert.deepEqual(shown(['5', '2']), { ticked: [2, 5], todo: [200, 500], needs_you: [], done: 24, pages: 3 });
    assert.deepEqual(shown(['2', '5'], { q: 'ticket' }), {
        ticked: [2, 5],
        todo: [200, 500],
        needs_you: [],
        done: 24,
        pages: undefined
    });
    assert.deepEqual(shown(['2', '5'], { q: '#300' }).todo, []);
});

test('every board ticked is the same as none', () => {
    assert.deepEqual(shown(['2', '3', '5']), { ticked: KNOWN, ...EVERYTHING });
});

test('unknown boards are ignored', () => {
    assert.deepEqual(chosen_boards(['99', '3', 'x', '', '3'], KNOWN), { ticked: [3], filter: [3] });
    for (const asked of ['99', 'all', '', [], ['x', '1.5']]) {
        assert.deepEqual(chosen_boards(asked, KNOWN), { ticked: [], filter: [] }, String(asked));
    }
    assert.deepEqual(shown('99'), { ticked: [], ...EVERYTHING });
});

test('the URL of a choice reads back as that choice', () => {
    for (const ticks of [[], [3], [2, 5], KNOWN]) {
        const url = new URL(work_href(ticks), 'https://console.example');
        assert.deepEqual(chosen_boards(url.searchParams.getAll('board'), KNOWN).ticked, ticks);
    }
    assert.equal(work_href([2, 5], 1, 'a b'), '/boards?board=2&board=5&q=a+b');
});

test('toggle_choice ticks and unticks, in the choices’ order', () => {
    assert.deepEqual(toggle_choice([], 5, KNOWN), [5]);
    assert.deepEqual(toggle_choice([5], 2, KNOWN), [2, 5]);
    assert.deepEqual(toggle_choice([2, 5], 5, KNOWN), [2]);
    assert.deepEqual(toggle_choice([2], 2, KNOWN), []);
});

test('filter_label: All projects with none or every one, else the names or their count', () => {
    assert.equal(filter_label([], 3, true), 'All projects');
    assert.equal(filter_label(['a', 'b', 'c'], 3, false), 'All projects');
    assert.equal(filter_label(['invoke-db', 'dash'], 3, true), 'invoke-db, dash');
    assert.equal(filter_label(['invoke-db', 'dash'], 3, false), '2 projects');
    // Runs' other dropdowns count their own things (#271)
    assert.equal(filter_label([], 3, true, 'status', 'statuses'), 'All statuses');
    assert.equal(filter_label(['Running', 'Failed'], 3, false, 'status', 'statuses'), '2 statuses');
    assert.equal(filter_label(['Failed'], 3, false, 'status', 'statuses'), '1 status');
    assert.equal(filter_label(['review', 'repair'], 5, false, 'agent'), '2 agents');
    assert.equal(filter_label(['review'], 1, true, 'agent'), 'All agents');
});
