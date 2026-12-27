import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    CORNERS,
    DEFAULT_H,
    DEFAULT_W,
    MARGIN,
    MIN_H,
    MIN_W,
    clamp_box,
    default_box,
    parse_box,
    resize_box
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
