// The pane beside the chat: an image Claude showed (images.js) or a file to edit (edit.js). On a narrow screen it covers the chat.
import { $, button, icon, make } from '/dom.js';

const WIDTH = 'full-chat-width';

/**
 * The line between the chat and the pane (#531): dragged, or moved by the arrow keys, it sets the chat's width, kept in this
 * browser. A double click brings the usual one back. style.css keeps both wide enough, also in a smaller window.
 */
function pane_edge() {
    const chat = document.querySelector('main');
    const edge = make('div', { id: 'pane-edge', hidden: true, tabIndex: 0 });
    edge.setAttribute('role', 'separator');
    edge.setAttribute('aria-orientation', 'vertical');
    edge.setAttribute('aria-label', 'Width of the chat');
    const now = () => chat.getBoundingClientRect().width;
    const say = () => edge.setAttribute('aria-valuenow', Math.round((100 * now()) / chat.parentElement.clientWidth));
    /** In pixels; 0 is the usual width. */
    function set(width) {
        document.body.classList.toggle('sized', width > 0);
        document.body.style.setProperty('--chat-width', `${width}px`);
        say();
    }
    function keep(width) {
        set(width);
        // What it came to, within the limits
        localStorage.setItem(WIDTH, Math.round(now()));
    }
    let grip = 0;
    // No text is selected, and the focus stays where it was
    edge.addEventListener('mousedown', event => event.preventDefault());
    edge.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        grip = event.clientX - now();
        edge.setPointerCapture(event.pointerId);
    });
    edge.addEventListener('pointermove', event => edge.hasPointerCapture(event.pointerId) && keep(Math.max(1, event.clientX - grip)));
    edge.addEventListener('dblclick', () => {
        localStorage.removeItem(WIDTH);
        set(0);
    });
    edge.addEventListener('keydown', event => {
        const step = { ArrowLeft: -24, ArrowRight: 24 }[event.key];
        if (!step || event.altKey || event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        keep(Math.max(1, now() + step));
    });
    return { edge, open: () => set(Number(localStorage.getItem(WIDTH)) || 0) };
}

/** `closed()` has the focus go back to the chat; `changed(open)` says it opened or closed. */
export function side_pane({ closed, changed }) {
    const pane = $('pane');
    const { edge, open: open_edge } = pane_edge();
    pane.before(edge);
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
        pane.hidden = edge.hidden = false;
        document.body.classList.add('with-pane');
        open_edge();
        changed(true);
    }
    /** `back`: the owner closed it, so the focus goes back to the chat. */
    function close(back = false) {
        if (pane.hidden) return;
        pane.hidden = edge.hidden = true;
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
            if (at !== edge && !pane.contains(at) && (!covers || document.querySelector('header').contains(at))) return;
            if (event.key === 'Escape') close(true);
            else if (at === edge || !view.key?.(event)) return;
            event.preventDefault();
            event.stopPropagation();
        },
        true
    );
    return { show, close, shows: other => !!view && view === other };
}
