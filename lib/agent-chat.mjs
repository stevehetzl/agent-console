// Pure rules for the Agent panel's chat (#80): a reply built up from the bridge's events, a
// stored conversation as the chat's turns, the messages queued while Claude works, the
// conversation list, and how tall the message box is. The component (components/agent-chat.tsx)
// does the fetching and the DOM; this is tested in test/agent-chat.test.mjs.

import {
    MAX_ATTACHMENTS,
    MAX_MESSAGE_BYTES,
    MAX_MESSAGE_TEXT_BYTES,
    TEXT_TYPE,
    data_bytes
} from './attachments.mjs';
import { DONE_DAYS, column_of, finished_at, short_repo } from './boards.mjs';
import { is_sandbox_row } from './boards-fetch.mjs';
import { parse_db_date } from './dates.mjs';
import { LIBRARY_REPO } from './library.mjs';
import { matches_search, number_query } from './ticket-search.mjs';

/** The longest message the bridge takes (bridge/lib.mjs MAX_PROMPT). */
export const MAX_PROMPT = 8000;

/**
 * @typedef {{ repo: string | null, title: string, labels: string[], body: string }} Draft
 * @typedef {{ kind: 'text' | 'step', text: string }} Part
 * @typedef {{ media_type: string, data: string }} Image base64 data, no `data:` prefix
 * @typedef {import('./attachments.mjs').Attachment} Attachment
 * @typedef {{ role: 'you' | 'claude', text: string, tools: string[], parts?: Part[], drafts: Draft[], images?: Image[], image_count?: number, files?: Attachment[], file_names?: string[], left_out?: string[], error?: string, done: boolean, here?: boolean, refused?: boolean, unfinished?: boolean }} Turn
 *   `files`: the owner's attached files (#359), during the session; `file_names`: a stored
 *   turn's; `left_out`: the chosen projects the owner's message went without; `here`: a reply
 *   streamed into this chat; `refused`: the bridge answered it with an error, so never kept it;
 *   `unfinished`: the bridge was still writing this reply when it was read
 * @typedef {{ text: string, images: Image[], files: Attachment[] }} Queued
 */

// Screenshots (#99): the bridge's limits (bridge/lib.mjs IMAGE_TYPES, MAX_IMAGES, MAX_IMAGE_BYTES)
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
export const MAX_IMAGES = 4;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** "1 screenshot" / "3 screenshots". */
export function screenshots(n) {
    return `${n} screenshot${n === 1 ? '' : 's'}`;
}

/**
 * Which of the files pasted or dropped can be attached to a message that already has `have`
 * images: images of the allowed types, MAX_IMAGE_BYTES or less, up to MAX_IMAGES in all.
 * `error` says why any were left out (null when none were).
 * @template {{ type: string, size: number, name?: string }} F
 * @param {number} have
 * @param {F[]} files
 * @returns {{ take: F[], error: string | null }}
 */
export function check_images(have, files) {
    const take = [];
    const why = [];
    let over = 0;
    for (const f of files) {
        const name = f.name ? `${f.name}` : 'That file';
        if (!IMAGE_TYPES.includes(f.type)) why.push(`${name} isn’t a PNG, JPEG, GIF or WebP image.`);
        else if (f.size > MAX_IMAGE_BYTES) why.push(`${name} is over ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`);
        else if (have + take.length >= MAX_IMAGES) over++;
        else take.push(f);
    }
    if (over) why.push(`At most ${MAX_IMAGES} screenshots a message; ${over} left out.`);
    return { take, error: why.length ? why.join(' ') : null };
}

/**
 * A file read as a data URL (FileReader.readAsDataURL) as the image the bridge takes: its type
 * and the base64 after the prefix. Null for anything else.
 * @returns {Image | null}
 */
export function data_url_image(url) {
    const m = String(url || '').match(/^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]*={0,2})$/i);
    if (!m || !IMAGE_TYPES.includes(m[1].toLowerCase()) || !m[2]) return null;
    return { media_type: m[1].toLowerCase(), data: m[2] };
}

/** An image as a data URL again, for a thumbnail. */
export function image_src(img) {
    return `data:${img.media_type};base64,${img.data}`;
}

/**
 * What a message carries with more screenshots and files (#99, #359) added to what it has, in
 * order, each only while it fits: MAX_IMAGES screenshots, MAX_ATTACHMENTS files, their text files
 * MAX_MESSAGE_TEXT_BYTES together and all of them MAX_MESSAGE_BYTES. `error` says what didn't fit.
 * @param {{ images: Image[], files: Attachment[] }} have
 * @param {{ images: Image[], files: Attachment[] }} more
 * @returns {{ images: Image[], files: Attachment[], error: string | null }}
 */
export function add_attachments(have, more) {
    const images = [...have.images];
    const files = [...have.files];
    const size = a => data_bytes(a.data);
    let bytes = [...images, ...files].reduce((sum, a) => sum + size(a), 0);
    let text = files.filter(f => f.media_type === TEXT_TYPE).reduce((sum, f) => sum + size(f), 0);
    const why = [];
    const total = `at most ${MAX_MESSAGE_BYTES / 1024 / 1024} MB a message`;
    let shots_over = 0;
    for (const img of more.images) {
        if (images.length >= MAX_IMAGES) shots_over++;
        else if (bytes + size(img) > MAX_MESSAGE_BYTES) why.push(`A screenshot was left out: ${total}.`);
        else {
            images.push(img);
            bytes += size(img);
        }
    }
    if (shots_over) why.push(`At most ${MAX_IMAGES} screenshots a message; ${shots_over} left out.`);
    let files_over = 0;
    for (const f of more.files) {
        const is_text = f.media_type === TEXT_TYPE;
        if (files.length >= MAX_ATTACHMENTS) files_over++;
        else if (is_text && text + size(f) > MAX_MESSAGE_TEXT_BYTES) {
            why.push(`${f.name} was left out: at most ${MAX_MESSAGE_TEXT_BYTES / 1024} KB of text files a message.`);
        } else if (bytes + size(f) > MAX_MESSAGE_BYTES) why.push(`${f.name} was left out: ${total}.`);
        else {
            files.push(f);
            bytes += size(f);
            if (is_text) text += size(f);
        }
    }
    if (files_over) why.push(`At most ${MAX_ATTACHMENTS} files a message; ${files_over} left out.`);
    return { images, files, error: why.length ? why.join(' ') : null };
}

/** A reply's parts with a step added, or streamed text added to the text it follows. */
function add_part(parts, kind, text) {
    const last = parts[parts.length - 1];
    if (kind === 'text' && last?.kind === 'text') return [...parts.slice(0, -1), { kind, text: last.text + text }];
    return [...parts, { kind, text }];
}

