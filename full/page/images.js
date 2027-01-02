// In the pane: one image Claude showed, or one attached to a message, large, and the way to the others.
import { button, icon, make } from '/dom.js';

const STEP = 1.25;
const [LEAST, MOST] = [0.1, 8];

/** `pane`: pane.js's. `picture(file)` makes an image's element; `shown()` is every image of this chat, in order. */
export function image_view({ pane, picture, shown }) {
    let file = null;
    let img = null;
    let view = null;
    /** The images it's one of. */
    let among = shown;
    /** How large, of its own size. Null: as wide as the pane, and no larger than it is. */
    let zoom = null;

    const count = make('span', { className: 'count' });
    const before = button('Previous image', { onclick: () => go(-1) }, icon('chevron'));
    const after = button('Next image', { onclick: () => go(1) }, icon('chevron'));
    const smaller = button('Smaller', { onclick: () => set_zoom(size() / STEP) }, '−');
    const larger = button('Larger', { onclick: () => set_zoom(size() * STEP) }, '+');
    const fit = button('Fit', { title: 'As wide as the pane', onclick: () => set_zoom(null) });
    const box = make('div', { className: 'image', tabIndex: 0 });
    before.className = 'before';
    const tools = make('div', { className: 'bar tools' }, before, count, after, make('span', { className: 'gap' }), smaller, fit, larger);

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
    const place = () => among().findIndex(f => f.id === file?.id);
    function show_tools() {
        const at = place();
        const all = among().length;
        // While the chat is read again it has none for a moment
        count.textContent = at < 0 ? '' : `${at + 1} of ${all}`;
        disable(before, at <= 0);
        disable(after, at < 0 || at === all - 1);
        disable(fit, !zoom);
    }
    function go(by) {
        const next = among()[place() + by];
        if (place() >= 0 && next) open(next);
    }
    function key(event) {
        // One that's zoomed in scrolls with the arrows
        const by = !zoom && { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        if (by) go(by);
        return !!by;
    }
    function open(next) {
        const had = pane.shows(view) && document.activeElement;
        file = next;
        zoom = null;
        img = picture(file);
        img.alt = file.caption || file.name;
        box.classList.remove('zoomed');
        box.replaceChildren(img);
        box.setAttribute('aria-label', img.alt);
        pane.show((view = { label: 'Image', title: img.alt, body: box, tools, key }));
        box.scrollTo(0, 0);
        // Put in the page again, a button lost it
        if (had) had.focus();
        show_tools();
    }
    return {
        /** `others()`: the images it's one of, when that's not those Claude showed. */
        open(next, others = shown) {
            among = others;
            open(next);
            box.focus();
        },
        /** More were shown, or the chat was read again. */
        update: () => pane.shows(view) && show_tools(),
        /** Locked: nothing of it stays. */
        clear() {
            file = img = view = null;
            among = shown;
            box.replaceChildren();
            box.removeAttribute('aria-label');
        }
    };
}
