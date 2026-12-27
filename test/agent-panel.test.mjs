import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    CORNERS,
    DEFAULT_H,
    DEFAULT_W,
    DRAWER_STEP,
    DRAWER_W,
    MARGIN,
    MIN_H,
    MIN_PAGE_W,
    MIN_W,
    NARROW_PAGE,
    PUSH_FROM,
    chosen_box,
    clamp_box,
    default_box,
    drawer_key_width,
    drawer_limits,
    drawer_squeezes,
    fit_drawer,
    parse_box,
    parse_mode,
    parse_width,
    resize_box,
    shown_box
} from '../lib/agent-panel.mjs';

// A box with room on every side, in a 1200×900 window
const BOX = { x: 300, y: 200, w: 500, h: 500 };
const resized = (corner, dx, dy) => resize_box(BOX, corner, dx, dy, 1200, 900);

test('resize_box moves the dragged corner and leaves the opposite one', () => {
    assert.deepEqual(resized('nw', -40, -30), { x: 260, y: 170, w: 540, h: 530 });
    assert.deepEqual(resized('ne', 40, -30), { x: 300, y: 170, w: 540, h: 530 });
    assert.deepEqual(resized('sw', -40, 30), { x: 260, y: 200, w: 540, h: 530 });
    assert.deepEqual(resized('se', 40, 30), { x: 300, y: 200, w: 540, h: 530 });
    // Inwards, by fractions of a pixel too: whole pixels, the other corner still in place
    assert.deepEqual(resized('nw', 40.4, 30.4), { x: 340, y: 230, w: 460, h: 470 });
    assert.deepEqual(resized('se', -40.4, -30.4), { x: 300, y: 200, w: 460, h: 470 });
});

test('resize_box stops at the minimum size without moving the panel', () => {
    const right = BOX.x + BOX.w;
    const bottom = BOX.y + BOX.h;
    assert.deepEqual(resized('nw', 999, 999), { x: right - MIN_W, y: bottom - MIN_H, w: MIN_W, h: MIN_H });
    assert.deepEqual(resized('ne', -999, 999), { x: BOX.x, y: bottom - MIN_H, w: MIN_W, h: MIN_H });
    assert.deepEqual(resized('sw', 999, -999), { x: right - MIN_W, y: BOX.y, w: MIN_W, h: MIN_H });
    assert.deepEqual(resized('se', -999, -999), { x: BOX.x, y: BOX.y, w: MIN_W, h: MIN_H });
});

test('resize_box stops at the window’s margins without moving the panel', () => {
    // Out to the margin on the sides that move, the other two edges where they were
    const west = { x: MARGIN, w: BOX.x + BOX.w - MARGIN };
    const north = { y: MARGIN, h: BOX.y + BOX.h - MARGIN };
    const east = { x: BOX.x, w: 1200 - MARGIN - BOX.x };
    const south = { y: BOX.y, h: 900 - MARGIN - BOX.y };
    assert.deepEqual(resized('nw', -9999, -9999), { ...west, ...north });
    assert.deepEqual(resized('ne', 9999, -9999), { ...east, ...north });
    assert.deepEqual(resized('sw', -9999, 9999), { ...west, ...south });
    assert.deepEqual(resized('se', 9999, 9999), { ...east, ...south });
    // Docked where it opens, the corner against the window has nowhere to go
    const docked = default_box(1440, 900);
    assert.deepEqual(resize_box(docked, 'se', 50, 50, 1440, 900), docked);
});

test('resize_box leaves a panel filling a window smaller than the minimum size', () => {
    const small = default_box(300, 300);
    for (const corner of CORNERS) {
        for (const delta of [-999, 999]) {
            assert.deepEqual(resize_box(small, corner, delta, delta, 300, 300), small);
        }
    }
});

test('default_box docks in the bottom-right corner', () => {
    assert.deepEqual(default_box(1440, 900), {
        x: 1440 - DEFAULT_W - MARGIN,
        y: 900 - DEFAULT_H - MARGIN,
        w: DEFAULT_W,
        h: DEFAULT_H
    });
});

