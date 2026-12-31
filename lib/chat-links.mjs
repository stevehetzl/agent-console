// "Chat about this" (#226, #228): the links on a ticket's page and in the Library, and what one names.
// Pure, tested in test/chat-links.test.mjs.

import { short_repo } from './boards.mjs';
import { LIBRARY_REPO } from './library.mjs';

/**
 * On a ticket's page (#226): the Chat page with the ticket's reference, `/chat?ticket=owner%2Fname%23123`.
 * The link's address; a plain click opens the Chat panel instead (#348).
 * @param {string} repo
 * @param {number} number
 * @returns {string}
 */
export function chat_about_href(repo, number) {
    return `/chat?ticket=${encodeURIComponent(`${repo}#${Number(number)}`)}`;
}

/**
 * On a Library document (#228): `/chat?doc=<path>`, with `repo=<name>` when it isn't the workspace's (#273).
 * @param {string} path
 * @param {string} [repo] owner/name
 * @returns {string}
 */
export function chat_doc_href(path, repo = LIBRARY_REPO) {
    const other = repo === LIBRARY_REPO ? '' : `repo=${encodeURIComponent(short_repo(repo))}&`;
    return `/chat?${other}doc=${encodeURIComponent(path)}`;
}

/**
 * What such a link names: its `?ticket=`, or its `?doc=` and `?repo=`.
 * @param {string} href from chat_about_href or chat_doc_href
 */
export function about_of_href(href) {
    const params = new URLSearchParams(href.slice(href.indexOf('?') + 1));
    return { ticket: params.get('ticket'), doc: params.get('doc'), repo: params.get('repo') };
}

/**
 * Whether a click is the plain one that "Chat about this" takes for the Chat panel (#348): the
 * main button with no modifier. Any other is the browser's (a new tab or window).
 * @param {{ button: number, metaKey: boolean, ctrlKey: boolean, shiftKey: boolean, altKey: boolean }} e
 */
export function is_plain_click(e) {
    return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}