/**
 * Claude's reply with one of the bridge's events applied (bridge/README.md, "API"); events
 * that don't change a reply (session, conversation) leave it as it was. `parts` keeps the
 * text and the steps in the order they streamed (#84), so the steps show between the text.
 * @param {Turn} t
 * @returns {Turn}
 */
export function apply_event(t, e) {
    const parts = t.parts || [];
    if (e.type === 'text') return { ...t, text: t.text + e.delta, parts: add_part(parts, 'text', e.delta) };
    if (e.type === 'tool' || e.type === 'denied') {
        const step = e.type === 'tool' ? `${e.name} ${e.detail ?? ''}`.trim() : `${e.name}: not allowed`;
        return { ...t, tools: [...t.tools, step], parts: add_part(parts, 'step', step) };
    }
    if (e.type === 'drafts') return { ...t, drafts: Array.isArray(e.drafts) ? e.drafts : [] };
    if (e.type === 'result') {
        // The result's text is the last message's; it's shown only if none streamed
        const streamed = parts.some(p => p.kind === 'text' && p.text.trim());
        return {
            ...t,
            text: e.text || t.text,
            parts: !streamed && e.text ? add_part(parts, 'text', e.text) : parts,
            error: e.is_error ? 'Claude stopped with an error' : t.error
        };
    }
    if (e.type === 'error') return { ...t, error: e.message };
    return t;
}

/**
 * What a reply shows, in order: its streamed parts, or for a stored turn (the bridge keeps
 * its steps and its text apart) the steps, then the text. `visible` turns a text into what's
 * shown (the draft block hidden); a text left empty is dropped.
 * @param {Turn} t
 * @param {(text: string) => string} visible
 * @returns {Part[]}
 */
export function turn_parts(t, visible = s => s) {
    const parts = t.parts?.length
        ? t.parts
        : [...t.tools.map(text => ({ kind: /** @type {const} */ ('step'), text })), { kind: /** @type {const} */ ('text'), text: t.text }];
    return parts.map(p => (p.kind === 'text' ? { ...p, text: visible(p.text) } : p)).filter(p => p.kind === 'step' || p.text.trim());
}

/**
 * A step as Claude Code shows a tool call (#224): its tool's name, then what it was given, in
 * `Name(detail)`; a refused one names the tool with a "not allowed" note under it.
 * @param {string} text a step, as `apply_event` makes it ("Read lib/x.mjs", "Bash: not allowed")
 * @returns {{ name: string, detail: string | null, note: string | null }}
 */
export function step_view(text) {
    const denied = /^(.+): not allowed$/.exec(text);
    if (denied) return { name: denied[1], detail: null, note: 'not allowed' };
    const at = text.indexOf(' ');
    if (at < 0) return { name: text, detail: null, note: null };
    return { name: text.slice(0, at), detail: text.slice(at + 1), note: null };
}

/** How many of the owner's earlier messages the browser keeps for ↑ / ↓ (#84). */
export const HISTORY_MAX = 100;

/** The browser's kept messages with one more sent: newest first, without repeats. */
export function remember(past, text, max = HISTORY_MAX) {
    const t = String(text || '').trim();
    if (!t) return past;
    return [t, ...past.filter(p => p !== t)].slice(0, max);
}

/**
 * The messages ↑ walks back through, newest first: this conversation's, then the older ones
 * the browser kept (`past`, newest first), each once.
 * @param {Turn[]} turns
 * @param {string[]} past
 * @returns {string[]}
 */
export function history_entries(turns, past) {
    const mine = turns.filter(t => t.role === 'you' && t.text.trim()).map(t => t.text.trim()).reverse();
    const out = [];
    for (const t of [...mine, ...past]) if (!out.includes(t)) out.push(t);
    return out;
}

/**
 * ↑ or ↓ in the message box, like the CLI's history: `index` is the entry showing (-1: none,
 * the owner's own text). ↑ starts only in an empty box, and both go on while the box still
 * holds the entry they put there; ↓ past the newest empties the box. Returns the new index
 * and the box's text, or null when the key is the box's own (moving the cursor).
 * @param {string[]} entries
 * @returns {{ index: number, text: string } | null}
 */
export function history_step(entries, index, key, box) {
    const browsing = index >= 0 && index < entries.length && box === entries[index];
    if (key === 'ArrowUp') {
        if (!browsing && box !== '') return null;
        const next = browsing ? index + 1 : 0;
        if (next >= entries.length) return browsing ? { index, text: box } : null;
        return { index: next, text: entries[next] };
    }
    if (key === 'ArrowDown') {
        if (!browsing) return null;
        return index === 0 ? { index: -1, text: '' } : { index: index - 1, text: entries[index - 1] };
    }
    return null;
}

/** The box's slash commands (#84), as the menu lists them. */
export const SLASH_COMMANDS = [
    { name: 'new', about: 'Start a new conversation' },
    { name: 'resume', about: 'Pick a past conversation' },
    { name: 'clear', about: 'Start a new conversation in this tab' }
];

/** The commands the menu lists for the box's text: those it starts, while it's `/` and a word. */
export function slash_menu(text) {
    const m = String(text || '').match(/^\/([a-z]*)$/i);
    if (!m) return [];
    const typed = m[1].toLowerCase();
    return SLASH_COMMANDS.filter(c => c.name.startsWith(typed));
}

/**
 * A message that is a slash command: `{ command }` for one of SLASH_COMMANDS, `{ unknown }`
 * for another `/word`, null for anything else (a message, even one starting with a path).
 * @returns {{ command: string } | { unknown: string } | null}
 */
export function parse_slash(text) {
    const m = String(text || '').trim().match(/^\/([a-z][\w-]*)$/i);
    if (!m) return null;
    const name = m[1].toLowerCase();
    return SLASH_COMMANDS.some(c => c.name === name) ? { command: name } : { unknown: name };
}

const strings = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string') : []);

/**
 * A conversation the bridge kept (GET /conversations/<id>) as the chat's turns, all done.
 * Anything malformed in it is dropped rather than shown.
 * @returns {Turn[]}
 */
export function conversation_turns(conv) {
    const turns = Array.isArray(conv?.turns) ? conv.turns : [];
    return turns
        .filter(t => t && (t.role === 'you' || t.role === 'claude'))
        .map(t => ({
            role: t.role,
            text: typeof t.text === 'string' ? t.text : '',
            tools: strings(t.tools),
            drafts: Array.isArray(t.drafts)
                ? t.drafts
                      .filter(d => d && typeof d.title === 'string' && typeof d.body === 'string')
                      .map(d => ({
                          repo: typeof d.repo === 'string' ? d.repo : null,
                          title: d.title,
                          body: d.body,
                          labels: strings(d.labels)
                      }))
                : [],
            ...(typeof t.error === 'string' && t.error ? { error: t.error } : {}),
            // The bridge keeps how many screenshots a message had, not the images (#99)
            ...(t.role === 'you' && Number.isInteger(t.images) && t.images > 0 ? { image_count: t.images } : {}),
            // Of attached files (#359) it keeps the names, not what's in them
            ...(t.role === 'you' && strings(t.files).length ? { file_names: strings(t.files) } : {}),
            // The bridge's reply has a null cost until Claude's result, or an error if it ends without
            ...(t.role === 'claude' && t.cost_usd === null && !t.error ? { unfinished: true } : {}),
            done: true
        }));
}