test('clamp_box keeps the panel on screen and at a usable size', () => {
    // Dragged off the right and bottom edges: pulled back in
    assert.deepEqual(clamp_box({ x: 5000, y: 5000, w: 400, h: 500 }, 1200, 800), {
        x: 1200 - 400 - MARGIN,
        y: 800 - 500 - MARGIN,
        w: 400,
        h: 500
    });
    // Dragged off the top-left: pulled back in
    assert.deepEqual(clamp_box({ x: -300, y: -50, w: 400, h: 500 }, 1200, 800), { x: MARGIN, y: MARGIN, w: 400, h: 500 });
    // Too small: grown to the minimum; too big: shrunk to the viewport
    assert.deepEqual(clamp_box({ x: 100, y: 100, w: 10, h: 10 }, 1200, 800), { x: 100, y: 100, w: MIN_W, h: MIN_H });
    const big = clamp_box({ x: 0, y: 0, w: 9999, h: 9999 }, 1200, 800);
    assert.deepEqual(big, { x: MARGIN, y: MARGIN, w: 1200 - 2 * MARGIN, h: 800 - 2 * MARGIN });
    // A phone: the panel fits the screen even below the minimum size
    const phone = clamp_box(default_box(360, 640), 360, 640);
    assert.equal(phone.w, 360 - 2 * MARGIN);
    assert.ok(phone.x >= 0 && phone.x + phone.w <= 360);
    assert.ok(phone.y >= 0 && phone.y + phone.h <= 640);
});

test('parse_box reads back only a well-formed stored box', () => {
    assert.deepEqual(parse_box('{"x":1,"y":2,"w":3,"h":4}'), { x: 1, y: 2, w: 3, h: 4 });
    assert.equal(parse_box(null), null);
    assert.equal(parse_box('not json'), null);
    assert.equal(parse_box('{"x":1,"y":2,"w":3}'), null);
    assert.equal(parse_box('{"x":"1","y":2,"w":3,"h":4}'), null);
    assert.equal(parse_box('{"x":1,"y":2,"w":3,"h":null}'), null);
});

test('parse_box refuses a box with no width or height, so the panel opens at the default', () => {
    for (const [w, h] of [
        [0, 0],
        [0, 500],
        [400, 0],
        [-400, 500],
        [400, -1]
    ]) {
        assert.equal(parse_box(JSON.stringify({ x: 200, y: 100, w, h })), null, `${w} x ${h}`);
    }
    assert.deepEqual(shown_box(parse_box('{"x":200,"y":100,"w":0,"h":0}'), 1440, 900), default_box(1440, 900));
    // A place off the screen is fine: it's fitted when shown
    assert.deepEqual(parse_box('{"x":-5,"y":0,"w":400,"h":500}'), { x: -5, y: 0, w: 400, h: 500 });
});

test('shown_box fits the chosen box to a small window and leaves it as chosen', () => {
    // Frozen: fitting that wrote to it would throw
    const chosen = Object.freeze({ x: 700, y: 200, w: 600, h: 650 });
    assert.deepEqual(shown_box(chosen, 1440, 900), chosen);
    assert.deepEqual(shown_box(chosen, 500, 500), { x: MARGIN, y: MARGIN, w: 500 - 2 * MARGIN, h: 500 - 2 * MARGIN });
    assert.deepEqual(shown_box(chosen, 1440, 900), chosen);
    // Nothing chosen: the default, in the corner of whatever window there is
    assert.deepEqual(shown_box(null, 1440, 900), default_box(1440, 900));
    assert.deepEqual(shown_box(null, 800, 600), default_box(800, 600));
});

test('chosen_box keeps what was chosen after a press that changed nothing', () => {
    const chosen = { x: 700, y: 200, w: 600, h: 650 };
    const from = shown_box(chosen, 700, 500);
    assert.equal(chosen_box(chosen, from, { ...from }), chosen);
    assert.equal(chosen_box(null, from, { ...from }), null);
});

test('chosen_box takes a move’s place and keeps the chosen size', () => {
    const chosen = { x: 700, y: 200, w: 600, h: 650 };
    // Shown shorter than chosen: moved across only, the chosen place down left alone
    const short = shown_box(chosen, 1440, 500);
    assert.deepEqual(chosen_box(chosen, short, { ...short, x: short.x - 40 }), { ...chosen, x: short.x - 40 });
    // Shown narrower: moved down only, the chosen place across left alone
    const narrow = shown_box(chosen, 500, 900);
    assert.deepEqual(chosen_box(chosen, narrow, { ...narrow, y: narrow.y - 30 }), { ...chosen, y: narrow.y - 30 });
    // The first move, from a default shown shorter than it is: the default size is kept
    const first = default_box(1440, 500);
    assert.deepEqual(chosen_box(null, first, { ...first, x: first.x - 100 }), {
        x: first.x - 100,
        y: first.y,
        w: DEFAULT_W,
        h: DEFAULT_H
    });
});

