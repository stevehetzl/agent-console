// In the pane: a file Claude asked the owner to edit (full/README.md). A `.env` file shows as its names, and a value only once it's asked for.
// What's typed is kept in this page alone, until it's saved, the page loads again or it's locked: never in the browser's storage.
import { button, make } from '/dom.js';

/** No spelling help, which may send the words away, and nothing a browser or a password manager keeps. */
function field(props) {
    const e = make('textarea', { autocomplete: 'off', spellcheck: false, autocapitalize: 'off', ...props });
    for (const name of ['autocorrect', 'writingsuggestions']) e.setAttribute(name, name === 'autocorrect' ? 'off' : 'false');
    for (const name of ['data-1p-ignore', 'data-lpignore', 'data-bwignore']) e.setAttribute(name, 'true');
    return e;
}
const one_line = e => {
    e.style.height = 'auto';
    e.style.height = `${e.scrollHeight + 2}px`;
};

/** `pane`: pane.js's. `call(url, body)` asks the mini. `tell(words)` says something outside the pane. */
export function edit_view({ pane, call, tell }) {
    /** What was opened and isn't saved, by the card's id. */
    const drafts = new Map();
    let asked = 0;
    /** A card opened while its save still ran: `{ id, at }`. */
    let waiting = null;

    /** `cleared`: emptied before the file was opened again, so the empty box is meant. */
    const is_changed = row => (row.known === null ? row.value.trim() !== '' || row.cleared : row.value !== row.known);
    const is_dirty = draft => (draft.read.kind === 'env' ? draft.rows.some(is_changed) : draft.text !== draft.was);

    function new_draft(edit, chat, read, old) {
        const draft = { edit, chat, read };
        if (read.kind === 'text') return Object.assign(draft, { text: read.text.replace(/\r\n/g, '\n'), was: read.text.replace(/\r\n/g, '\n') });
        const there = new Map(read.names.map(n => [n.name, n]));
        const was = old?.rows.filter(is_changed) ?? [];
        const row = name => {
            const typed = was.find(r => r.name === name);
            const empty = !there.get(name) || there.get(name).empty;
            return { name, is_new: !there.has(name), empty, known: null, value: typed?.value ?? '', cleared: !!typed && !typed.value.trim() && !empty };
        };
        draft.rows = [...new Set([...edit.names, ...there.keys(), ...was.filter(r => r.value.trim()).map(r => r.name)])].map(row);
        return draft;
    }

    /** The pane closed or shows something else: what's on its way isn't shown. What was typed stays, and a value that was only looked at goes. */
    function left() {
        asked++;
        for (const [id, draft] of drafts) {
            if (!is_dirty(draft)) drafts.delete(id);
            else for (const row of draft.rows ?? []) if (!is_changed(row)) Object.assign(row, { known: null, value: '' });
        }
    }

    /** `edit`: a card's. `chat`: whose card it is, which is told once it's saved. */
    async function open(edit, chat) {
        left();
        const mine = asked;
        const kept = drafts.get(edit.id);
        if (kept?.saving) {
            waiting = { id: edit.id, at: mine };
            return show_words(edit, 'Saving…');
        }
        if (kept && is_dirty(kept)) return show(kept, 'This isn’t saved yet: what you typed is still here.');
        show_words(edit, 'Opening…');
        await load(edit, chat, mine);
    }
    async function load(edit, chat, mine, old, words) {
        try {
            const read = await call(`/api/edit?id=${encodeURIComponent(edit.id)}`);
            // Closed, locked or another opened meanwhile
            if (mine !== asked) return;
            const draft = new_draft(edit, chat, read, old);
            drafts.set(edit.id, draft);
            show(draft, words);
        } catch (e) {
            if (mine === asked) show_words(edit, e.message, true);
        }
    }
    function show_words(edit, words, failed = false) {
        const body = make('div', { className: 'edit', tabIndex: 0 }, make('p', { className: failed ? 'problem' : 'note', textContent: words }));
        body.firstChild.setAttribute('role', failed ? 'alert' : 'status');
        pane.show({ label: 'Edit a file', title: edit.file, body, tools: make('div', { className: 'bar tools' }) });
        body.focus();
    }

    /** `how`: `failed`, or `stale` for a file that changed, when the words are about that. */
    function show(draft, words, how) {
        const { edit, read } = draft;
        const mine = asked;
        const said = make('div', { className: 'said-of-it' });
        said.setAttribute('role', 'status');
        const save = button('Save', { className: 'main', title: 'Save (⌘S or Ctrl+S)', onclick: () => send() });
        const body = make('div', { className: 'edit', tabIndex: -1 }, said);
        const say = (text, failed = false, ...more) => said.replaceChildren(...(text ? [make('p', { className: failed ? 'problem' : 'note', textContent: text }), ...more] : []));
        /** Closed or on to another while it saved: how that went still has to be said. */
        const elsewhere = text => tell(`${edit.file}: ${text}`);
        const update = () => {
            const off = !!draft.saving || !is_dirty(draft);
            // A disabled button loses the focus, and outside the pane Esc stops Claude
            if (off && save === document.activeElement) body.focus();
            save.disabled = off;
            // What's typed while it saves would be lost
            for (const e of body.querySelectorAll('textarea')) e.readOnly = !!draft.saving;
        };
        const say_stale = words => say(words, true, again(draft));

        async function send() {
            if (draft.saving || !is_dirty(draft)) return;
            draft.saving = true;
            update();
            say('Saving…');
            const what = read.kind === 'env' ? { changes: Object.fromEntries(draft.rows.filter(is_changed).map(r => [r.name, r.value])) } : { text: draft.text };
            let done = null;
            let failed = null;
            try {
                done = await call('/api/edit', { id: edit.id, chat: draft.chat, version: read.version, ...what });
                if (done.stale) failed = 'The file changed on the mini since you opened it, so nothing was saved.';
            } catch (e) {
                failed = `Not saved. ${e.message}`;
            }
            draft.saving = false;
            const here = mine === asked;
            // Closed meanwhile and opened again, which waits for this
            const waits = waiting?.id === edit.id && waiting.at === asked;
            if (failed) {
                if (here) {
                    update();
                    if (done) say_stale(failed);
                    else say(failed, true);
                } else if (waits) show(draft, failed, done ? 'stale' : 'failed');
                else elsewhere(failed);
                return;
            }
            drafts.delete(edit.id);
            const left = [done.problem, done.untold && `Claude wasn’t told: ${done.untold}`, !done.saved && 'It has that value already, so nothing was written.'].filter(Boolean);
            const words = `${done.saved ? 'Saved. ' : ''}${left.join(' ')}`;
            if (!here && !waits) {
                if (left.length) elsewhere(words);
            } else if (left.length) show_words(edit, words, !!done.saved);
            else pane.close(true);
        }
        const again = old =>
            button(read.kind === 'env' ? 'Open it again, with what you typed' : 'Open it again, without your changes', {
                title: '',
                onclick: () => load(edit, old.chat, ++asked, old, read.kind === 'env' ? 'Opened again. Look, then save.' : 'Opened again.')
            });

        if (read.kind === 'env') {
            const row_of = row => env_row(row, { update, send, show_value: () => call('/api/edit-value', { id: edit.id, name: row.name, version: read.version }), say, say_stale });
            const first = draft.rows.filter(r => edit.names.includes(r.name) || (!edit.names.length));
            const others = draft.rows.filter(r => !first.includes(r));
            body.append(...first.map(row_of));
            if (others.length) {
                const more = make('details', { open: others.some(is_changed) }, make('summary', { textContent: `${others.length} other ${others.length === 1 ? 'name' : 'names'}` }), ...others.map(row_of));
                // Measured once they show
                more.addEventListener('toggle', () => more.querySelectorAll('textarea').forEach(one_line));
                body.append(more);
            }
            if (!draft.rows.length) body.append(make('p', { className: 'note', textContent: 'It has no names yet.' }));
            if (read.differ.length) body.append(make('p', { className: 'note', textContent: `The project’s copy and its original differ in ${read.differ.join(', ')}. Only what you change is written to both.` }));
        } else {
            const text = field({ className: 'whole', value: draft.text, wrap: 'off', oninput: () => ((draft.text = text.value), update()) });
            text.setAttribute('aria-label', edit.file);
            body.classList.add('of-text');
            body.append(text);
        }
        const where = read.original ? (read.copies > 1 ? 'Saves the original in Dropbox, and the project’s copy' : 'Saves the original in Dropbox') : 'Saves the file on the mini';
        const key = event => {
            if (event.key.toLowerCase() !== 's' || !(event.metaKey || event.ctrlKey)) return false;
            send();
            return true;
        };
        pane.show({ label: 'Edit a file', title: edit.file, body, tools: make('div', { className: 'bar tools' }, make('span', { className: 'where', textContent: where }), save), key });
        if (how === 'stale') say_stale(words);
        else say(words, !!how);
        update();
        body.querySelectorAll('textarea:not(.whole)').forEach(one_line);
        const start = body.querySelector('textarea');
        if (!start) return body.focus();
        if (read.kind === 'text') {
            const before = draft.text.split('\n').slice(0, (edit.line ?? 1) - 1);
            const at = Math.min(draft.text.length, before.join('\n').length + (before.length ? 1 : 0));
            start.setSelectionRange(at, at);
            start.focus();
            // A few lines above it too
            start.scrollTop = Math.max(0, before.length - 4) * parseFloat(getComputedStyle(start).lineHeight);
        } else start.focus();
    }

    /** One name: its value hidden until it's shown, or typed over without that. */
    function env_row(row, { update, send, show_value, say, say_stale }) {
        const input = field({ rows: 1, value: row.value });
        input.id = `edit-${row.name}`;
        const label = make('label', { htmlFor: input.id, textContent: row.name });
        const side = button('Show', { title: '' });
        function draw() {
            input.placeholder = row.cleared ? 'Will be emptied' : row.known !== null ? 'Empty' : row.is_new ? 'New: not in the file yet' : row.empty ? 'Empty' : 'Hidden. Type to replace it';
            const changed = is_changed(row);
            side.textContent = changed ? 'Undo' : row.known === null ? 'Show' : 'Hide';
            side.setAttribute('aria-label', `${side.textContent} ${row.name}`);
            side.hidden = !changed && row.empty;
            input.classList.toggle('changed', changed);
            one_line(input);
            update();
        }
        side.addEventListener('click', async () => {
            if (input.readOnly) return;
            if (is_changed(row) || row.known !== null) {
                // Undone or hidden: as it was when the file opened
                Object.assign(row, { known: null, value: '', cleared: false });
                input.value = '';
                input.focus();
                return draw();
            }
            // Before the button loses the focus: outside the pane Esc stops Claude
            input.focus();
            side.disabled = true;
            try {
                const { value, stale } = await show_value();
                if (!input.isConnected || is_changed(row)) return;
                if (stale) return say_stale('The file changed on the mini since you opened it.');
                input.value = value;
                // As the box has it: it ends every line the same way
                row.known = row.value = input.value;
                input.focus();
            } catch (e) {
                say(e.message, true);
            } finally {
                side.disabled = false;
                draw();
            }
        });
        input.addEventListener('input', () => {
            row.value = input.value;
            draw();
        });
        input.addEventListener('keydown', event => {
            // As in the chat's box. A value of several lines takes its lines
            if (event.key !== 'Enter' || event.shiftKey || event.isComposing || input.value.includes('\n')) return;
            event.preventDefault();
            send();
        });
        draw();
        return make('div', { className: 'value' }, label, input, side);
    }

    addEventListener('beforeunload', event => [...drafts.values()].some(is_dirty) && event.preventDefault());
    return {
        open,
        left,
        /** Locked: nothing typed stays. */
        clear() {
            asked++;
            drafts.clear();
        }
    };
}
