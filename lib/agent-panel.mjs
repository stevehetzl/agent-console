// The Chat panel's geometry (#63): where the floating window sits and how big it is, kept
// inside the viewport, and its side drawer's width (#319). Pure, so it's tested
// (test/agent-panel.test.mjs); the component (components/agent-panel.tsx) does the DOM and the
// browser storage.

export const MIN_W = 320;
export const MIN_H = 360;
export const DEFAULT_W = 420;
export const DEFAULT_H = 560;
/** The gap kept from the viewport's edges. */
export const MARGIN = 16;

/**
 * @typedef {{ x: number, y: number, w: number, h: number }} Box  left, top, width, height in px
 */

/** The default box: docked in the bottom-right corner. */
export function default_box(vw, vh) {
    return clamp_box({ x: vw - DEFAULT_W - MARGIN, y: vh - DEFAULT_H - MARGIN, w: DEFAULT_W, h: DEFAULT_H }, vw, vh);
}

/**
 * A box kept usable in a viewport: at least the minimum size (or the viewport, when smaller),
 * at most the viewport less the margins, and placed so all of it is on screen.
 * @param {Box} b
 */
export function clamp_box(b, vw, vh) {
    const max_w = Math.max(vw - 2 * MARGIN, 0);
    const max_h = Math.max(vh - 2 * MARGIN, 0);
    const w = Math.round(Math.min(Math.max(b.w, Math.min(MIN_W, max_w)), max_w));
    const h = Math.round(Math.min(Math.max(b.h, Math.min(MIN_H, max_h)), max_h));
    const x = Math.round(Math.min(Math.max(b.x, MARGIN), vw - w - MARGIN));
    const y = Math.round(Math.min(Math.max(b.y, MARGIN), vh - h - MARGIN));
    return { x: Math.max(x, 0), y: Math.max(y, 0), w, h };
}

/**
 * @typedef {'nw' | 'ne' | 'sw' | 'se'} Corner  north (top) or south, west (left) or east
 */

/** @type {Corner[]} */
export const CORNERS = ['nw', 'ne', 'sw', 'se'];

/**
 * A box resized from one of its corners (#318): that corner moves by (dx, dy) and the opposite
 * one stays where it is. Each side stops at the minimum size and at the viewport's margin, so
 * the box never slides when it reaches a limit (clamping the size alone would move it).
 * @param {Box} box  as it was when the drag started
 * @param {Corner} corner  the one dragged
 * @returns {Box}
 */
export function resize_box(box, corner, dx, dy, vw, vh) {
    const b = clamp_box(box, vw, vh);
    const north = corner.startsWith('n');
    const west = corner.endsWith('w');
    const right = b.x + b.w;
    const bottom = b.y + b.h;
    // From the edge that stays to the viewport's margin on the side that moves
    const room_w = west ? right - MARGIN : vw - MARGIN - b.x;
    const room_h = north ? bottom - MARGIN : vh - MARGIN - b.y;
    const w = Math.round(Math.min(Math.max(b.w + (west ? -dx : dx), Math.min(MIN_W, room_w)), room_w));
    const h = Math.round(Math.min(Math.max(b.h + (north ? -dy : dy), Math.min(MIN_H, room_h)), room_h));
    return { x: west ? right - w : b.x, y: north ? bottom - h : b.y, w, h };
}

/**
 * A stored box read back: null unless it's four finite numbers (the browser storage may hold
 * anything, or nothing).
 * @returns {Box | null}
 */
export function parse_box(value) {
    let v;
    try {
        v = typeof value === 'string' ? JSON.parse(value) : value;
    } catch {
        return null;
    }
    if (!v || typeof v !== 'object') return null;
    const keys = ['x', 'y', 'w', 'h'];
    if (!keys.every(k => typeof v[k] === 'number' && Number.isFinite(v[k]))) return null;
    return { x: v.x, y: v.y, w: v.w, h: v.h };
}

// The side drawer (#319): the panel at full height on the right of the window. The widths the
// limits go by are in step with the media queries in app/globals.css.

export const DRAWER_W = 420;
/** From this window width on (above 900px) the drawer pushes the page over; below, it covers it. */
export const PUSH_FROM = 901;
/** The page's content beside a drawer that pushes it is at least this wide. */
export const MIN_PAGE_W = 480;
/** A pushed page narrower than this stacks its columns: the width its phone layouts start at. */
export const NARROW_PAGE = 700;
/** How far one press of an arrow key moves the drawer's edge. */
export const DRAWER_STEP = 16;

/** Where this browser keeps the panel's mode and the drawer's width. */
export const MODE_KEY = 'agent-panel-mode';
export const WIDTH_KEY = 'agent-panel-width';

/**
 * @typedef {'float' | 'drawer'} Mode
 */

/**
 * The narrowest and widest the drawer can be. Pushing the page, it leaves what's beside it
 * (`taken`: the sidebar and a scrollbar) and MIN_PAGE_W of content. Where there's no room for
 * that and MIN_W (just above 900px, the sidebar expanded), the drawer keeps MIN_W and the
 * content gets the rest. Covering the page, it leaves a strip of it in sight.
 * @param {number} vw  the window's width, as the media queries see it
 * @param {number} taken
 * @returns {{ min: number, max: number }}
 */
export function drawer_limits(vw, taken) {
    const max = vw >= PUSH_FROM ? Math.max(vw - taken - MIN_PAGE_W, MIN_W) : Math.max(vw - MARGIN, 0);
    return { min: Math.min(MIN_W, max), max: Math.round(max) };
}

/** A drawer width kept inside its limits, in whole pixels. */
export function fit_drawer(w, vw, taken) {
    const { min, max } = drawer_limits(vw, taken);
    return Math.round(Math.min(Math.max(w, min), max));
}

/**
 * Whether a drawer of width `w` pushes the page into less than NARROW_PAGE: the media queries
 * only see the window's width, so the page is told (`data-drawer-narrow`, app/globals.css).
 */
export function drawer_squeezes(w, vw, taken) {
    return vw >= PUSH_FROM && vw - taken - w < NARROW_PAGE;
}

/**
 * The width an arrow key asks for, or null for any other key: the handle is the drawer's left
 * edge, so ← widens it and → narrows it.
 * @param {string} key
 * @param {number} w  the width on screen
 */
export function drawer_key_width(key, w, vw, taken) {
    if (key !== 'ArrowLeft' && key !== 'ArrowRight') return null;
    return fit_drawer(w + (key === 'ArrowLeft' ? DRAWER_STEP : -DRAWER_STEP), vw, taken);
}

/**
 * The stored mode: the drawer only when it says so, else the floating panel.
 * @returns {Mode}
 */
export function parse_mode(value) {
    return value === 'drawer' ? 'drawer' : 'float';
}

/** A stored drawer width read back: DRAWER_W unless it's a positive number. */
export function parse_width(value) {
    const v = typeof value === 'string' ? Number(value) : NaN;
    return Number.isFinite(v) && v > 0 ? v : DRAWER_W;
}
