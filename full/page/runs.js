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
/** What a closed tab leaves behind, or null. */
export function still_running(chat) {
    if (!chat?.live) return null;
    const { replying, tasks } = chat.live;
    const what = [replying && 'Claude’s reply', tasks.length && `${tasks.length} background task${tasks.length === 1 ? '' : 's'}`].filter(Boolean);
    return what.length ? `Still running in “${chat.title}”: ${what.join(' and ')}.` : null;
}
