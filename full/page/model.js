// The model and effort of a chat, in a menu under the box.
import { $, make, popover } from '/dom.js';
import { chosen_model, effort_choices, pick_words, with_model } from '/model-words.js';

/** `load()`: the runner's list. `change(pick)`: another was picked. It never fails. `settled()`: show what holds now. Returns `show(pick, tab)`, `load()`, `open()` and `clear()`. */
export function model_menu({ load, change, settled }) {
    const [button, menu] = [$('model-button'), $('model-menu')];
    let list = null;
    let pick = { model: null, effort: null };
    let failed = null;
    let look = '';
    let shown_tab = null;
    /** Picks on their way to the mini. */
    let busy = 0;

    /** Shown at once, so that a next click builds on it. Then what holds, also when it couldn't be set. */
    const set = async next => {
        pick = next;
        draw();
        busy++;
        await change(next);
        if (--busy) return;
        look = '';
        settled();
    };
    const radio = (name, value, checked, next, ...words) => make('label', {}, make('input', { type: 'radio', name, value: value ?? '', checked, onchange: () => set(next) }), ...words);
    const row = (value, name, about) => {
        const e = radio('model', value, pick.model === value, with_model(list, pick, value), make('span', { className: 'name', textContent: name }), make('span', { className: 'about', textContent: about }));
        e.title = `${name}: ${about}`;
        return e;
    };
    const group = (name, className, ...children) => make('fieldset', { className }, make('legend', { textContent: name }), ...children);
    function draw() {
        const words = pick_words(list, pick);
        button.replaceChildren(`${words} ▾`);
        button.title = `Model: ${words}`;
        button.setAttribute('aria-label', `Model: ${words}`);
        if (!list) return menu.replaceChildren(make('p', { className: 'note', textContent: failed ?? 'Loading…' }));
        const at = menu.contains(document.activeElement) ? document.activeElement : null;
        const was_open = menu.querySelector('details')?.open;
        const rows = older => list.models.filter(m => m.older === older).map(m => row(m.id, m.name, m.about));
        const older = make('details', { open: was_open || !!chosen_model(list, pick.model).older }, make('summary', { textContent: 'Older models' }), ...rows(true));
        const efforts = effort_choices(list, pick.model);
        menu.replaceChildren(
            group('Model', 'models', row(null, 'Default', `${list.usual.name}, from Claude Code’s settings`), ...rows(false), ...(older.children.length > 1 ? [older] : [])),
            ...(efforts.length > 1 ? [group('Effort', 'efforts', ...efforts.map(e => radio('effort', e.value, pick.effort === e.value, { ...pick, effort: e.value }, e.words)))] : []),
            make('p', { textContent: 'For this chat, and for new ones.' })
        );
        if (at?.name) [...menu.querySelectorAll('input')].find(i => i.name === at.name && i.value === at.value)?.focus();
        else if (at) menu.querySelector('summary')?.focus();
    }
    async function fetch_list() {
        try {
            const got = await load();
            failed = null;
            if (JSON.stringify(got) === JSON.stringify(list)) return;
            list = got;
        } catch (e) {
            failed = e.message;
        }
        const waited = !menu.hidden && !menu.querySelector('input');
        draw();
        if (waited) focus();
    }
    const focus = () => menu.querySelector('input:checked')?.focus();
    const { open } = popover($('model'), button, menu, () => {
        fetch_list();
        focus();
    });
    // The menu is in the message's form, where Enter on a radio would send what's in the box
    menu.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.target.type !== 'radio') return;
        event.preventDefault();
        open(false);
        button.focus();
    });
    draw();
    return {
        show({ model = null, effort = null }, tab) {
            if (busy && tab === shown_tab) return;
            shown_tab = tab;
            if (look === (look = JSON.stringify([model, effort]))) return;
            pick = { model, effort };
            draw();
        },
        load: fetch_list,
        open: () => open(true),
        /** Locked: what was picked must not stay on the screen. */
        clear() {
            open(false);
            list = failed = null;
            pick = { model: null, effort: null };
            look = '';
            draw();
        }
    };
}
