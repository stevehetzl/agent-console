// What the console's Settings shows under Chat, in a frame of its own: how many chats run at once.
import { $, make } from '/dom.js';

const KEY = 'full-token';
const token = () => localStorage.getItem(KEY);

async function call(url, body) {
    const res = await fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: token() ? { authorization: `Bearer ${token()}` } : {},
        body: body && JSON.stringify(body)
    }).catch(() => null);
    if (!res) throw new Error('The Mac mini isn’t answering.');
    const value = await res.json();
    if (res.status === 401) throw Object.assign(new Error('Locked. Unlock the chat, and this shows here.'), { locked: true });
    if (!res.ok) throw new Error(value.error);
    return value;
}
function state(words) {
    $('state').textContent = words ?? '';
    $('state').hidden = !words;
    $('set').hidden = !!words;
}
function problem(words) {
    $('problem').textContent = words ?? '';
    $('problem').hidden = !words;
}
function draw({ places, most }) {
    $('places').replaceChildren(...Array.from({ length: most }, (_, i) => make('option', { value: String(i + 1), textContent: String(i + 1) })));
    $('places').value = String(places);
    problem();
    state();
}
const show = () => call('/api/places').then(draw, e => state(e.message));

$('places').addEventListener('change', async () => {
    const places = Number($('places').value);
    $('places').disabled = true;
    try {
        draw(await call('/api/places', { places }));
    } catch (e) {
        // What holds is shown again, with why the new one doesn't
        await show();
        if (!e.locked) problem(e.message);
    }
    $('places').disabled = false;
    $('places').focus();
});
// Unlocked or locked in the chat's frame or another tab (null: all of it was cleared)
window.addEventListener('storage', event => (event.key === KEY || event.key === null) && show());
document.addEventListener('visibilitychange', () => !document.hidden && show());
show();
