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
