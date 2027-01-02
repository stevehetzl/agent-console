// Making elements. Words only ever become text nodes, so nothing Claude or a file says can run.
export const $ = id => document.getElementById(id);

export function make(tag, props = {}, ...children) {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...children);
    return e;
}

const SVG = 'http://www.w3.org/2000/svg';
/** One of index.html's icons. */
export function icon(name) {
    const e = document.createElementNS(SVG, 'svg');
    const use = document.createElementNS(SVG, 'use');
    use.setAttribute('href', `#i-${name}`);
    e.setAttribute('class', 'icon');
    e.setAttribute('aria-hidden', 'true');
    e.append(use);
    return e;
}

export function button(words, props = {}, ...children) {
    const e = make('button', { type: 'button', title: words, ...props }, ...children);
    if (children.length) e.setAttribute('aria-label', words);
    else e.textContent = words;
    return e;
}

/** A `menu` that `opener` opens and closes, both in `root`. It closes by itself once the owner is elsewhere. `opened()`: it shows now. */
export function popover(root, opener, menu, opened) {
    function open(is) {
        menu.hidden = !is;
        opener.setAttribute('aria-expanded', String(is));
        if (is) opened();
    }
    opener.addEventListener('click', () => open(menu.hidden));
    document.addEventListener('pointerdown', event => !root.contains(event.target) && open(false));
    root.addEventListener('focusout', event => event.relatedTarget && !root.contains(event.relatedTarget) && open(false));
    // Taken first, wherever the focus is: Esc would also stop Claude
    document.addEventListener(
        'keydown',
        event => {
            if (event.key !== 'Escape' || menu.hidden) return;
            event.stopPropagation();
            open(false);
            opener.focus();
        },
        true
    );
    return { open };
}

const cut_off = e => [e, ...e.querySelectorAll('*')].some(x => x.scrollWidth > x.clientWidth && getComputedStyle(x).overflowX !== 'visible');
/** Whether both its ends can be seen: not scrolled out of its row, nor under what lies over it (the tabs' arrows). */
function ends_show(e) {
    const { left, right, top, height } = e.getBoundingClientRect();
    return [left + 2, right - 2].every(x => e.contains(document.elementFromPoint(x, top + height / 2)));
}
const letters = s => s.replace(/[^\p{L}\p{N}]+/gu, '') || s.trim();
/** Whether `words` can be read in full in `e`, whatever stands next to them or between them (a ▾, a colon). */
const reads = (e, words) => [e, ...e.querySelectorAll('*')].some(x => letters(x.textContent).includes(letters(words)) && !cut_off(x) && ends_show(x));

/** Shows each `title` in the page's look, and at once, as the browser's own comes late (#519). Only a tab's waits a moment, not to flash as the mouse passes over the row (#539). The title is off its element while the mouse is on it, so that only one shows. */
export function tooltips() {
    const GAP = 6;
    const TAB_WAIT_MS = 300;
    const tip = make('div', { id: 'tip', hidden: true });
    tip.setAttribute('aria-hidden', 'true');
    document.body.append(tip);
    let on = null;
    let words = '';
    let x = 0;
    let timer = null;
    /** The words last shown. */
    let shown = '';
    /** The words clicked away: they stay away until the mouse is on something else, also when the click draws their element anew. */
    let done = null;
    /** Where the mouse last was. An element drawn anew under it is reported as if the mouse came to it. */
    let spot = '';
    const spot_of = event => `${event.clientX} ${event.clientY}`;

    function hide() {
        clearTimeout(timer);
        timer = null;
        tip.hidden = true;
        tip.textContent = '';
    }
    function leave() {
        hide();
        watch.disconnect();
        // Unless the page has set another since
        if (on && !on.hasAttribute('title')) on.title = words;
        on = null;
    }
    function show(wait_ms = 0) {
        words = on.title;
        on.removeAttribute('title');
        // What set the title is known by now: taking it off isn't a change to follow
        watch.takeRecords();
        if (words !== done) done = null;
        // Nothing to add to words that can be read in full
        if (!words || words === done || reads(on, words)) return hide();
        if (wait_ms) timer = setTimeout(place, wait_ms);
        // Already waiting: it shows these words then
        else if (!timer) place();
    }
    function place() {
        timer = null;
        shown = words;
        tip.textContent = words;
        tip.hidden = false;
        const at = on.getBoundingClientRect();
        const { width, height } = tip.getBoundingClientRect();
        // Under the middle of a button, but under the mouse on a wide row
        const middle = at.width > 240 ? x : at.left + at.width / 2;
        const below = at.bottom + GAP;
        const top = below + height > innerHeight - GAP ? Math.max(GAP, at.top - GAP - height) : below;
        tip.style.left = `${Math.max(GAP, Math.min(middle - width / 2, document.documentElement.clientWidth - width - GAP))}px`;
        tip.style.top = `${top}px`;
    }
    const watch = new MutationObserver(() => {
        // Gone or hidden under the mouse, by a lock for one: its words go too
        if (!on.isConnected || !on.getClientRects().length) leave();
        else if (on.hasAttribute('title')) show();
    });

    document.addEventListener('pointerover', event => {
        if (event.pointerType !== 'mouse') return;
        const e = event.target.closest('[title]');
        // Still on it: its own title is off, so the nearest one may be further out
        if (on?.contains(event.target) && (!e || e.contains(on))) return;
        leave();
        if (!e) {
            if (spot_of(event) !== spot) done = null;
            return;
        }
        on = e;
        x = event.clientX;
        watch.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['title', 'hidden'] });
        // A tab drawn anew under a mouse that stays put had its wait
        const had_it = spot_of(event) === spot && e.title === shown;
        show(e.closest('.tab') && !had_it ? TAB_WAIT_MS : 0);
    });
    document.addEventListener('pointermove', event => (spot = spot_of(event)), { passive: true });
    document.documentElement.addEventListener('pointerleave', () => {
        leave();
        done = null;
    });
    for (const what of ['pointerdown', 'keydown', 'scroll', 'wheel'])
        document.addEventListener(
            what,
            event => {
                // The chat scrolls by itself while Claude writes: only a scroll that moves the element counts
                if (!on || (what === 'scroll' && !event.target.contains(on))) return;
                done = words;
                hide();
            },
            { capture: true, passive: true }
        );
    window.addEventListener('blur', hide);
}
