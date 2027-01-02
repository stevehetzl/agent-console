// What the page's `/` finds: the commands and skills Claude Code itself lists, so there's nothing to keep up to date
// here but what this page does differently. Tested in test/full-find.test.mjs.

/** The page does these itself (say() in page/chat.js), so they do something else than Claude Code says. */
const OWN = { clear: 'Start a new chat', close: 'Close this tab and take the chat off Running. The chat stays.', model: 'Pick the model and effort', effort: 'Pick the model and effort' };
/** The page's alone: Claude Code doesn't list one. */
const CLOSE = { name: 'close', description: OWN.close };
/** For a terminal's own looks, or never meant to be typed. */
const HIDDEN = new Set(['color', 'focus', 'heapdump', 'workflow-launch-exec']);
const GONE = /^(\(removed\)|Renamed to )/;
const MAX_ABOUT = 200;

/** Claude Code's list as the page needs it, the page's own first, in OWN's order. */
export function read_commands(rows) {
    const shown = [...rows.filter(r => r.name !== CLOSE.name), CLOSE]
        .filter(r => !HIDDEN.has(r.name) && !r.name.startsWith('__') && !GONE.test(r.description))
        // `menuDescription`, a short one, isn't in the SDK's types, and not every command has it
        .map(r => ({ name: r.name, aliases: r.aliases ?? [], about: (OWN[r.name] ?? r.menuDescription ?? r.description).split('\n')[0].slice(0, MAX_ABOUT) }));
    const is_own = c => Object.hasOwn(OWN, c.name);
    const order = Object.keys(OWN);
    return [...shown.filter(is_own).sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name)), ...shown.filter(c => !is_own(c))];
}

/** Those whose name, or another name they go by, has `words` in it. `whole`: it's typed in full, so Enter sends it. */
export function fitting(commands, words) {
    const wanted = words.toLowerCase();
    const score = name => {
        const at = name.toLowerCase();
        if (at === wanted) return 0;
        if (at.startsWith(wanted)) return 1;
        return at.split(/[:-]/).some(part => part.startsWith(wanted)) ? 2 : at.includes(wanted) ? 3 : 4;
    };
    return commands
        .map(c => ({ ...c, score: Math.min(...[c.name, ...c.aliases].map(score)) }))
        .filter(c => c.score < 4)
        .sort((a, b) => a.score - b.score)
        .map(({ name, about, score }) => ({ put: `/${name}`, label: `/${name}`, about, ...(score === 0 ? { whole: true } : {}) }));
}
