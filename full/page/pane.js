// The pane beside the chat: one image Claude showed, large, and the way to the others. On a narrow screen it covers the chat.
import { $, button, icon, make } from '/dom.js';

const STEP = 1.25;
const [LEAST, MOST] = [0.1, 8];

/** `picture(file)` makes an image's element; `shown()` is every image of this chat, in order; `closed()` has the focus go back. */
export function image_pane({ picture, shown, closed }) {
    const pane = $('pane');
    let file = null;
    let img = null;
    /** How large, of its own size. Null: as wide as the pane, and no larger than it is. */
    let zoom = null;

    const title = make('p', { className: 'title' });
    const count = make('span', { className: 'count' });
    const before = button('Previous image', { onclick: () => go(-1) }, icon('chevron'));
    const after = button('Next image', { onclick: () => go(1) }, icon('chevron'));
    const smaller = button('Smaller', { onclick: () => set_zoom(size() / STEP) }, '−');
    const larger = button('Larger', { onclick: () => set_zoom(size() * STEP) }, '+');
    const fit = button('Fit', { title: 'As wide as the pane', onclick: () => set_zoom(null) });
    const close_it = button('Close', { title: 'Close (Esc)', onclick: () => close(true) }, icon('close'));
    const box = make('div', { className: 'image', tabIndex: 0 });
    before.className = 'before';
    pane.append(
        make('div', { className: 'bar' }, title, close_it),
        box,
        make('div', { className: 'bar tools' }, before, count, after, make('span', { className: 'gap' }), smaller, fit, larger)
    );

    const size = () => (img?.naturalWidth ? img.clientWidth / img.naturalWidth : 1);
    function set_zoom(to) {
        if (!img?.naturalWidth) return;
        // A very wide one fits at less than the least
        zoom = to && Math.min(MOST, Math.max(Math.min(LEAST, size()), to));
        // What's in the middle stays there
        const [x, y] = [(box.scrollLeft + box.clientWidth / 2) / box.scrollWidth, (box.scrollTop + box.clientHeight / 2) / box.scrollHeight];
        img.style.width = zoom ? `${img.naturalWidth * zoom}px` : '';
        box.classList.toggle('zoomed', !!zoom);
        box.scrollLeft = x * box.scrollWidth - box.clientWidth / 2;
        box.scrollTop = y * box.scrollHeight - box.clientHeight / 2;
        show_tools();
    }
    /** A disabled button loses the focus, and outside the pane Esc stops Claude. */
    function disable(e, is) {
        if (is && e === document.activeElement) box.focus();
        e.disabled = is;
    }
    const place = () => shown().findIndex(f => f.id === file?.id);
    function show_tools() {
        const at = place();
        const all = shown().length;
        // While the chat is read again it has none for a moment
        count.textContent = at < 0 ? '' : `${at + 1} of ${all}`;
        disable(before, at <= 0);
        disable(after, at < 0 || at === all - 1);
        disable(fit, !zoom);
    }
    function go(by) {
        const next = shown()[place() + by];
        if (place() >= 0 && next) open(next);
    }
    function open(next) {
        file = next;
        zoom = null;
        img = picture(file);
        img.alt = file.caption || file.name;
        title.textContent = title.title = file.caption || file.name;
        box.classList.remove('zoomed');
        box.replaceChildren(img);
        box.scrollTo(0, 0);
        box.setAttribute('aria-label', img.alt);
        pane.hidden = false;
        document.body.classList.add('with-pane');
        show_tools();
    }
    /** `back`: the owner closed it, so the focus goes back to the chat. */
    function close(back = false) {
        if (pane.hidden) return;
        pane.hidden = true;
        document.body.classList.remove('with-pane');
        file = img = null;
        title.textContent = title.title = '';
        box.replaceChildren();
        box.removeAttribute('aria-label');
        if (back) closed();
    }
    // So a click anywhere in it keeps the focus in it. Safari doesn't focus a button that's clicked
    pane.tabIndex = -1;
    pane.addEventListener('click', () => pane.hidden || pane.contains(document.activeElement) || box.focus());
    // Taken first, as Esc also stops Claude: in the pane, or where it covers the chat
    document.addEventListener(
        'keydown',
        event => {
            if (pane.hidden) return;
            const covers = getComputedStyle(pane).position === 'absolute';
            const at = document.activeElement;
            // The menus of the header stay in reach above it, and close by Esc themselves
            if (!pane.contains(at) && (!covers || document.querySelector('header').contains(at))) return;
            if (event.key === 'Escape') close(true);
            // One that's zoomed in scrolls with the arrows
            else if (!zoom && event.key === 'ArrowLeft') go(-1);
            else if (!zoom && event.key === 'ArrowRight') go(1);
            else return;
            event.preventDefault();
            event.stopPropagation();
        },
        true
    );
    return {
        open(next) {
            open(next);
            box.focus();
        },
        close,
        /** More were shown, or the chat was read again. */
        update: () => pane.hidden || show_tools()
    };
}
