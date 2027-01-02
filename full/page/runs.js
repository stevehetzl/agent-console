// Which chats run and what each is doing, for the Running menu (running.js). Pure, tested in test/full-page.test.mjs.

const ORDER = ['waiting', 'working', 'tasks', 'idle'];

const state = c => (c.waiting ? 'waiting' : c.live.replying ? 'working' : c.live.tasks.length || c.working ? 'tasks' : 'idle');
/** The chats with a session: those that wait for the owner first, the idle ones last. */
export const running_rows = chats =>
    chats
        .filter(c => c.live)
        .map(c => ({ ...c, state: state(c) }))
        .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.live.since - b.live.since);
/** How many are at work, and how many of those wait for the owner. */
export function counts(chats) {
    const rows = running_rows(chats).filter(r => r.state !== 'idle');
    return { running: rows.length, waiting: rows.filter(r => r.state === 'waiting').length };
}
/**
 * Of the chats closed with /close (`closing`, their ids): `idle` can leave the list now, `wait` once they're done. One opened
 * again (`in_tabs`) or with no session is in neither. One the list doesn't have yet waits.
 */
export function leaving(chats, closing, in_tabs) {
    const rows = running_rows(chats);
    const state_of = id => (chats.some(c => c.id === id) ? rows.find(r => r.id === id)?.state : 'new');
    const left = [...closing].filter(id => !in_tabs.includes(id) && state_of(id));
    return { idle: left.filter(id => state_of(id) === 'idle'), wait: left.filter(id => state_of(id) !== 'idle') };
}
/** What a closed tab leaves behind, or null. */
export function still_running(chat) {
    if (!chat?.live) return null;
    const { replying, tasks } = chat.live;
    const what = [replying && 'Claude’s reply', tasks.length && `${tasks.length} background task${tasks.length === 1 ? '' : 's'}`].filter(Boolean);
    return what.length ? `Still running in “${chat.title}”: ${what.join(' and ')}.` : null;
}
