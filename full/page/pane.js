// The pane beside the chat: an image Claude showed (images.js) or a file to edit (edit.js). On a narrow screen it covers the chat.
import { $, button, icon, make } from '/dom.js';

/** `closed()` has the focus go back to the chat; `changed(open)` says it opened or closed. */
export function side_pane({ closed, changed }) {
    const pane = $('pane');
    let view = null;
    const title = make('p', { className: 'title' });
    const close_it = button('Close', { title: 'Close (Esc)', onclick: () => close(true) }, icon('close'));
    const bar = make('div', { className: 'bar' }, title, close_it);

    /** `view`: `{ label, title, body, tools, key }`: its name, its parts, and `key(event)`, which says whether it took a key. */
    function show(next) {
        view = next;
        pane.setAttribute('aria-label', view.label);
        title.textContent = title.title = view.title;
        pane.replaceChildren(bar, view.body, view.tools);
        pane.hidden = false;
        document.body.classList.add('with-pane');
        changed(true);
    }
    /** `back`: the owner closed it, so the focus goes back to the chat. */
    function close(back = false) {
        if (pane.hidden) return;
        pane.hidden = true;
        document.body.classList.remove('with-pane');
        view = null;
        // Nothing of it stays in the page
        title.textContent = title.title = '';
        pane.replaceChildren();
        changed(false);
        if (back) closed();
    }
    // So a click anywhere in it keeps the focus in it. Safari doesn't focus a button that's clicked
    pane.tabIndex = -1;
    pane.addEventListener('click', () => pane.hidden || pane.contains(document.activeElement) || view.body.focus());
    // Taken first, as Esc also stops Claude: in the pane, or where it covers the chat
    document.addEventListener(
        'keydown',
        event => {
            if (pane.hidden || event.isComposing) return;
            const covers = getComputedStyle(pane).position === 'absolute';
            const at = document.activeElement;
            // The menus of the header stay in reach above it, and close by Esc themselves
            if (!pane.contains(at) && (!covers || document.querySelector('header').contains(at))) return;
            if (event.key === 'Escape') close(true);
            else if (!view.key?.(event)) return;
            event.preventDefault();
            event.stopPropagation();
        },
        true
    );
    return { show, close, shows: other => !!view && view === other };
}
