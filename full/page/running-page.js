// The list of what runs by itself, in a small frame of its own: what the count in the console's header opens.
import { $, tooltips } from '/dom.js';
import { running_list } from '/running.js';

const KEY = 'full-token';
const token = () => localStorage.getItem(KEY);
/** Its height, that a chat was picked, Esc pressed or the focus gone: never a name. Only the consoles may frame this page (its CSP). */
const tell_console = said => parent !== window && parent.postMessage({ full_running: said }, '*');

async function call(url, body) {
    const res = await fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: token() ? { authorization: `Bearer ${token()}` } : {},
        body: body && JSON.stringify(body)
    }).catch(() => null);
    if (!res) throw new Error('The Mac mini isn’t answering.');
    const value = await res.json();
    if (res.status === 401) throw new Error('Locked');
    if (!res.ok) throw new Error(value.error);
    return value;
}
function state(words) {
    $('state').textContent = words ?? '';
    $('state').hidden = !words;
    $('running').hidden = !!words;
}
const list = running_list($('running'), {
    open_chat(id) {
        // The chat's own frame takes it from here (chat.js): every frame in the browser's tab shares this
        sessionStorage.setItem('full-picked', id);
        tell_console('open');
    },
    stop_task: (chat, task) => call('/api/stop-task', { chat, task }).then(show),
    end: chat => call('/api/end', { chat }).then(show),
    lost: () => $('running').focus()
});
async function show() {
    try {
        const { chats, places, folders, in_tabs } = await call('/api/chats');
        list.show(chats, places, folders[0], in_tabs);
        state();
    } catch (e) {
        // Locked, or not known: no name stays behind
        list.clear();
        state(e.message);
    }
}
document.addEventListener('keydown', event => event.key === 'Escape' && tell_console('close'));
window.addEventListener('blur', () => tell_console('left'));
new ResizeObserver(() => tell_console(Math.ceil(document.body.getBoundingClientRect().height))).observe(document.body);
// Unlocked or locked in the chat's frame or another tab (null: all of it was cleared)
window.addEventListener('storage', event => event.storageArea === localStorage && (event.key === KEY || event.key === null) && show());
document.addEventListener('visibilitychange', () => !document.hidden && show());
setInterval(() => !document.hidden && show(), 5000);
tooltips();
show();