/**
 * What a chat has seen of its conversation on the bridge (#295): a line a turn with what it
 * says, so a chat adds its own turns' lines to what it saw before. Another mark means it went
 * on: a turn was added, or one read while its reply streamed has since filled in or finished.
 * @param {Turn[]} turns
 * @returns {string}
 */
export function turns_mark(turns) {
    return turns
        .map(t => {
            const says = [t.role, t.text, t.tools, t.drafts.length, t.error ?? ''];
            return `${JSON.stringify(t.unfinished ? [...says, 'unfinished'] : says)}\n`;
        })
        .join('');
}

/** What a reply the owner stopped says, here and as the bridge records it. */
export const STOPPED = 'Stopped.';

/** A conversation's turns as exchanges: each of the owner's messages with what answered it. */
function exchanges(turns) {
    const out = [];
    for (const t of turns) {
        if (t.role === 'you' || !out.length) out.push([t]);
        else out[out.length - 1].push(t);
    }
    return out;
}

const shots = t => t.images?.length ?? t.image_count ?? 0;

// A file's name never holds a line break (`attached_name`)
const file_names = t => (t.files?.map(f => f.name) ?? t.file_names ?? []).join('\n');

/**
 * Whether two turns are the same message of the owner's: its text, how many screenshots and which
 * files.
 */
function same_message(a, b) {
    if (a.role !== 'you' || b.role !== 'you' || a.text.trim() !== b.text.trim()) return false;
    return shots(a) === shots(b) && file_names(a) === file_names(b);
}

/**
 * A reply streamed here with what a half-written copy has beyond it: the rest of the text, then
 * the steps (the bridge saves at a step, with the text before it). It stays `here`, with this
 * chat's error, so the finished copy is still merged into what streamed.
 * @param {Turn} mine
 * @param {Turn} theirs
 * @returns {Turn}
 */
function extend_reply(mine, theirs) {
    const missed = theirs.tools.slice(mine.tools.length);
    const more = theirs.text.slice(mine.text.length);
    let parts = mine.parts ?? [];
    if (more) parts = add_part(parts, 'text', more);
    for (const step of missed) parts = add_part(parts, 'step', step);
    const drafts = theirs.drafts.length ? theirs.drafts : mine.drafts;
    return { ...mine, text: theirs.text, tools: [...mine.tools, ...missed], parts, drafts };
}

/**
 * A reply cut off here that the bridge finished: what streamed, then the steps it missed and the
 * final text.
 * @param {Turn} mine
 * @param {Turn} theirs
 * @returns {Turn}
 */
function finish_reply(mine, theirs) {
    const missed = theirs.tools.slice(mine.tools.length);
    let parts = mine.parts ?? [];
    const last = parts[parts.length - 1];
    const final = { kind: /** @type {const} */ ('text'), text: theirs.text };
    // The final message got here in part, not at all, or whole (then nothing to add)
    if (!missed.length && last?.kind === 'text' && theirs.text.startsWith(last.text)) {
        parts = [...parts.slice(0, -1), final];
    } else if (missed.length || !mine.text.endsWith(theirs.text)) {
        parts = [...parts, ...missed.map(text => ({ kind: /** @type {const} */ ('step'), text })), final];
    }
    // The bridge's error, if it had one, in place of this chat's
    return { ...mine, text: theirs.text, tools: [...mine.tools, ...missed], parts, drafts: theirs.drafts, error: theirs.error };
}

/**
 * A reply on screen and the bridge's copy of it, as the one to show. One read from the bridge
 * gives way to the newer read, even with less text (a finished reply's text is its last
 * message's). One streamed here stays, with its `parts` (the bridge's copy lacks their order).
 * If the owner didn't stop it and the bridge got further (a lost connection), a half-written
 * copy adds to it (`extend_reply`) and a finished one takes its place; drafts it lacks are
 * added to it. A half-written copy's text starts what streamed here, or goes on from
 * it, so any other is the final one of a reply cut off here (`finish_reply`), however short.
 * @param {Turn} mine
 * @param {Turn} theirs
 * @returns {Turn}
 */
function merge_reply(mine, theirs) {
    if (!mine.here) return theirs;
    const cut_off = mine.error && mine.error !== STOPPED;
    if (cut_off && !mine.text.startsWith(theirs.text) && !theirs.text.startsWith(mine.text)) {
        return finish_reply(mine, theirs);
    }
    const text = theirs.text.length - mine.text.length;
    const tools = theirs.tools.length - mine.tools.length;
    const not_behind = mine.error !== STOPPED && text >= 0 && tools >= 0;
    if (not_behind && (text > 0 || tools > 0)) return theirs.unfinished ? extend_reply(mine, theirs) : theirs;
    const kept = !mine.drafts.length && theirs.drafts.length ? { ...mine, drafts: theirs.drafts } : mine;
    // All of it got here and the bridge has since finished: its error, if any, takes the place of
    // this chat's ("Stopped." is only how it saw the connection drop)
    if (cut_off && not_behind && !theirs.unfinished && theirs.error !== STOPPED) return { ...kept, error: theirs.error };
    return kept;
}

/**
 * Which of the bridge's exchanges at `from` or later is the one on screen (-1: none). The same
 * message may be there more than once ("continue"): one is left for each later one on screen,
 * and a reply streamed here takes the copy whose text agrees with it.
 */
function copy_of(you, reply, theirs, from, later) {
    const same = pair => same_message(you, pair[0]);
    const found = theirs.flatMap((pair, j) => (j >= from && same(pair) ? [j] : []));
    const spare = found.length - later.filter(pair => !pair[1]?.refused && same(pair)).length;
    // A message that failed with nothing to show may never have reached the bridge: the
    // bridge's copy is then a later one's, sent again
    if (spare <= 0 && reply?.error && !reply.text && !reply.tools.length) return -1;
    const agrees = j => {
        const text = theirs[j][1]?.text ?? '';
        return text.startsWith(reply.text) || reply.text.startsWith(text);
    };
    const agreed = reply?.here ? found.slice(0, Math.max(spare, 0)).find(agrees) : undefined;
    return agreed ?? found[0] ?? -1;
}

