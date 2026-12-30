// The page in the console's frame. It holds the unlock's token for this tab only.
import { render } from '/markdown.js';

const $ = id => document.getElementById(id);
const KEY = 'full-token';
const CHAT = 'full-chat';
const DRAFT = 'full-draft';
const FILES = 'full-files';
const MAX_FILE = 50 * 1024 * 1024;
const MAX_FILES = 20;
const make = (tag, props = {}, ...children) => {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...children);
    return e;
};
const token = () => sessionStorage.getItem(KEY);
let chat = sessionStorage.getItem(CHAT);
let unlocked = false;

/** `body`: what to send as JSON, or a file as it is. */
async function call(url, body) {
    const res = await fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: token() ? { authorization: `Bearer ${token()}` } : {},
        body: body instanceof Blob ? body : body && JSON.stringify(body)
    }).catch(() => null);
    if (!res) throw new Error('The Mac mini isn’t answering.');
    const value = await res.json();
    if (res.status === 401) show();
    if (!res.ok) throw new Error(value.error);
    return value;
}

// The lock

async function show() {
    const now = await call('/api/status').catch(() => null);
    if (now && !now.unlocked) sessionStorage.removeItem(KEY);
    unlocked = !!now?.unlocked;
    $('unlock').hidden = !now || unlocked;
    $('lock').hidden = !now?.open_on;
    for (const id of ['chats', 'log', 'say']) $(id).hidden = !unlocked;
    $('state').textContent = !now ? 'The Mac mini isn’t answering.' : unlocked ? '' : now.open_on ? `Unlocked on ${now.open_on}, not here.` : 'Locked';
    if (unlocked) {
        if (!text.value) {
            text.value = sessionStorage.getItem(DRAFT) ?? '';
            grow();
        }
        if (!attached.length) {
            attached = JSON.parse(sessionStorage.getItem(FILES) ?? '[]');
            show_attached();
        }
        if (!watching) watch();
        list();
    } else if (now) {
        // Locked: what was said must not stay on the screen
        leave();
        clear();
        $('chats').replaceChildren();
        text.value = '';
        sessionStorage.removeItem(DRAFT);
        attached = [];
        show_attached();
        for (const url of pictures.values()) url.then(URL.revokeObjectURL, () => {});
        pictures.clear();
    }
}

let popup = null;
$('unlock').addEventListener('click', () => {
    // In a window of its own, whose address the owner can see and no other page can frame
    popup = window.open('/unlock', 'full-unlock', 'popup,width=440,height=520');
    if (!popup) $('state').textContent = 'Your browser blocked the unlock window. Allow pop-ups for this page.';
});
$('lock').addEventListener('click', async () => {
    const done = await call('/api/lock', {}).catch(() => null);
    sessionStorage.removeItem(KEY);
    await show();
    if (done && done.stopped === null) $('state').textContent = 'Locked, but Claude’s runner didn’t answer: check the mini.';
});
window.addEventListener('message', event => {
    // Only from the unlock window itself: the console's messages are never listened to
    if (event.origin !== location.origin || event.source !== popup || typeof event.data?.token !== 'string') return;
    sessionStorage.setItem(KEY, event.data.token);
    show();
});

// The chats

async function list() {
    const { chats } = await call('/api/chats').catch(() => ({}));
    // Not while it's open: the choices would move under the pointer
    if (!chats || document.activeElement === $('chats')) return;
    if (chat && !chats.some(c => c.id === chat)) open_chat(null);
    $('chats').replaceChildren(
        make('option', { value: '', textContent: 'New chat' }),
        ...chats.map(c => make('option', { value: c.id, textContent: `${c.waiting ? '❓ ' : c.working ? '● ' : ''}${c.title}` }))
    );
    $('chats').value = chat ?? '';
}
function open_chat(id) {
    chat = id;
    if (id) sessionStorage.setItem(CHAT, id);
    else sessionStorage.removeItem(CHAT);
    leave();
    clear();
    if (id) watch();
}
$('chats').addEventListener('change', () => {
    open_chat($('chats').value || null);
    $('chats').blur();
    $('text').focus();
});

// One chat, as it happens

let watching = null;
function leave() {
    watching?.abort();
    watching = null;
}
async function watch() {
    if (!chat) return;
    const mine = (watching = new AbortController());
    try {
        const res = await fetch(`/api/watch?chat=${encodeURIComponent(chat)}`, {
            headers: { authorization: `Bearer ${token()}` },
            signal: mine.signal
        });
        if (res.ok) {
            // The whole chat comes again, so a dropped line can't leave a gap
            clear();
            const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
            let rest = '';
            while (true) {
                const { done, value } = await reader.read();
                if (done || watching !== mine) break;
                const lines = (rest + value).split('\n');
                rest = lines.pop();
                const low = at_end();
                for (const line of lines) if (line) add(JSON.parse(line));
                if (low) to_end();
            }
        }
    } catch {
        // Dropped: tried again below
    }
    if (watching !== mine) return;
    setTimeout(() => {
        if (watching !== mine) return;
        watching = null;
        if (unlocked) show();
    }, 2000);
}

