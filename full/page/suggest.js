// The menu over the message box: tickets after a `#`, projects and files after an `@`, commands after a `/`.
import { make } from '/dom.js';
import { put_in, take_out, word_at } from '/words.js';

/** `ask(sign, words)`: what fits, `[{ put, label, about, more, whole }]` (`whole`: typed in full, so Enter sends it), or `{ project, label, about }` for one to `add(project)`. `changed()`: the box has new text. `send()`: Enter was meant to send it. */
export function suggestions({ box, list, ask, add, changed, send }) {
    let word = null;
    let items = [];
    let picked = 0;
    /** Goes up with each question: a late answer to an earlier one is dropped. */
    let asked = 0;
    /** What's listed answers what's typed. */
    let fresh = false;
    /** The key pressed before the answer came. */
    let pick_when_here = null;
    /** Where the word starts whose menu was closed with Esc. */
    let closed = null;

    function hide() {
        asked++;
        items = [];
        word = null;
        list.hidden = true;
        list.replaceChildren();
        box.removeAttribute('aria-activedescendant');
        box.setAttribute('aria-expanded', 'false');
    }
    function note(words) {
        items = [];
        list.replaceChildren(make('p', { className: 'note', textContent: words }));
        list.hidden = false;
    }
    function mark() {
        [...list.children].forEach((e, i) => e.setAttribute('aria-selected', String(i === picked)));
        list.children[picked].scrollIntoView({ block: 'nearest' });
        box.setAttribute('aria-activedescendant', `suggest-${picked}`);
    }
    function draw() {
        picked = 0;
        list.dataset.sign = word.sign;
        list.replaceChildren(
            ...items.map(({ label, about }, i) => {
                const row = make('div', { id: `suggest-${i}`, className: 'suggest-row' }, make('span', { className: 'label', textContent: label }));
                if (about) row.append(make('span', { className: 'about', textContent: about }));
                row.setAttribute('role', 'option');
                row.addEventListener('click', () => pick(i));
                return row;
            })
        );
        list.hidden = false;
        box.setAttribute('aria-expanded', 'true');
        mark();
    }
    /** Enter sends it as it is: typed in full, with nothing stuck to its end. */
    const is_whole = i => items[i].whole && !/^\S/.test(box.value.slice(word.end));
    function pick(i) {
        const { put, more, project } = items[i];
        const next = project ? take_out(box.value, word) : put_in(box.value, word, put, more);
        hide();
        box.value = next.text;
        box.focus();
        box.setSelectionRange(next.caret, next.caret);
        changed();
        if (project) add(project);
        if (more) update();
    }
    async function update() {
        // While a message is being sent
        if (box.readOnly) return hide();
        const at = box.selectionStart === box.selectionEnd ? word_at(box.value, box.selectionStart) : null;
        if (!at) closed = null;
        if (!at || at.start === closed) return hide();
        if (word && word.sign === at.sign && word.words === at.words && word.start === at.start && word.end === at.end) return;
        const mine = ++asked;
        word = at;
        fresh = false;
        pick_when_here = null;
        const slow = setTimeout(() => mine === asked && !items.length && note('Looking…'), 300);
        try {
            const found = await ask(at.sign, at.words);
            if (mine !== asked) return;
            items = found;
            fresh = true;
            if (!items.length) {
                const sends = pick_when_here === 'Enter';
                hide();
                return sends && send();
            }
            if (pick_when_here === 'Enter' && is_whole(0)) {
                hide();
                return send();
            }
            draw();
            if (pick_when_here) pick(0);
        } catch (e) {
            if (mine === asked) note(e.message);
        } finally {
            clearTimeout(slow);
        }
    }

    box.addEventListener('input', update);
    box.addEventListener('click', update);
    box.addEventListener('keyup', event => ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) && update());
    box.addEventListener('blur', hide);
    // Or the box would lose the caret, and the menu with it
    list.addEventListener('pointerdown', event => event.preventDefault());
    list.addEventListener('mousedown', event => event.preventDefault());
    return {
        hide,
        /** Whether the menu took this key. */
        key(event) {
            if (list.hidden || event.isComposing) return false;
            const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
            const takes = (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey) || event.key === 'Tab';
            if (event.key === 'Escape') {
                closed = word.start;
                hide();
            } else if (!items.length || (!by && !takes)) return false;
            else if (by) {
                picked = (picked + by + items.length) % items.length;
                mark();
            } else if (fresh && event.key === 'Enter' && is_whole(picked)) {
                hide();
                return false;
            } else if (fresh) pick(picked);
            else pick_when_here = event.key;
            event.preventDefault();
            // Esc would also stop Claude
            event.stopPropagation();
            return true;
        }
    };
}
