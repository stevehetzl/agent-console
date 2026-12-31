// The projects ticked for a chat, in a row under the tabs, as in the console's old chat (components/projects-dropdown.tsx).
import { $, make } from '/dom.js';

/** `change(names)`: other projects were ticked. Returns `show(names, ticked)` and `close()`. */
export function projects_row(change) {
    const [button, menu] = [$('projects-button'), $('projects-menu')];
    let names = [];
    let ticked = [];
    let look = '';

    const box = (words, checked, on_change) => {
        const input = make('input', { type: 'checkbox', checked, onchange: on_change });
        return make('label', {}, input, words);
    };
    function draw() {
        const at = [...menu.querySelectorAll('input')].indexOf(document.activeElement);
        const all = names.length > 0 && ticked.length === names.length;
        const every = box('All projects', all, () => change(all ? [] : names));
        every.className = 'all';
        every.firstChild.indeterminate = !all && ticked.length > 0;
        menu.replaceChildren(
            ...names.map(name => box(name, ticked.includes(name), () => change(names.filter(n => (n === name) !== ticked.includes(n))))),
            every,
            make('p', { textContent: 'Pick projects to search with # and @.' })
        );
        if (at >= 0) menu.querySelectorAll('input')[at]?.focus();
    }
    /** All the names, or how many when they don't fit. */
    function say() {
        const words = ticked.join(', ');
        const put = w => button.replaceChildren(w, ...(ticked.length ? [' ▾'] : []));
        put(words || '+ Add projects');
        if (button.scrollWidth > button.clientWidth) put(`${ticked.length} project${ticked.length === 1 ? '' : 's'}`);
        button.title = words;
        button.setAttribute('aria-label', words ? `Projects: ${words}` : 'Add projects');
    }
    function open(is) {
        menu.hidden = !is;
        button.setAttribute('aria-expanded', String(is));
        if (is) menu.querySelector('input')?.focus();
    }
    button.addEventListener('click', () => open(menu.hidden));
    document.addEventListener('pointerdown', event => !$('projects').contains(event.target) && open(false));
    $('projects').addEventListener('focusout', event => event.relatedTarget && !$('projects').contains(event.relatedTarget) && open(false));
    // Taken first, wherever the focus is: Esc would also stop Claude
    document.addEventListener(
        'keydown',
        event => {
            if (event.key !== 'Escape' || menu.hidden) return;
            event.stopPropagation();
            open(false);
            button.focus();
        },
        true
    );
    new ResizeObserver(say).observe($('projects'));
    return {
        show(all, chosen) {
            if (look === (look = JSON.stringify([all, chosen]))) return;
            names = all;
            ticked = chosen;
            draw();
            say();
        },
        close: () => open(false)
    };
}