const log = $('log');
const at_end = () => log.scrollHeight - log.scrollTop - log.clientHeight < 80;
const to_end = () => (log.scrollTop = log.scrollHeight);
const tools = new Map();
const cards = new Map();
let draft = null;

function clear() {
    log.replaceChildren();
    tools.clear();
    cards.clear();
    draft = null;
    set_working(false);
}
function set_working(working) {
    // A stopped reply is never finished: the next one starts its own
    if (!working) draft = null;
    $('stop').hidden = !working;
    log.classList.toggle('working', working);
}

const show_item = {
    delta({ text }) {
        if (!draft) log.append((draft = make('div', { className: 'claude' })));
        draft.dataset.text = (draft.dataset.text ?? '') + text;
        draft.replaceChildren(...render(draft.dataset.text));
    },
    text({ text }) {
        const e = draft ?? make('div', { className: 'claude' });
        draft = null;
        e.replaceChildren(...render(text));
        log.append(e);
    },
    you({ text, files = [] }) {
        const e = make('div', { className: 'you' }, text);
        if (files.length) e.append(make('div', { className: 'files' }, ...files.map(sent_file)));
        log.append(e);
    },
    note: ({ text, failed }) => log.append(make('p', { className: failed ? 'note failed' : 'note', textContent: text })),
    tool({ id, name, about }) {
        const short = name.replace(/^mcp__(.+?)__/, (_, server) => `${server.replace(/^claude-in-chrome$/, 'Chrome')}: `);
        const e = make('details', { className: 'tool running' }, make('summary', {}, make('b', { textContent: short }), ` ${about}`));
        tools.set(id, e);
        log.append(e);
    },
    tool_done({ id, failed, out }) {
        const e = tools.get(id);
        if (!e) return;
        e.classList.remove('running');
        e.classList.toggle('failed', failed);
        if (out) e.append(make('pre', { textContent: out }));
    },
    ask({ id, name, title, why, input }) {
        const answer = allow => () => reply(id, { allow });
        card(
            id,
            make('p', {}, make('b', { textContent: title || `Allow ${name}?` })),
            make('pre', { textContent: input }),
            ...(why ? [make('p', { className: 'note', textContent: why })] : []),
            make(
                'div',
                { className: 'row' },
                make('button', { type: 'button', textContent: 'Allow', onclick: answer(true) }),
                make('button', { type: 'button', textContent: 'Don’t allow', onclick: answer(false) })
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
                make('button', { textContent: 'Answer' }),
                make('button', { type: 'button', textContent: 'Skip', onclick: () => reply(id, { allow: false }) })
            )
        );
        form.addEventListener('submit', event => {
            event.preventDefault();
            reply(id, { allow: true, answers: Object.fromEntries(read.map(r => r())) });
        });
        card(id, form);
    },
    answered({ id, how }) {
        const e = cards.get(id);
        if (!e) return;
        const words = { allowed: 'Allowed', denied: 'Not allowed', stopped: 'Stopped' };
        e.querySelectorAll('.row, .problem').forEach(x => x.remove());
        e.querySelectorAll('input').forEach(x => (x.disabled = true));
        e.append(make('p', { className: 'note', textContent: words[how] ?? how }));
        e.classList.add('done');
    },
    state({ working }) {
        set_working(working);
        list();
    }
};
const add = item => show_item[item.kind]?.(item);

function card(id, ...children) {
    const e = make('div', { className: 'card' }, ...children);
    cards.set(id, e);
    log.append(e);
}
async function reply(id, answer) {
    const e = cards.get(id);
    e.querySelectorAll('.problem').forEach(x => x.remove());
    await call('/api/answer', { chat, id, ...answer }).catch(problem => e.append(make('p', { className: 'problem', textContent: problem.message })));
}

// Files

/** What's in the box to go with the next message: `{ id, name }`, and `sending` until the mini has it. */
let attached = [];
/** Pictures by their file's id: each is fetched once, as the page alone holds the unlock. */
const pictures = new Map();
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
const type_of = name => TYPES[name.split('.').pop().toLowerCase()];