test('chosen_box takes a resize’s size, only the way it changed', () => {
    const chosen = { x: 700, y: 200, w: 600, h: 650 };
    // Shown shorter than chosen, and resized across only: the chosen height stands
    const from = shown_box(chosen, 1440, 500);
    const wider = resize_box(from, 'nw', -50, 0, 1440, 500);
    assert.deepEqual(chosen_box(chosen, from, wider), { x: from.x - 50, y: chosen.y, w: 650, h: chosen.h });
    // Both ways: all of what's on screen
    const both = resize_box(BOX, 'se', 40, 30, 1200, 900);
    assert.deepEqual(chosen_box(BOX, BOX, both), both);
});

test('a drawer that pushes the page leaves the sidebar and a usable page beside it', () => {
    assert.deepEqual(drawer_limits(1440, 208), { min: MIN_W, max: 1440 - 208 - MIN_PAGE_W });
    // A collapsed sidebar leaves more room
    assert.deepEqual(drawer_limits(1440, 57), { min: MIN_W, max: 1440 - 57 - MIN_PAGE_W });
    assert.equal(fit_drawer(DRAWER_W, 1440, 208), DRAWER_W);
    assert.equal(fit_drawer(9999, 1440, 208), 1440 - 208 - MIN_PAGE_W);
    assert.equal(fit_drawer(10, 1440, 208), MIN_W);
    assert.equal(fit_drawer(500.6, 1440, 208), 501);
    // The window shrank: a wide drawer is fitted again
    assert.equal(fit_drawer(700, 1100, 208), 1100 - 208 - MIN_PAGE_W);
});

test('a drawer keeps its minimum where the window has no room for both', () => {
    assert.deepEqual(drawer_limits(PUSH_FROM, 208), { min: MIN_W, max: MIN_W });
    assert.equal(fit_drawer(DRAWER_W, PUSH_FROM, 208), MIN_W);
});

test('a drawer that covers the page leaves a strip of it in sight', () => {
    assert.deepEqual(drawer_limits(PUSH_FROM - 1, 208), { min: MIN_W, max: PUSH_FROM - 1 - MARGIN });
    assert.equal(fit_drawer(DRAWER_W, 561, 0), DRAWER_W);
    assert.equal(fit_drawer(9999, 561, 0), 561 - MARGIN);
    // Narrower than the minimum, it fits the window
    assert.deepEqual(drawer_limits(300, 0), { min: 300 - MARGIN, max: 300 - MARGIN });
});

test('drawer_squeezes says when a pushed page has to stack its columns', () => {
    assert.equal(drawer_squeezes(DRAWER_W, 1440, 208), false);
    assert.equal(drawer_squeezes(1440 - 208 - NARROW_PAGE, 1440, 208), false);
    assert.equal(drawer_squeezes(1440 - 208 - NARROW_PAGE + 1, 1440, 208), true);
    assert.equal(drawer_squeezes(MIN_W, PUSH_FROM, 208), true);
    // A drawer that covers the page leaves its layout alone
    assert.equal(drawer_squeezes(DRAWER_W, PUSH_FROM - 1, 208), false);
});

test('drawer_key_width moves the left edge with the arrow keys, within the limits', () => {
    const widest = 1440 - 208 - MIN_PAGE_W;
    assert.equal(drawer_key_width('ArrowLeft', 420, 1440, 208), 420 + DRAWER_STEP);
    assert.equal(drawer_key_width('ArrowRight', 420, 1440, 208), 420 - DRAWER_STEP);
    assert.equal(drawer_key_width('ArrowRight', MIN_W, 1440, 208), MIN_W);
    assert.equal(drawer_key_width('ArrowLeft', widest, 1440, 208), widest);
    assert.equal(drawer_key_width('ArrowUp', 420, 1440, 208), null);
    assert.equal(drawer_key_width('Enter', 420, 1440, 208), null);
});

test('parse_mode and parse_width read back only what was stored well', () => {
    assert.equal(parse_mode('drawer'), 'drawer');
    for (const value of ['float', 'DRAWER', '', null, undefined]) assert.equal(parse_mode(value), 'float');
    assert.equal(parse_width('512'), 512);
    for (const value of [null, undefined, '', 'wide', '-5', '0', 'Infinity', 'NaN']) {
        assert.equal(parse_width(value), DRAWER_W);
    }
});
