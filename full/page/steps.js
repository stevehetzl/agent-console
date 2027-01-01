// What Claude did, in few words: "Read 3 files, ran 2 commands". Pure, tested in test/full-page.test.mjs.

const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const files = verb => n => `${verb} ${many(n, 'file')}`;
const KINDS = {
    read: files('read'),
    edit: files('edited'),
    write: files('wrote'),
    run: n => `ran ${many(n, 'command')}`,
    search: n => `searched ${many(n, 'time')}`,
    web: n => `searched the web ${many(n, 'time')}`,
    page: n => `read ${many(n, 'web page')}`,
    helper: n => `started ${many(n, 'helper')}`,
    skill: n => `used ${many(n, 'skill')}`,
    show: () => 'showed images',
    ask_edit: n => `asked for ${many(n, 'edit')}`,
    tools: () => 'looked up tools'
};
/** The tool Claude shows images with (runner/show.mjs). */
export const SHOW = 'mcp__console__show_images';
/** The tool Claude asks the owner to edit a file with (runner/edit.mjs). */
export const EDIT = 'mcp__console__ask_for_edit';
/** A tool's name: its kind above, and the word for one of them. */
const TOOLS = {
    Read: ['read', 'Read'],
    Edit: ['edit', 'Edited'],
    MultiEdit: ['edit', 'Edited'],
    NotebookEdit: ['edit', 'Edited'],
    Write: ['write', 'Wrote'],
    Bash: ['run', 'Ran'],
    Grep: ['search', 'Searched for'],
    Glob: ['search', 'Searched for'],
    WebSearch: ['web', 'Searched the web for'],
    WebFetch: ['page', 'Read'],
    Agent: ['helper', 'Helper'],
    Task: ['helper', 'Helper'],
    Skill: ['skill', 'Skill'],
    [SHOW]: ['show', 'Showed'],
    [EDIT]: ['ask_edit', 'Asked you to edit'],
    ToolSearch: ['tools', 'Looked up tools']
};
const FILES = new Set(['read', 'edit', 'write', 'ask_edit']);
const server_of = name => {
    if (name === SHOW || name === EDIT) return null;
    const m = /^mcp__(.+?)__(.+)$/.exec(name);
    return m && [m[1] === 'claude-in-chrome' ? 'Chrome' : m[1].replace(/^(claude_ai|plugin)_/, '').replace(/_/g, ' '), m[2].replace(/_/g, ' ')];
};

/** One step: `{ verb, what }`. A file goes by its name; the whole path is in the row's title. */
export function step(name, about = '') {
    const server = server_of(name);
    if (server) return { verb: server[0], what: `${server[1]}${about && about !== '{}' ? ` ${about}` : ''}` };
    if (!Object.hasOwn(TOOLS, name)) return { verb: name, what: about };
    const [kind, verb] = TOOLS[name];
    return { verb, what: FILES.has(kind) ? about.split('/').pop() : about };
}

/** Several, by their tools' names, each kind where it first came. */
export function summary(names) {
    const counts = new Map();
    for (const name of names) {
        const server = server_of(name);
        const key = server ? `used ${server[0]}` : Object.hasOwn(TOOLS, name) ? TOOLS[name][0] : `used ${name}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const parts = [...counts].map(([key, n]) => (KINDS[key] ? KINDS[key](n) : `${key}${n > 1 ? ` ${n} times` : ''}`));
    const all = parts.join(', ');
    return all && all[0].toUpperCase() + all.slice(1);
}

/** How long ago, for the list of chats. */
export function ago(at, now = Date.now()) {
    const m = Math.floor((now - at) / 60_000);
    if (m < 1) return 'now';
    if (m < 60) return `${m}m`;
    return m < 24 * 60 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 60 / 24)}d`;
}
