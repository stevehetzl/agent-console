// Drafts created from the Agent panel, remembered in this browser (#130), so a reload shows a
// created draft as created instead of its Create buttons again. The component
// (components/draft-batch.tsx) reads and writes localStorage under CREATED_KEY, and tells the
// bridge which tickets a conversation filed (#317); these are the rules, pure but for
// `send_created`, which takes its `fetch`, tested in test/draft-created.test.mjs.

/** The localStorage key. */
export const CREATED_KEY = 'agent-created';

/** The most entries kept, newest first. */
export const CREATED_MAX = 200;

/**
 * @typedef {{ repo: string, number: number, url: string, existing: boolean }} Created
 * @typedef {Created & { key: string, body: string }} Entry
 */

/**
 * The entry's key: the conversation, the draft's repo and its original title (the one in the
 * stored reply, not an edited one). Null without a conversation id: nothing is remembered.
 */
export function created_key(conversation, repo, title) {
    if (!conversation) return null;
    return JSON.stringify([String(conversation), repo || '', String(title ?? '')]);
}

/** The stored list from its JSON text; anything malformed is left out. */
export function parse_created(raw) {
    let v;
    try {
        v = JSON.parse(raw || '[]');
    } catch {
        return [];
    }
    if (!Array.isArray(v)) return [];
    return v.filter(
        e =>
            e &&
            typeof e === 'object' &&
            typeof e.key === 'string' &&
            typeof e.repo === 'string' &&
            Number.isInteger(e.number) &&
            typeof e.url === 'string' &&
            typeof e.body === 'string'
    ).map(e => ({ key: e.key, repo: e.repo, number: e.number, url: e.url, existing: !!e.existing, body: e.body }));
}

/** The saved entry for a draft of this conversation, or null. */
export function find_created(list, conversation, repo, title) {
    const key = created_key(conversation, repo, title);
    if (!key) return null;
    return (list || []).find(e => e.key === key) || null;
}

/**
 * The list with this draft's entry first (replacing an older one for the same key), capped at
 * `max`. Unchanged without a conversation id.
 */
export function save_created(list, conversation, repo, title, created, body, max = CREATED_MAX) {
    const key = created_key(conversation, repo, title);
    if (!key) return list || [];
    const entry = {
        key,
        repo: created.repo,
        number: created.number,
        url: created.url,
        existing: !!created.existing,
        body: String(body ?? '')
    };
    return [entry, ...(list || []).filter(e => e.key !== key)].slice(0, max);
}

/** The issues remembered as filed from this conversation's drafts, `owner/name#123`, each once. */
export function created_refs(list, conversation) {
    if (!conversation) return [];
    const mine = (list || []).filter(e => {
        try {
            return JSON.parse(e.key)[0] === String(conversation);
        } catch {
            return false;
        }
    });
    return [...new Set(mine.map(e => `${e.repo}#${e.number}`))];
}

/**
 * Tells the bridge which tickets a conversation filed (#317), so their Chats sections list it:
 * one `POST /conversations/<id>/tickets` each, from the browser. It never throws and says
 * nothing: a bridge that refuses one (an older bridge, a repo it doesn't hold) is left at that,
 * and one that can't be reached isn't tried for the rest. They go again the next time the
 * conversation is opened.
 * @param {string} bridge its address
 * @param {string | null} conversation
 * @param {string[]} refs
 */
export async function send_created(bridge, conversation, refs, fetch = globalThis.fetch) {
    if (!bridge || !conversation) return;
    const url = `${bridge}/conversations/${encodeURIComponent(conversation)}/tickets`;
    for (const ticket of refs) {
        try {
            await fetch(url, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ ticket })
            });
        } catch {
            return;
        }
    }
}
