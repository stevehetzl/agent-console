// One chat's messages, steps and cards on the page.
import { button, icon, make } from '/dom.js';
import { code_block, render } from '/markdown.js';
import { EDIT, SHOW, step, summary } from '/steps.js';

/** `queued`: where messages Claude hasn't read yet wait, under the log; `send_now(id)` has it read one. `answer(id, answer)` sends an approval's or question's answer; `sent_file(file)` shows a file; `picture(file)` makes an image's element; `open_image(file)` shows one Claude showed in the pane, `open_edit(edit)` a file Claude asked to have edited, and `on_images()` says there are more or none; `on_state(working)`. */
export function chat_log(log, { queued, send_now, answer, sent_file, picture, open_image, open_edit, on_images, on_state }) {
    const tools = new Map();
    const cards = new Map();
    const unread = new Map();
    /** Every image Claude showed, in order. */
    const images = [];
    let draft = null;
    let steps = null;

    function clear() {
        log.replaceChildren();
        queued.replaceChildren();
        unread.clear();
        tools.clear();
        cards.clear();
        images.length = 0;
        draft = null;
        steps = null;
    }
    /** Anything but a step ends the run of steps before it. */
    function put(e) {
        steps = null;
        log.append(e);
        return e;
    }

    function new_steps() {
        const words = make('span', { className: 'words' });
        const head = make('button', { type: 'button', className: 'head' }, icon('chevron'), words);
        const box = make('div', { className: 'steps folded one' }, head);
        const list = [];
        const update = () => {
            const failed = list.filter(s => s.failed).length;
            words.replaceChildren(summary(list.map(s => s.name)), ...(failed ? [make('span', { className: 'failed', textContent: ` · ${failed} failed` })] : []));
            box.classList.toggle('one', list.length === 1);
        };
        const unfold = () => head.setAttribute('aria-expanded', String(!box.classList.toggle('folded')));
        head.setAttribute('aria-expanded', 'false');
        head.addEventListener('click', unfold);
        return { box, list, update };
    }

    async function send_answer(id, given) {
        const e = cards.get(id);
        e.querySelectorAll('.problem').forEach(x => x.remove());
        e.querySelectorAll('.row button').forEach(x => (x.disabled = true));
        await answer(id, given).catch(problem => {
            e.append(make('p', { className: 'problem', textContent: problem.message }));
            e.querySelectorAll('.row button').forEach(x => (x.disabled = false));
        });
    }
    function card(id, title, ...body) {
        const e = make('div', { className: 'card' }, make('p', { className: 'title', textContent: title }), ...body);
        cards.set(id, e);
        put(e);
    }
    /** All that a tool would do, a part at a time: none is left out. */
    function whole(name, input) {
        // Without colours: a wrong guess could grey out, as a comment, something that will run
        if (name === 'Bash') return [code_block(input)];
        let parts;
        try {
            parts = Object.entries(JSON.parse(input));
        } catch {
            return [code_block(input)];
        }
        const as_diff = { old_string: '-', new_string: '+' };
        return parts.flatMap(([key, value]) => {
            const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
            const mark = name === 'Edit' && typeof value === 'string' && as_diff[key];
            const shown = mark ? code_block(text.replace(/^/gm, mark), 'diff') : code_block(text);
            return [make('p', { className: 'key', textContent: key.replace(/_/g, ' ') }), shown];
        });
    }

    function said({ text, files = [] }) {
        const e = make('div', { className: 'you' }, make('div', { className: 'said', textContent: text }));
        if (files.length) e.lastChild.append(make('div', { className: 'files' }, ...files.map(sent_file)));
        return e;
    }

    function shown_image(file) {
        const img = picture(file);
        img.alt = '';
        const e = button(`Open ${file.caption || file.name}`, { onclick: () => open_image(file) }, img, make('span', { textContent: file.caption || file.name }));
        // A tall one comes in late, and pushes the end down
        img.addEventListener('load', on_state);
        return e;
    }

    const show_item = {
        delta({ text }) {
            if (!draft) draft = { e: put(make('div', { className: 'claude' })), text: '', due: false };
            draft.text += text;
            if (draft.due) return;
            // Many pieces come between two pictures of the screen: drawn once for each
            draft.due = true;
            const mine = draft;
            requestAnimationFrame(() => {
                mine.due = false;
                if (draft === mine) mine.e.replaceChildren(...render(mine.text));
                on_state();
            });
        },
        text({ text }) {
            const e = draft?.e ?? put(make('div', { className: 'claude' }));
            draft = null;
            e.replaceChildren(...render(text));
        },
        queued(item) {
            const e = said(item);
            const now = button('Send now', { title: 'Send now (Ctrl+Enter): ends what Claude is doing', onclick: () => send_now(item.id) });
            e.lastChild.append(make('div', { className: 'wait' }, 'Queued until Claude’s next step', now));
            unread.set(item.id, e);
            queued.append(e);
        },
        you(item) {
            unread.get(item.id)?.remove();
            unread.delete(item.id);
            const e = put(said(item));
            if (item.unread) e.lastChild.append(make('div', { className: 'wait' }, 'Claude stopped before reading this'));
        },
        note: ({ text, failed }) => put(make('p', { className: failed ? 'note failed' : 'note', textContent: text })),
        tool({ id, name, about }) {
            const { verb, what } = step(name, about);
            const row = make('details', { className: 'tool running' }, make('summary', { title: about }, make('b', { textContent: verb }), ` ${what}`));
            if (!steps) {
                const mine = new_steps();
                put(mine.box);
                steps = mine;
            }
            const one = { name, row, group: steps };
            steps.list.push(one);
            steps.box.append(row);
            steps.update();
            tools.set(id, one);
        },
        tool_done({ id, failed, out }) {
            const one = tools.get(id);
            if (!one) return;
            one.failed = failed;
            one.row.classList.remove('running');
            one.row.classList.toggle('failed', failed);
            one.row.append(make('pre', { textContent: out || 'No output.' }));
            one.group.update();
        },
        shown({ id, images: more }) {
            // Another tool's output may look the same
            if (tools.get(id)?.name !== SHOW) return;
            put(make('div', { className: 'shown' }, ...more.map(shown_image)));
            images.push(...more);
            on_images();
        },
        edit({ tool, ...edit }) {
            if (tools.get(tool)?.name !== EDIT) return;
            put(
                make(
                    'div',
                    { className: 'to-edit' },
                    make('p', { className: 'title' }, icon('file'), edit.file),
                    ...(edit.names.length ? [make('p', { className: 'names', textContent: edit.names.join(', ') })] : []),
                    make('div', { className: 'claude' }, ...render(edit.note)),
                    button('Open', { title: `Edit ${edit.file}`, onclick: () => open_edit(edit) })
                )
            );
        },
        ask({ id, name, title, why, input }) {
            const { verb, what } = step(name);
            card(
                id,
                title || (name === 'Bash' ? 'Claude wants to run a command' : `Claude wants to use ${name.startsWith('mcp__') ? `${verb}: ${what}` : name}`),
                ...whole(name, input),
                ...(why ? [make('p', { className: 'note', textContent: why })] : []),
                make(
                    'div',
                    { className: 'row' },
                    button('Allow', { className: 'main', title: '', onclick: () => send_answer(id, { allow: true }) }),
                    button('Don’t allow', { title: '', onclick: () => send_answer(id, { allow: false }) })
                )
            );
        },
        question({ id, questions }) {
            const read = [];
            const fields = questions.map((q, i) => {
                const group = make('fieldset', {}, make('legend', { textContent: q.question }));
                const kind = q.multiSelect ? 'checkbox' : 'radio';
                const picks = q.options.map(o => {
                    const pick = make('input', { type: kind, name: `${id}-${i}`, value: o.label });
                    const words = make('span', {}, make('b', { textContent: o.label }), o.description ? ` ${o.description}` : '');
                    group.append(make('label', {}, pick, words));
                    return pick;
                });
                const other = make('input', { type: 'text', placeholder: 'Something else' });
                other.setAttribute('aria-label', `Something else: ${q.question}`);
                // Words of their own replace a single choice, and add to several
                if (!q.multiSelect) {
                    other.addEventListener('input', () => picks.forEach(p => (p.checked = false)));
                    picks.forEach(p => p.addEventListener('change', () => (other.value = '')));
                }
                group.append(other);
                read.push(() => [q.question, [...picks.filter(p => p.checked).map(p => p.value), other.value.trim()].filter(Boolean).join(', ')]);
                return group;
            });
            const form = make(
                'form',
                {},
                ...fields,
                make(
                    'div',
                    { className: 'row' },
                    make('button', { className: 'main', textContent: 'Answer' }),
                    button('Skip', { title: '', onclick: () => send_answer(id, { allow: false }) })
                )
            );
            form.addEventListener('submit', event => {
                event.preventDefault();
                send_answer(id, { allow: true, answers: Object.fromEntries(read.map(r => r())) });
            });
            card(id, 'Claude has a question', form);
        },
        answered({ id, how }) {
            const e = cards.get(id);
            if (!e) return;
            const words = { allowed: 'Allowed', denied: 'Not allowed', stopped: 'Stopped' };
            const asked = e.querySelector('legend')?.textContent;
            const first = e.querySelector('pre')?.textContent.trim().split('\n')[0];
            e.querySelectorAll('.row, .problem').forEach(x => x.remove());
            e.querySelectorAll('input').forEach(x => (x.disabled = true));
            // One line of it stays, and the rest under it
            const line = make('summary', {}, make('b', { textContent: words[how] ?? how }), ` ${asked ?? first ?? ''}`);
            e.replaceChildren(make('details', {}, line, ...e.childNodes));
            e.classList.add('done', words[how] && how !== 'allowed' ? 'no' : 'yes');
        }
    };

    return {
        clear,
        images: () => images,
        add: item => show_item[item.kind]?.(item),
        /** A stopped reply is never finished, nor is a step that was cut off: neither goes on later. */
        end_reply() {
            // What came since the last picture of the screen: nothing follows to show it
            if (draft?.due) draft.e.replaceChildren(...render(draft.text));
            draft = null;
            for (const { row } of tools.values()) row.classList.remove('running');
        },
        /** The message that has waited longest for Claude to read it. */
        next_queued: () => unread.keys().next().value,
        waiting: () => log.querySelector('.card:not(.done)')
    };
}
