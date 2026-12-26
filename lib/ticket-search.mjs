// Finding a ticket by its title or number (#234): the rule Work's search box and the chat's `#`
// picker (#226) share, and the search box's pure parts (its URL, its text beside the URL's, the
// `/` key). The component is components/work-controls.tsx; tested in test/ticket-search.test.mjs.

/** The most of a search that is read, from the URL or the box. */
export const SEARCH_MAX = 200;

/** A search as it goes in the URL: trimmed, at most SEARCH_MAX characters; '' searches nothing. */
export function search_text(value) {
    return String(value ?? '')
        .trim()
        .slice(0, SEARCH_MAX)
        .trim();
}

/**
 * The digits of a search by number (`224` or `#224`; a `#` alone gives ''), else null.
 * @param {unknown} query
 * @returns {string | null}
 */
export function number_query(query) {
    const m = search_text(query).match(/^(?:#(\d*)|(\d+))$/);
    return m ? (m[1] ?? m[2]) : null;
}

/**
 * Whether a ticket matches a search. A number (`224`, `#224`) goes by the ticket's number, those
 * starting with it; anything else by its title, which must have every word, in any order and any
 * case (a part of a word counts). An empty search matches everything.
 * @param {{ title?: string | null, number?: number | string | null }} ticket
 * @param {unknown} query
 */
export function matches_search(ticket, query) {
    const q = search_text(query).toLowerCase();
    if (!q) return true;
    const digits = number_query(q);
    if (digits !== null) {
        const n = ticket.number;
        return n !== null && n !== undefined && n !== '' && String(n).startsWith(digits);
    }
    const title = String(ticket.title ?? '').toLowerCase();
    return q.split(/\s+/).every(word => title.includes(word));
}

/**
 * The Work page's URL for the chosen boards (#269, one `board` each; none for all of them), a
 * page of Done (#75) and a search. A Done page's link ends in `#done`, added by the caller.
 * @param {number[]} boards
 * @param {number} [done_page]
 * @param {string} [q]
 */
export function work_href(boards, done_page = 1, q = '') {
    const params = new URLSearchParams();
    for (const board of boards) params.append('board', String(board));
    if (done_page > 1) params.set('done', String(done_page));
    const search = search_text(q);
    if (search) params.set('q', search);
    const s = params.toString();
    return s ? `/boards?${s}` : '/boards';
}

/**
 * Work's URL with its search changed and everything else (the boards, the Done page) kept.
 * @param {string} current the address's query (`window.location.search`)
 * @param {string} q
 */
export function search_href(current, q) {
    const params = new URLSearchParams(current);
    const search = search_text(q);
    if (search) params.set('q', search);
    else params.delete('q');
    const s = params.toString();
    return s ? `/boards?${s}` : '/boards';
}

/**
 * What the page says while searching: how many tickets match, or that none do, and whether only
 * the chosen `boards` (how many; 0 for all) were searched.
 */
export function search_note(count, q, boards = 0) {
    const where = !boards ? '' : boards === 1 ? ' on this board' : ' on these boards';
    if (!count) return `No tickets match “${q}”${where}.`;
    return `${count} ${count === 1 ? 'ticket matches' : 'tickets match'} “${q}”${where}.`;
}

/**
 * The search box beside the URL: the `text` in the box, the URL's search last `seen`, and those
 * `sent` to the URL that haven't shown up in it yet.
 * @typedef {{ text: string, seen: string, sent: string[] }} BoxState
 */

/**
 * The box's state once the page shows the URL's search `q`. One the box sent is an answer to
 * earlier typing, so the text stays (the owner may have typed on); any other came from elsewhere
 * (a link, Back), so the box takes it. `settled` (no navigation of the box's is under way)
 * forgets what never showed up. Gives the same object when nothing changes.
 * @param {BoxState} state
 * @param {string} q
 * @param {boolean} settled
 * @returns {BoxState}
 */
export function follow_url(state, q, settled) {
    if (q !== state.seen) {
        const i = state.sent.indexOf(q);
        if (i >= 0) return { ...state, seen: q, sent: state.sent.slice(i + 1) };
        // What the box already holds stays as typed (a trailing space, say)
        return { text: search_text(state.text) === q ? state.text : q, seen: q, sent: [] };
    }
    return settled && state.sent.length ? { ...state, sent: [] } : state;
}

const NOT_TEXT = new Set(['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit']);

/**
 * Whether the focused element takes typing, so `/` is a character there rather than the
 * shortcut to the search box.
 * @param {string | null | undefined} tag
 * @param {string | null} [type] an input's type
 * @param {boolean} [editable] contenteditable
 */
export function is_text_field(tag, type = null, editable = false) {
    if (editable) return true;
    const name = String(tag ?? '').toUpperCase();
    if (name === 'TEXTAREA' || name === 'SELECT') return true;
    return name === 'INPUT' && !NOT_TEXT.has(String(type ?? '').toLowerCase());
}
