// The page in the console's frame. It holds the unlock's token for this tab only.
const $ = id => document.getElementById(id);
const KEY = 'full-token';

async function show() {
    const token = sessionStorage.getItem(KEY);
    const res = await fetch('/api/status', { headers: token ? { authorization: `Bearer ${token}` } : {} }).catch(() => null);
    const now = res?.ok ? await res.json() : null;
    if (now && !now.unlocked) sessionStorage.removeItem(KEY);
    $('unlock').hidden = !now || now.unlocked;
    $('lock').hidden = !now?.open_on;
    $('state').textContent = !now
        ? 'The Mac mini isn’t answering.'
        : now.unlocked
          ? `Unlocked on ${now.device} until ${new Date(now.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`
          : now.open_on
            ? `Unlocked on ${now.open_on}, not here.`
            : 'Locked';
}

let popup = null;
$('unlock').addEventListener('click', () => {
    // In a window of its own, whose address the owner can see and no other page can frame
    popup = window.open('/unlock', 'full-unlock', 'popup,width=440,height=520');
    if (!popup) $('state').textContent = 'Your browser blocked the unlock window. Allow pop-ups for this page.';
});
$('lock').addEventListener('click', async () => {
    sessionStorage.removeItem(KEY);
    await fetch('/api/lock', { method: 'POST' }).catch(() => null);
    show();
});
window.addEventListener('message', event => {
    // Only from the unlock window itself: the console's messages are never listened to
    if (event.origin !== location.origin || event.source !== popup || typeof event.data?.token !== 'string') return;
    sessionStorage.setItem(KEY, event.data.token);
    show();
});
show();
setInterval(show, 30_000);
