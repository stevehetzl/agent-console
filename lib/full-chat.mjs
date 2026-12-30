// Full chat on the Chat page (full/README.md): its address, and when the page shows it. Pure, tested
// in test/full-chat.test.mjs.

/**
 * The gate's address from `FULL_CHAT_URL`, or null: https, with no path.
 * @param {string | undefined} value
 * @returns {string | null}
 */
export function full_url(value) {
    const v = String(value || '').trim().replace(/\/+$/, '');
    return /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(v) ? v : null;
}

/**
 * Whether an address names one of the read-only chat's own things: a conversation, a ticket, a
 * document or a new chat (`chat_href`), which Full chat doesn't take yet.
 * @param {Record<string, string | string[] | undefined>} query
 */
export const names_old_chat = query => ['c', 'ticket', 'doc', 'new'].some(k => query[k]);

/**
 * The frame's address. The theme is all the console tells it, and System is left out: the page then
 * follows the device by itself, with no new address, which would load it again.
 * @param {string} url `full_url`'s
 * @param {string} theme
 */
export const full_src = (url, theme) => (theme === 'dark' || theme === 'light' ? `${url}/?theme=${theme}` : `${url}/`);
