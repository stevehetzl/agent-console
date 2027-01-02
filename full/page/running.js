// What runs on the mini, with an open tab or not: the header's Running menu, and the same list in the
// console's own (running-page.js).
import { $, button, make } from '/dom.js';
import { counts, running_rows } from '/runs.js';
import { ago } from '/steps.js';

const WORDS = { waiting: 'waits for you', working: 'working', tasks: 'in the background', idle: 'idle' };

/** The list, in `menu`. `lost()`: takes the focus when what had it is gone. `lock()`: with it, the list ends with a Lock for every device. */
export function running_list(menu, { open_chat, stop_task, end, lost, lock }) {
    let look = '';
    let last = null;
    let trouble = '';
    /** Whether Lock was clicked once: it stops everything, so it takes two. */
    let sure = false;

    /** A button that does `work` once, and says what went wrong. `key`: what it acts on. */
    function act(key, words, about, work) {
        const b = button(words, { title: about });
        b.dataset.key = key;
        b.setAttribute('aria-label', about);
        b.addEventListener('click', async () => {
            b.disabled = true;
            trouble = '';
            await work().catch(e => (trouble = e.message));
            // The same words as last time would draw nothing
            b.disabled = false;
            if (last) draw(...last);
        });
        return b;
    }
    function row(c, usual, in_tab) {
        const mark = make('span', { className: `mark ${c.state}` });
        mark.setAttribute('aria-hidden', 'true');
        const where = c.projects.join(', ') || (c.folder === usual ? '' : c.folder);
        const open = make(
            'button',
            { type: 'button', className: 'name', title: c.title, onclick: () => open_chat(c.id) },
            mark,
            make('span', { className: 'title', textContent: c.title }),
            ...(where ? [make('span', { className: 'where', textContent: where })] : []),
            make('span', { className: 'ago', textContent: `${WORDS[c.state]} ${ago(c.live.since)}` })
        );
        open.dataset.key = `open ${c.id}`;
        const close = c.state === 'idle' ? [act(`close ${c.id}`, 'Close', `Close ${c.title}: the chat stays, its place is free`, () => end(c.id))] : [];
        return make(
            'div',
            { className: in_tab ? 'run in-tab' : 'run' },
            make('div', { className: 'line' }, open, ...close),
            ...c.live.tasks.map(t =>
                make(
                    'div',
                    { className: 'line task' },
                    make('span', { className: 'title', title: t.about, textContent: t.about || 'A background task' }),
                    make('span', { className: 'ago', textContent: ago(t.at) }),
                    act(`stop ${c.id} ${t.id}`, 'Stop', `Stop ${t.about || 'this task'}`, () => stop_task(c.id, t.id))
                )
            )
        );
    }
    const lock_row = () =>
        make(
            'div',
            { className: 'line lock' },
            make('span', { className: 'title', textContent: sure ? 'What runs stops too.' : 'Every device' }),
            act('lock', sure ? 'Lock and stop all' : 'Lock', sure ? 'Lock every device and stop what runs' : 'Lock every device', async () => {
                if (!sure) return void (sure = true);
                sure = false;
                await lock();
            })
        );
    /** `in_tabs`: the ids of the chats with an open tab. */
    function draw(chats, places, usual, in_tabs = []) {
        const rows = running_rows(chats);
        // Only what changed: a button must not move from under the pointer
        const now = JSON.stringify([trouble, sure, places, rows.map(r => [r.id, r.title, r.state, in_tabs.includes(r.id), r.projects, ago(r.live.since), r.live.tasks.map(t => [t.id, ago(t.at)])])]);
        if (look === (look = now)) return;
        // By what it acts on, never by its place: Enter mustn't end another one
        const focused = menu.contains(document.activeElement) && document.activeElement.dataset.key;
        menu.replaceChildren(
            make('p', { className: 'head' }, make('span', { textContent: 'Running' }), make('span', { textContent: `${rows.length} of ${places} places` })),
            ...(trouble ? [make('p', { className: 'problem', textContent: trouble })] : []),
            ...(rows.length ? rows.map(r => row(r, usual, in_tabs.includes(r.id))) : [make('p', { className: 'note', textContent: 'Nothing is running.' })]),
            ...(lock ? [lock_row()] : [])
        );
        if (!focused) return;
        const same = [...menu.querySelectorAll('button')].find(b => b.dataset.key === focused);
        if (same) same.focus();
        else lost();
    }
    return {
        show(...given) {
            last = given;
            draw(...last);
        },
        /** What went wrong is said until the list is closed. */
        forget() {
            trouble = '';
            sure = false;
        },
        /** Locked: no name stays behind. */
        clear() {
            last = null;
            look = '';
            trouble = '';
            sure = false;
            menu.replaceChildren();
        }
    };
}

export function running_menu({ open_chat, opened, stop_task, end, lock }) {
    const [toggle, menu] = [$('running-button'), $('running')];
    const list = running_list(menu, { open_chat: id => (toggle_menu(false), open_chat(id)), stop_task, end, lock, lost: () => toggle.focus() });
    function toggle_menu(is) {
        menu.hidden = !is;
        toggle.setAttribute('aria-expanded', String(is));
        if (!is) list.forget();
        else opened();
    }
    toggle.addEventListener('click', () => toggle_menu(menu.hidden));
    document.addEventListener('pointerdown', event => {
        if (!menu.hidden && !menu.contains(event.target) && !toggle.contains(event.target)) toggle_menu(false);
    });
    // Taken first, wherever the focus is: Esc would also stop Claude
    document.addEventListener(
        'keydown',
        event => {
            if (event.key !== 'Escape' || menu.hidden) return;
            event.stopPropagation();
            toggle_menu(false);
            toggle.focus();
        },
        true
    );
    return {
        show(chats, places, usual, in_tabs) {
            const { running, waiting } = counts(chats);
            $('running-count').textContent = running || '';
            toggle.classList.toggle('waiting', waiting > 0);
            toggle.classList.toggle('busy', running > 0);
            toggle.setAttribute('aria-label', `Running: ${running}${waiting ? `, ${waiting} waiting for you` : ''}`);
            list.show(chats, places, usual, in_tabs);
        },
        open: toggle_menu,
        /** Locked: no name stays behind. */
        clear() {
            toggle_menu(false);
            list.clear();
            $('running-count').textContent = '';
            toggle.classList.remove('waiting', 'busy');
        }
    };
}
