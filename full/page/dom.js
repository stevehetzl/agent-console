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