/**
 * The bridge's copy of a conversation merged into the turns on screen (#302), rather than put
 * in their place: a message on screen stays as it is (with its screenshots and files) and its reply is
 * merged (`merge_reply`), one the bridge doesn't have stays too, and the bridge's others (sent
 * from another chat) are added where they happened.
 * @param {Turn[]} shown
 * @param {Turn[]} stored
 * @returns {Turn[]}
 */
export function merge_turns(shown, stored) {
    const mine = exchanges(shown);
    const theirs = exchanges(stored);
    const out = [];
    let from = 0;
    mine.forEach(([you, ...replies], i) => {
        const [reply] = replies;
        const at = reply?.refused ? -1 : copy_of(you, reply, theirs, from, mine.slice(i + 1));
        if (at < 0) {
            out.push(you, ...replies);
            return;
        }
        const [, answer] = theirs[at];
        out.push(...theirs.slice(from, at).flat(), you);
        if (reply) out.push(answer ? merge_reply(reply, answer) : reply);
        else if (answer) out.push(answer);
        from = at + 1;
    });
    return [...out, ...theirs.slice(from).flat()];
}

/**
 * The next turn from the messages queued while Claude worked: as many as fit in one prompt,
 * oldest first, their texts joined by a blank line (like Claude Code sends what was typed
 * meanwhile) and their screenshots and files together, at most MAX_IMAGES (#99) and within the
 * files' limits (#359, `add_attachments`), and the rest still queued. The first always goes, even
 * alone over the limit (the bridge says so).
 * @param {Queued[]} queue
 * @returns {{ prompt: string, images: Image[], files: Attachment[], rest: Queued[] }}
 */
export function take_queued(queue, max = MAX_PROMPT, max_images = MAX_IMAGES) {
    if (!queue.length) return { prompt: '', images: [], files: [], rest: [] };
    let prompt = queue[0].text;
    let images = [...queue[0].images];
    let files = [...(queue[0].files ?? [])];
    let n = 1;
    while (n < queue.length) {
        const next = queue[n];
        const joined = !prompt ? next.text : !next.text ? prompt : `${prompt}\n\n${next.text}`;
        if (joined.length > max || images.length + next.images.length > max_images) break;
        const both = add_attachments({ images, files }, { images: next.images, files: next.files ?? [] });
        if (both.error) break;
        prompt = joined;
        images = [...images, ...next.images];
        files = both.files;
        n++;
    }
    return { prompt, images, files, rest: queue.slice(n) };
}

/** The queue with one message taken out (the owner removed it before it was sent). */
export function unqueue(queue, index) {
    return queue.filter((_, i) => i !== index);
}

/**
 * The box's text once queued messages go back in it unsent (the bridge was lost, or the chat
 * went away, #293): theirs first, then what's typed there.
 * @param {Queued[]} queue
 * @param {string} typed
 */
export function returned_text(queue, typed) {
    const back = queue
        .map(q => q.text)
        .filter(Boolean)
        .join('\n\n');
    if (!typed.trim()) return back;
    return back ? `${back}\n\n${typed}` : typed;
}

/**
 * The message box's height for its text: it grows with it from `min` lines to `max`, then
 * scrolls. `scroll_h` is the box's scrollHeight measured at height auto (padding included).
 * @returns {{ height: number, scroll: boolean }}
 */
export function composer_height(scroll_h, line_h, padding, min = 2, max = 10) {
    const low = line_h * min + padding;
    const high = line_h * max + padding;
    const h = Number.isFinite(scroll_h) ? scroll_h : 0;
    return { height: Math.ceil(Math.min(Math.max(h, low), high)), scroll: h > high + 1 };
}

/**
 * The bridge's conversation list (GET /conversations) checked: each with an id, a title, its
 * dates and message count; newest activity first, as the bridge sends it.
 * @returns {{ id: string, title: string, updated_at: string, messages: number }[]}
 */
export function parse_conversation_list(body) {
    const list = Array.isArray(body?.conversations) ? body.conversations : [];
    return list
        .filter(c => c && typeof c.id === 'string' && typeof c.updated_at === 'string')
        .map(c => ({
            id: c.id,
            title: typeof c.title === 'string' && c.title ? c.title : 'Untitled',
            updated_at: c.updated_at,
            messages: Number.isFinite(c.messages) ? c.messages : 0
        }));
}

/**
 * The title Claude wrote for a new conversation (#270), from the bridge's `title` event; null for
 * any other event.
 * @returns {{ id: string, title: string } | null}
 */
export function title_event(e) {
    if (e?.type !== 'title' || typeof e.id !== 'string' || typeof e.title !== 'string') return null;
    return e.id && e.title ? { id: e.id, title: e.title } : null;
}

const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const TIME = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });

/**
 * When a conversation was last used, short: 'just now', '5 min ago', '3 h ago', then the day
 * and time ('Nov 28, 14:05', in the browser's time zone).
 */
export function conversation_when(iso, now = Date.now(), zone) {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return '';
    const ago = now - t;
    if (ago < 60_000) return 'just now';
    if (ago < 3_600_000) return `${Math.floor(ago / 60_000)} min ago`;
    if (ago < 86_400_000) return `${Math.floor(ago / 3_600_000)} h ago`;
    const day = zone ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: zone }) : DAY;
    const time = zone
        ? new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: zone })
        : TIME;
    return `${day.format(t)}, ${time.format(t)}`;
}

// Menus in the message box (#84, #226): the `/` commands and the `#` tickets share their keys.

/**
 * A key in the box while a menu lists `count` options and `picked` is highlighted: ↑ / ↓ move
 * (wrapping), Enter (not Shift+Enter) or Tab picks, Esc closes the menu (and only the menu).
 * Null when the key isn't the menu's, or the menu has nothing to pick (Enter then sends).
 * @returns {{ move: number } | { pick: true } | { close: true } | null}
 */
export function menu_key(key, shift, picked, count) {
    if (key === 'Escape') return { close: true };
    if (!count) return null;
    if (key === 'ArrowUp' || key === 'ArrowDown') {
        return { move: (picked + (key === 'ArrowUp' ? count - 1 : 1)) % count };
    }
    if ((key === 'Enter' && !shift) || key === 'Tab') return { pick: true };
    return null;
}

/**
 * Where a scrolling menu `height` high has to be scrolled to so that its row at `row_top`,
 * `row_height` high, is in sight: where it is (`scroll`) when the row already is.
 */
export function menu_scroll(scroll, height, row_top, row_height) {
    if (row_top < scroll) return row_top;
    return Math.max(scroll, row_top + row_height - height);
}

// Tickets in the chat (#226): the `#` picker, the projects chosen for it (a dropdown, #243;
// saved as "working with") and the ticket links.

