import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { FOLD_LINES, fold_state, scroll_to_keep } from '../lib/draft-fold.mjs';

const line_height = 18;
const box = (open, scroll_height, client_height) => fold_state({ open, scroll_height, client_height, line_height });

test('a folded body is cut only when it holds more than the box shows', () => {
    assert.deepEqual(box(false, 36, 36), { cut: false, scrolls: false });
    assert.deepEqual(box(false, 108, 108), { cut: false, scrolls: false });
    assert.deepEqual(box(false, 126, 108), { cut: true, scrolls: false });
    // A pixel of rounding isn't a cut
    assert.deepEqual(box(false, 109, 108), { cut: false, scrolls: false });
});

test('an open body keeps its button while it is taller than the folded lines', () => {
    assert.deepEqual(box(true, 300, 300), { cut: true, scrolls: false });
    // Widened until it fits the folded lines: nothing left to fold
    assert.deepEqual(box(true, 90, 90), { cut: false, scrolls: false });
});

test('an open body scrolls only when taller than its box', () => {
    assert.deepEqual(box(true, 900, 400), { cut: true, scrolls: true });
    assert.deepEqual(box(true, 401, 400), { cut: true, scrolls: false });
});

test('a folded card in view moves nothing', () => {
    const view = { top: 100, bottom: 500 };
    assert.equal(scroll_to_keep(view, { top: 120, bottom: 320 }, { bottom: 280 }), 0);
});

test('a folded card out of view is brought back by as little as shows it', () => {
    const view = { top: 100, bottom: 500 };
    assert.equal(scroll_to_keep(view, { top: -300, bottom: -100 }, { bottom: -140 }), -400);
    assert.equal(scroll_to_keep(view, { top: 400, bottom: 600 }, { bottom: 560 }), 100);
});

test('a card taller than the conversation shows its top, else as far down as its button', () => {
    const view = { top: 100, bottom: 250 };
    // The button is within the first screenful of the card: its top
    assert.equal(scroll_to_keep(view, { top: 0, bottom: 200 }, { bottom: 140 }), -100);
    // It isn't: the button at the bottom edge
    assert.equal(scroll_to_keep(view, { top: 0, bottom: 260 }, { bottom: 200 }), -50);
});

test('the folded lines are the ones the CSS clamps to, with nothing that scrolls', () => {
    const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');
    const [, folded] = css.match(/\n\.draft-body \{([^}]*)\}/);
    assert.match(folded, new RegExp(`-webkit-line-clamp: ${FOLD_LINES};`));
    assert.match(folded, /overflow: hidden;/);
    assert.doesNotMatch(folded, /overflow(-y)?: (auto|scroll)/);
    assert.doesNotMatch(css.match(/\n\.draft-body\[data-open\] \{([^}]*)\}/)[1], /overscroll-behavior/);
});