async function fetch_picture({ id, name }) {
    const res = await fetch(`/api/file?id=${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${token()}` } });
    if (!res.ok) throw new Error('gone');
    return URL.createObjectURL(new Blob([await res.arrayBuffer()], { type: type_of(name) }));
}
/** A picture, or the file's name in its place when it can't be shown. */
function picture(file) {
    const img = make('img', { alt: file.name });
    if (!pictures.has(file.id)) pictures.set(file.id, fetch_picture(file));
    const failed = () => img.replaceWith(make('span', { textContent: file.name }));
    img.addEventListener('error', failed);
    pictures.get(file.id).then(url => (img.src = url), () => {
        pictures.delete(file.id);
        failed();
    });
    return img;
}
function sent_file(file) {
    if (!type_of(file.name)) return make('span', { className: 'file', textContent: `📎 ${file.name}` });
    const e = make('button', { type: 'button', className: 'picture', title: file.name }, picture(file));
    e.addEventListener('click', () => e.classList.toggle('whole'));
    return e;
}
function show_attached() {
    $('attached').hidden = !attached.length;
    $('attached').replaceChildren(
        ...attached.map(file => {
            const remove = make('button', { type: 'button', textContent: '✕' });
            remove.setAttribute('aria-label', `Remove ${file.name}`);
            remove.addEventListener('click', () => {
                drop_file(file);
                file.let_go?.();
            });
            const seen = !file.sending && type_of(file.name) ? [picture(file)] : [];
            const className = file.sending ? 'file sending' : 'file';
            return make('span', { className }, ...seen, make('span', { textContent: file.name }), remove);
        })
    );
    // A reload keeps those the mini has
    sessionStorage.setItem(FILES, JSON.stringify(attached.filter(f => !f.sending)));
}
function drop_file(file) {
    attached = attached.filter(f => f !== file);
    show_attached();
}
function attach(chosen) {
    if (!unlocked) return;
    for (const f of chosen) {
        const why = attached.length >= MAX_FILES ? `At most ${MAX_FILES} files a message.` : f.size > MAX_FILE ? `${f.name} is over 50 MB.` : null;
        if (why) {
            problem(why);
            if (attached.length >= MAX_FILES) break;
            continue;
        }
        const file = { name: f.name };
        const sent = call(`/api/file?name=${encodeURIComponent(f.name)}`, f)
            .then(({ id, name }) => {
                Object.assign(file, { id, name, sending: null });
                show_attached();
                return true;
            })
            .catch(e => {
                // Taken out by hand, or by the lock: nobody waits for it
                if (attached.includes(file)) problem(`${f.name} wasn’t attached: ${e.message}`);
                drop_file(file);
                return false;
            });
        // Taking it out ends the wait for it, too
        file.sending = Promise.race([sent, new Promise(done => (file.let_go = () => done(true)))]);
        attached.push(file);
    }
    show_attached();
}
function problem(words) {
    add({ kind: 'note', failed: true, text: words });
    to_end();
}

$('attach').addEventListener('click', () => $('pick').click());
$('pick').addEventListener('change', () => {
    attach([...$('pick').files]);
    // So that the same file can be picked again
    $('pick').value = '';
    text.focus();
});
document.addEventListener('paste', event => {
    const { files, types } = event.clipboardData;
    // Cells and formatted text come with a picture of themselves: the words are what's meant
    if (!files.length || (types.includes('text/plain') && types.includes('text/html'))) return;
    event.preventDefault();
    attach([...files]);
});
const has_files = event => event.dataTransfer?.types.includes('Files');
document.addEventListener('dragover', event => {
    if (!has_files(event)) return;
    event.preventDefault();
    document.body.classList.add('dropping');
});
document.addEventListener('dragleave', event => event.relatedTarget || document.body.classList.remove('dropping'));
document.addEventListener('drop', event => {
    // Always: the browser would open the file in place of the page
    if (!has_files(event)) return;
    event.preventDefault();
    document.body.classList.remove('dropping');
    attach([...event.dataTransfer.files]);
});

// Saying something

const text = $('text');
const grow = () => {
    text.style.height = 'auto';
    text.style.height = `${text.scrollHeight + 2}px`;
};
text.addEventListener('input', () => {
    grow();
    // A reload keeps what wasn't sent yet
    sessionStorage.setItem(DRAFT, text.value);
});
text.addEventListener('keydown', event => {
    // On a phone, Return is a new line
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || matchMedia('(pointer: coarse)').matches) return;
    event.preventDefault();
    $('say').requestSubmit();
});
$('say').addEventListener('submit', async event => {
    event.preventDefault();
    const words = text.value;
    // Another chat may be picked while files are on their way
    const to = chat;
    if ((!words.trim() && !attached.length) || $('send').disabled) return;
    // As in the terminal: a new chat
    if (/^\/(clear|new)\s*$/.test(words)) {
        text.value = '';
        sessionStorage.removeItem(DRAFT);
        $('chats').value = '';
        return open_chat(null);
    }
    $('send').disabled = true;
    // While files are still on their way: what's typed now would be lost
    text.readOnly = true;
    try {
        const with_it = [...attached];
        // One that failed has said so: the message waits for the owner to look
        if ((await Promise.all(with_it.map(f => f.sending ?? true))).includes(false)) return;
        const files = with_it.filter(f => attached.includes(f));
        if (!words.trim() && !files.length) return;
        const sent = await call('/api/send', { chat: to, text: words, files: files.map(f => f.id) });
        attached = attached.filter(f => !files.includes(f));
        show_attached();
        text.value = '';
        sessionStorage.removeItem(DRAFT);
        grow();
        if (chat === to) {
            if (sent.chat !== to) open_chat(sent.chat);
            to_end();
        }
        list();
    } catch (e) {
        problem(e.message);
    } finally {
        $('send').disabled = false;
        text.readOnly = false;
    }
});
$('stop').addEventListener('click', () => call('/api/stop', { chat }).catch(e => add({ kind: 'note', failed: true, text: e.message })));

show();
setInterval(show, 30_000);