/**
 * @typedef {{ repo: string, number: number, title: string, board: string, kind: string, open: boolean }} ChatTicket
 */

/** How many tickets the `#` menu lists at once. */
export const TICKETS_SHOWN = 8;

/** A ticket's full reference, which Claude reads with `gh issue view`: `owner/name#123`. */
export function ticket_ref(t) {
    return `${t.repo}#${t.number}`;
}

const REF = /^([A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+)#([1-9]\d{0,9})$/;

/**
 * A full reference (`owner/name#123`) read back, or null for anything else.
 * @returns {{ repo: string, number: number } | null}
 */
export function parse_ticket_ref(text) {
    const m = String(text ?? '').trim().match(REF);
    return m ? { repo: m[1], number: Number(m[2]) } : null;
}

/** The repos the chat knows: those on Work (the stored boards), never the sandbox, by short name. */
export function chat_repo_list(rows) {
    const seen = new Map();
    for (const r of rows) {
        if (!r?.repo || r.kind === 'draft' || is_sandbox_row(r)) continue;
        const key = String(r.repo).toLowerCase();
        if (!seen.has(key)) seen.set(key, String(r.repo));
    }
    return [...seen.values()].sort((a, b) => short_repo(a).localeCompare(short_repo(b)) || a.localeCompare(b));
}

/**
 * The tickets the `#` menu offers, from the stored copy of the boards: open ones first (latest
 * activity first), then those finished in the last `days` (latest first); never drafts or the
 * sandbox; an item on two boards once.
 * @returns {ChatTicket[]}
 */
export function chat_ticket_list(rows, now = Date.now(), days = DONE_DAYS) {
    const since = now - days * 86_400_000;
    const seen = new Set();
    const open = [];
    const done = [];
    for (const r of rows) {
        if (!r?.repo || !r.number || r.kind === 'draft' || is_sandbox_row(r)) continue;
        const key = `${String(r.repo).toLowerCase()}#${Number(r.number)}`;
        if (seen.has(key)) continue;
        const is_open = column_of(r) !== 'done';
        const at = is_open ? parse_db_date(r.updated_at) : finished_at(r);
        if (!is_open && !(Number.isFinite(at) && at >= since)) continue;
        seen.add(key);
        const t = {
            repo: String(r.repo),
            number: Number(r.number),
            title: String(r.title ?? ''),
            board: String(r.board_title || short_repo(r.repo)),
            kind: r.kind === 'pr' ? 'pr' : 'issue',
            open: is_open
        };
        (is_open ? open : done).push({ t, at: Number.isFinite(at) ? at : -Infinity });
    }
    const newest = (a, b) => b.at - a.at;
    return [...open.sort(newest), ...done.sort(newest)].map(x => x.t);
}

/**
 * The `#` being typed at the caret: a `#` at the start of a word (the box's start, or after a
 * space or an opening bracket) and what follows it up to the caret, no spaces and no second `#`.
 * Null inside a word or an address (`a#b`, `…/x#y`) and for a heading's `##` or `# ` (the menu
 * closes at the space). `end` is where the word ends, past the caret.
 * @returns {{ start: number, end: number, query: string } | null}
 */
export function hash_query(text, caret) {
    const s = String(text ?? '');
    const at = Math.max(0, Math.min(Number.isFinite(caret) ? caret : s.length, s.length));
    const m = s.slice(0, at).match(/(?:^|[\s([])#([^\s#]{0,60})$/);
    if (!m) return null;
    const rest = s.slice(at).match(/^\S*/)?.[0] ?? '';
    if (rest.includes('#')) return null;
    return { start: at - m[1].length - 1, end: at + rest.length, query: m[1] };
}

/**
 * The tickets matching what follows the `#`: only the chosen repos' (none chosen: none, #243),
 * by Work's search rule (#234, `matches_search`: digits, the numbers starting with them, else
 * the title in any case), in the list's order (open first) but an exact number first, at most
 * `max`.
 * @param {ChatTicket[]} list from chat_ticket_list
 * @param {string} query
 * @param {string[]} ticked
 * @returns {ChatTicket[]}
 */
export function ticket_matches(list, query, ticked = [], max = TICKETS_SHOWN) {
    const want = new Set(ticked.map(r => String(r).toLowerCase()));
    const pool = list.filter(t => want.has(t.repo.toLowerCase()));
    const hits = pool.filter(t => matches_search(t, query));
    const digits = number_query(query);
    if (digits === null) return hits.slice(0, max);
    const exact = t => String(t.number) === digits;
    return [...hits.filter(exact), ...hits.filter(t => !exact(t))].slice(0, max);
}

/** The `#` menu's one line while no project is chosen (#243): it opens the projects' dropdown. */
export const PICK_FIRST = 'Pick a project first';

/**
 * The `#` menu's line when nothing matches: says so and names the chosen projects.
 * @param {string} query
 * @param {string[]} ticked
 */
export function no_ticket_note(query, ticked = []) {
    if (!ticked.length) return PICK_FIRST;
    const what = query ? `No ticket matches “${query}”` : 'No tickets';
    return `${what} in ${ticked.map(short_repo).join(', ')}.`;
}

/**
 * What the `#` menu shows (#243): the matching `tickets`, or one `note` line. With no project
 * chosen there are no tickets, and `pick` says the line can be taken (Enter or a click) to open
 * the projects' dropdown; until the projects are read there's nothing to open.
 * @param {object} state
 * @param {ChatTicket[] | null} state.tickets the list, null while it's being read
 * @param {string} [state.error] why the list couldn't be read
 * @param {string} state.query what follows the `#`
 * @param {string[]} state.ticked the chosen projects
 * @param {string[] | null} state.repos the projects to choose from, null while being read
 * @param {string} [state.repos_error] why they couldn't be read
 * @returns {{ tickets: ChatTicket[], note: string, pick: boolean }}
 */
export function ticket_menu({ tickets, error = '', query, ticked, repos, repos_error = '' }) {
    if (!ticked.length) {
        if (repos?.length) return { tickets: [], note: PICK_FIRST, pick: true };
        const note = repos_error || (repos ? 'No projects on Work.' : 'Loading projects…');
        return { tickets: [], note, pick: false };
    }
    const matches = tickets ? ticket_matches(tickets, query, ticked) : [];
    if (matches.length) return { tickets: matches, note: '', pick: false };
    const note = error || (tickets ? no_ticket_note(query, ticked) : 'Loading tickets…');
    return { tickets: [], note, pick: false };
}

/**
 * The box's text with the `#` word (`hash_query`) replaced by a ticket's full reference and a
 * space (none added before a space already there), and the caret just after it. The `@` word
 * takes a file's `name/path` the same way (#229).
 * @param {string} text
 * @param {{ start: number, end: number }} at
 * @param {string} ref
 * @returns {{ text: string, caret: number }}
 */
export function insert_ticket(text, at, ref) {
    const before = text.slice(0, at.start);
    const after = text.slice(at.end);
    const spaced = /^\s/.test(after);
    return { text: `${before}${ref}${spaced ? '' : ' '}${after}`, caret: before.length + ref.length + 1 };
}

/** The characters `with_ticket_ref` can add to a message besides the reference. */
export const REF_JOIN = 2;

/**
 * The first message of a chat about a ticket (#297) with the ticket's full reference in front, so
 * Claude knows the ticket and the bridge ties the chat to it (bridge/lib.mjs `mentioned_tickets`,
 * whose word boundaries this follows). A message that already has it, in any case, is left as it
 * is. A message of several lines, or one starting a Markdown block, goes on a paragraph of its
 * own, so it still reads as written.
 * @param {string} text
 * @param {string} ref `owner/name#123`
 * @returns {string}
 */
export function with_ticket_ref(text, ref) {
    const said = String(text ?? '');
    const literal = ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?<![\\w./#-])${literal}(?![\\w#])`, 'i').test(said)) return said;
    if (!said) return ref;
    const block = /\n|^(?:#{1,6}\s|>|\||[*+-]\s|\d+[.)]\s|```|~~~)/.test(said);
    return `${ref}${block ? '\n\n' : ' '}${said}`;
}

// Files in the chat (#229): `@` lists the files the bridge finds (GET /files) in the chosen
// projects and, always, the owner's notes in `workspace`. Picking one puts `name/path` in the box.

/**
 * @typedef {{ repo: string, path: string, title?: string }} ChatFile
 */

/** How many files the `@` menu lists at once. */
export const FILES_SHOWN = 8;

/** The name the owner's notes go by (the bridge always searches them). */
const NOTES_NAME = short_repo(LIBRARY_REPO);

/**
 * The `@` being typed at the caret, as `hash_query` reads a `#`: an `@` at the start of a word
 * and what follows it up to the caret, no spaces and no second `@`, so an email address opens
 * nothing. `end` is where the word ends, past the caret.
 * @returns {{ start: number, end: number, query: string } | null}
 */
export function at_query(text, caret) {
    const s = String(text ?? '');
    const at = Math.max(0, Math.min(Number.isFinite(caret) ? caret : s.length, s.length));
    const m = s.slice(0, at).match(/(?:^|[\s([])@([^\s@]{0,200})$/);
    if (!m) return null;
    const rest = s.slice(at).match(/^\S*/)?.[0] ?? '';
    if (rest.includes('@')) return null;
    return { start: at - m[1].length - 1, end: at + rest.length, query: m[1] };
}

/**
 * The chosen projects the bridge holds (GET /health `repos`), in its spelling: the only ones it
 * is asked about, since it refuses a repo it doesn't hold.
 * @param {string[]} ticked
 * @param {string[]} held
 * @returns {string[]}
 */
export function held_by_bridge(ticked, held) {
    const by_name = new Map(held.map(r => [r.toLowerCase(), r]));
    return [...new Set(ticked.flatMap(r => by_name.get(r.toLowerCase()) ?? []))];
}

/** The chosen projects the bridge doesn't hold, as they were chosen. */
export function not_held(ticked, held) {
    const has = new Set(held.map(r => r.toLowerCase()));
    return [...new Set(ticked)].filter(r => !has.has(r.toLowerCase()));
}

/** The repos in the bridge's GET /health answer; null when it isn't a healthy one. */
export function health_repos(health) {
    if (!health?.ok) return null;
    const repos = Array.isArray(health.repos) ? health.repos : [];
    return repos.filter(r => typeof r === 'string');
}

/** Whether the bridge's GET /health answer says it takes files (#359): one not restarted doesn't. */
export function health_takes_files(health) {
    return health_repos(health) !== null && health.attachments === true;
}

/**
 * Why a message the bridge didn't take waits (#400): it's answering as many chats as it will
 * (`full`), this conversation is still answering (`conversation`), or its repo copies are due an
 * update first (`updating`). `max` is its limit, null from a bridge that doesn't say (one not
 * restarted, which answers one chat at a time).
 * @typedef {{ kind: 'full' | 'conversation' | 'updating', max: number | null }} Wait
 */

/**
 * What `POST /plan`'s refusal means: the message waits and is sent again, or null for any other
 * answer (an error to show).
 * @param {number} status
 * @param {unknown} body
 * @returns {Wait | null}
 */
export function refusal_wait(status, body) {
    if (status !== 429 && status !== 409) return null;
    const said = /** @type {any} */ (body);
    const max = Number.isInteger(said?.max_turns) ? said.max_turns : null;
    if (status === 409) return { kind: 'conversation', max };
    return { kind: said?.wait === 'updating' ? 'updating' : 'full', max };
}

/**
 * Whether the bridge's GET /health answer says a waiting message can go: a place is free, and its
 * conversation (null for a new one) isn't answering. From a bridge not restarted, only `busy`.
 * @param {unknown} health
 * @param {string | null} conversation
 */
export function place_free(health, conversation) {
    const h = /** @type {any} */ (health);
    if (!h?.ok || h.updating) return false;
    if (!Number.isInteger(h.max_turns)) return !h.busy;
    if (conversation && Array.isArray(h.answering) && h.answering.includes(conversation)) return false;
    return h.turns < h.max_turns;
}

/** What a waiting message says. @param {Wait} wait */
export function waiting_note({ kind, max }) {
    if (kind === 'conversation') return 'Sends when this conversation’s reply ends';
    if (kind === 'updating') return 'Sends once the running replies end and the bridge has updated its repos';
    if (max === null) return 'Sends when the other reply ends';
    return `The bridge is full (${max} ${max === 1 ? 'reply' : 'replies'} at once); sends when one ends`;
}

/** Whether `POST /plan` or `GET /files` refused a project: the bridge's words (bridge/lib.mjs `held_repos`). */
async function refused_project(res) {
    if (res.status !== 400) return false;
    const body = await res
        .clone()
        .json()
        .catch(() => null);
    return String(body?.error ?? '').startsWith("the bridge doesn't hold ");
}

/**
 * Sends a message with the chosen projects the bridge holds (#342), whose list changes while a
 * page stays open. It's read again first when a chosen one isn't on the list the chat has (it may
 * be back), and when the bridge refuses one, after which the message is sent once more.
 * @param {object} send
 * @param {string[]} send.ticked the chosen projects
 * @param {string[]} send.held the bridge's repos as the chat last read them
 * @param {() => Promise<string[] | null>} send.read_held reads them again; null when it couldn't
 * @param {(repos: string[]) => Promise<Response>} send.post POST /plan with these projects
 * @returns {Promise<{ res: Response, left_out: string[] }>} the bridge's answer, and the chosen
 *   projects a message it took went without
 */
export async function send_with_projects({ ticked, held, read_held, post }) {
    let list = held;
    if (not_held(ticked, list).length) list = (await read_held()) ?? list;
    let repos = held_by_bridge(ticked, list);
    let res = await post(repos);
    if (await refused_project(res)) {
        const again = await read_held();
        if (again) {
            repos = held_by_bridge(ticked, again);
            res = await post(repos);
        }
    }
    return { res, left_out: res.ok ? not_held(ticked, repos) : [] };
}

/** The bridge's file search for what follows the `@`, in these projects (and its notes). */
export function files_url(bridge, query, repos) {
    const params = new URLSearchParams([['q', query], ...repos.map(r => ['repo', r])]);
    return `${bridge}/files?${params}`;
}

/**
 * Asks the bridge for files (#362). Its list of repos changes while a page stays open, so when it
 * refuses a project the list is read again. If that changes what there is to ask, the answer is
 * null: the chat has the new list by then, so the search's address changes and that is asked
 * instead. Otherwise the refusal is the answer.
 * @param {object} search
 * @param {string} search.url `files_url` over the list the chat has
 * @param {(held: string[]) => string} search.url_for the same search over another list
 * @param {() => Promise<string[] | null>} search.read_held reads the list again; null when it couldn't
 * @param {(url: string) => Promise<Response>} search.get GET this address
 * @returns {Promise<Response | null>}
 */
export async function ask_files({ url, url_for, read_held, get }) {
    const res = await get(url);
    if (!(await refused_project(res))) return res;
    const held = await read_held();
    return held && url_for(held) !== url ? null : res;
}

/**
 * The bridge's answer (GET /files) checked.
 * @returns {ChatFile[]}
 */
export function parse_files(body) {
    const list = Array.isArray(body?.files) ? body.files : [];
    return list
        .filter(f => f && typeof f.repo === 'string' && typeof f.path === 'string' && f.path)
        .map(f => ({
            repo: f.repo,
            path: f.path,
            ...(typeof f.title === 'string' && f.title ? { title: f.title } : {})
        }));
}

/** A file as the box names it: `invoke-db/AGENTS.md`, relative to that repo's checkout. */
export function file_ref(f) {
    return `${short_repo(f.repo)}/${f.path}`;
}

/**
 * The files of an answer that still fit what's typed and chosen (an earlier answer shows, cut
 * down, until the next one arrives): in the chosen projects or the notes, `name/path` holding
 * the text (any case), in the bridge's order, at most `max`.
 * @param {ChatFile[]} files
 * @param {string} query
 * @param {string[]} repos the chosen projects
 * @returns {ChatFile[]}
 */
export function file_matches(files, query, repos, max = FILES_SHOWN) {
    const want = new Set(repos.map(r => r.toLowerCase()));
    const q = String(query ?? '').toLowerCase();
    return files
        .filter(f => short_repo(f.repo) === NOTES_NAME || want.has(f.repo.toLowerCase()))
        .filter(f => file_ref(f).toLowerCase().includes(q))
        .slice(0, max);
}

/** The `@` menu's line leading to the projects' dropdown while none is chosen. */
export const PICK_FILES = 'Pick a project to search its files';

/**
 * What the `@` menu shows: the matching `files`; a `note` line when there are none; and `pick`,
 * the line after them that opens the projects' dropdown, while no project is chosen ('' else).
 * @param {object} state
 * @param {ChatFile[] | null} state.files the bridge's latest answer, null before the first
 * @param {boolean} state.loading the answer for what's typed now isn't there yet
 * @param {string} [state.error] why the bridge couldn't list them
 * @param {string} state.query what follows the `@`
 * @param {string[]} state.ticked the chosen projects
 * @param {string[]} state.repos those of them the bridge holds (`held_by_bridge`)
 * @param {string[] | null} state.choices the projects to choose from, null while being read
 * @returns {{ files: ChatFile[], note: string, pick: string }}
 */
export function file_menu({ files, loading, error = '', query, ticked, repos, choices }) {
    const matches = files ? file_matches(files, query, repos) : [];
    const pick = !ticked.length && choices?.length ? PICK_FILES : '';
    if (matches.length) return { files: matches, note: '', pick };
    if (loading) return { files: [], note: 'Looking for files…', pick };
    const names = [...new Set([NOTES_NAME, ...repos.map(short_repo)])].join(', ');
    const what = query ? `No file matches “${query}”` : 'No files';
    return { files: [], note: error || `${what} in ${names}.`, pick };
}

/** A ticket's page on Work (#222, lib/ticket.mjs `ticket_path`). */
export function ticket_page(repo, number) {
    return `/boards/${encodeURIComponent(short_repo(repo))}/${Number(number)}`;
}

const page_key = (repo, number) => `${String(repo).toLowerCase()}#${Number(number)}`;

/**
 * The references that have a ticket page (#226), each as `owner/name#n` (repo lower-cased) → its
 * page: every issue or PR that is a row of the stored boards (the only numbers the page finds),
 * and a row's linked PR → that row's page. Anything else has no page.
 * @returns {Record<string, string>}
 */
export function chat_ticket_pages(rows) {
    const on_work = rows.filter(r => r?.repo && r.number && r.kind !== 'draft' && !is_sandbox_row(r));
    /** @type {Record<string, string>} */
    const pages = {};
    // The rows' own numbers first: a PR that is a row keeps its own page
    for (const r of on_work) pages[page_key(r.repo, r.number)] ??= ticket_page(r.repo, r.number);
    for (const r of on_work) if (r.pr) pages[page_key(r.repo, r.pr)] ??= ticket_page(r.repo, r.number);
    return pages;
}

const REF_IN_TEXT = /(?<![\w./#-])([A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]*[A-Za-z0-9_])#([1-9]\d{0,9})(?![\w#])/g;
const GITHUB_TICKET = /^https:\/\/github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)\/(?:issues|pull)\/([1-9]\d{0,9})\/?(?:[?#]\S*)?$/i;

/**
 * Inlines with each ticket mentioned linked (#226): a full reference (`owner/name#123`) or a bare
 * GitHub address of an issue or PR that has a ticket page (`pages`) links to it
 * (`ticket: true`); any other reference links to GitHub. A bare `#123`, inline code, Markdown
 * links (`[text](url)`) and other addresses are left as they are.
 * @param {import('./markdown.mjs').Inline[]} list
 * @param {Record<string, string>} pages from chat_ticket_pages
 * @returns {import('./markdown.mjs').Inline[]}
 */
function link_inlines(list, pages) {
    const page_of = (repo, number) => {
        const key = page_key(repo, number);
        return Object.hasOwn(pages, key) ? pages[key] : undefined;
    };
    /** @type {import('./markdown.mjs').Inline[]} */
    const out = [];
    for (const n of list) {
        if (n.type === 'text') {
            let last = 0;
            for (const m of n.text.matchAll(REF_IN_TEXT)) {
                const at = /** @type {number} */ (m.index);
                if (at > last) out.push({ type: 'text', text: n.text.slice(last, at) });
                const page = page_of(m[1], m[2]);
                const children = [{ type: /** @type {const} */ ('text'), text: m[0] }];
                out.push(
                    page
                        ? { type: 'link', href: page, children, ticket: true }
                        : { type: 'link', href: `https://github.com/${m[1]}/issues/${m[2]}`, children }
                );
                last = at + m[0].length;
            }
            if (last === 0) out.push(n);
            else if (last < n.text.length) out.push({ type: 'text', text: n.text.slice(last) });
        } else if (n.type === 'link') {
            const m = n.auto ? n.href.match(GITHUB_TICKET) : null;
            const page = m ? page_of(m[1], m[2]) : undefined;
            out.push(page ? { ...n, href: page, ticket: true } : n);
        } else if (n.type === 'strong' || n.type === 'em' || n.type === 'del') {
            out.push({ ...n, children: link_inlines(n.children, pages) });
        } else out.push(n);
    }
    return out;
}

/**
 * A message's Markdown (lib/markdown.mjs `parse_markdown`) with the tickets it mentions linked
 * (`link_inlines`); code blocks are left alone.
 * @param {import('./markdown.mjs').Block[]} blocks
 * @param {Record<string, string>} pages the references with a ticket page (`chat_ticket_pages`)
 * @returns {import('./markdown.mjs').Block[]}
 */
export function link_tickets(blocks, pages) {
    /** @param {import('./markdown.mjs').Block[]} list @returns {import('./markdown.mjs').Block[]} */
    const walk = list =>
        list.map(b => {
            if (b.type === 'paragraph' || b.type === 'heading') return { ...b, children: link_inlines(b.children, pages) };
            if (b.type === 'quote') return { ...b, children: walk(b.children) };
            if (b.type === 'list') return { ...b, items: b.items.map(walk) };
            if (b.type === 'table') {
                return {
                    ...b,
                    head: b.head.map(c => link_inlines(c, pages)),
                    rows: b.rows.map(r => r.map(c => link_inlines(c, pages)))
                };
            }
            return b;
        });
    return walk(blocks);
}

/** The localStorage key holding each conversation's chosen projects (#226). */
export const WORKING_KEY = 'chat-working';

/** At most this many conversations' choices are remembered (the least recently set go first). */
export const WORKING_MAX = 200;

/**
 * What this browser saved: conversation id → the repos ticked. Anything unreadable is none.
 * @returns {Record<string, string[]>}
 */
export function parse_working(raw) {
    let v;
    try {
        v = JSON.parse(String(raw || ''));
    } catch {
        return {};
    }
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    /** @type {Record<string, string[]>} */
    const out = {};
    for (const [id, repos] of Object.entries(v)) {
        const list = strings(repos);
        if (list.length) out[id] = list;
    }
    return out;
}

/**
 * The repos ticked for a conversation (none for a new one, or one never set).
 * @param {Record<string, string[]>} saved
 * @param {string | null | undefined} id
 * @returns {string[]}
 */
export function working_of(saved, id) {
    return id && Object.hasOwn(saved, id) ? saved[id] : [];
}

/**
 * The saved choices with a conversation's set (moved to the newest; none ticked removes it), at
 * most `max` conversations.
 * @param {Record<string, string[]>} saved
 * @param {string} id
 * @param {string[]} repos
 * @returns {Record<string, string[]>}
 */
export function with_working(saved, id, repos, max = WORKING_MAX) {
    const entries = Object.entries(saved).filter(([k]) => k !== id);
    const list = [...new Set(strings(repos))];
    if (list.length) entries.push([id, list]);
    return Object.fromEntries(entries.slice(-max));
}

/**
 * A repo ticked or unticked in the projects' dropdown, the list kept in the repos' order.
 * @param {string[]} ticked
 * @param {string} repo
 * @param {string[]} order the repos on Work
 * @returns {string[]}
 */
export function toggle_working(ticked, repo, order = []) {
    const same = r => r.toLowerCase() === repo.toLowerCase();
    const next = ticked.some(same) ? ticked.filter(r => !same(r)) : [...ticked, repo];
    const at = r => {
        const i = order.indexOf(r);
        return i < 0 ? Infinity : i;
    };
    return next.sort((a, b) => at(a) - at(b));
}

/**
 * The dropdown's lines (#243): every repo on Work, then any chosen one that has since left it (so
 * it can still be unticked), each with its short name and whether it's ticked.
 * @param {string[]} repos the repos on Work
 * @param {string[]} ticked
 * @returns {{ repo: string, name: string, checked: boolean }[]}
 */
export function project_choices(repos, ticked) {
    const lower = list => new Set(list.map(r => r.toLowerCase()));
    const on_work = lower(repos);
    const chosen = lower(ticked);
    return [...repos, ...ticked.filter(r => !on_work.has(r.toLowerCase()))].map(repo => ({
        repo,
        name: short_repo(repo),
        checked: chosen.has(repo.toLowerCase())
    }));
}

/**
 * "All projects" (#243): every repo ticked, or none when every one already is.
 * @param {string[]} ticked
 * @param {string[]} repos the repos on Work
 * @returns {string[]}
 */
export function toggle_all(ticked, repos) {
    const chosen = new Set(ticked.map(r => r.toLowerCase()));
    return repos.every(r => chosen.has(r.toLowerCase())) ? [] : [...repos];
}

/**
 * The dropdown button's words (#243): the chosen names, or their count when the names don't fit.
 * @param {string[]} names the chosen ones' short names
 * @param {boolean} fits whether all the names fit the button
 * @param {string} [one] what's counted: one of them
 * @param {string} [many] and several
 */
export function projects_label(names, fits, one = 'project', many = `${one}s`) {
    if (!names.length) return `+ Add ${many}`;
    if (fits) return names.join(', ');
    return `${names.length} ${names.length === 1 ? one : many}`;
}

/**
 * The button's words where the dropdown filters a list (Work, #269; Runs, #271): "All
 * projects" (statuses, agents) with none or every one chosen, else as `projects_label`.
 * @param {string[]} names the chosen ones' names
 * @param {number} total how many there are to choose
 * @param {boolean} fits whether all the names fit the button
 * @param {string} [one]
 * @param {string} [many]
 */
export function filter_label(names, total, fits, one = 'project', many = `${one}s`) {
    if (!names.length || names.length >= total) return `All ${many}`;
    return projects_label(names, fits, one, many);
}
