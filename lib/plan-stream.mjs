// Pure helpers for the Plan with Claude panel (#44): reading the bridge's server-sent events
// (bridge/README.md) as they arrive, and the repos the panel offers. Tested in
// test/plan-stream.test.mjs.

import { drafts_blocks, without_drafts_blocks } from '../bridge/drafts-block.mjs';

/**
 * A parser for a text/event-stream body that arrives in chunks: feed(chunk) returns the
 * complete events so far, as the JSON objects in their `data:` lines (each carries its own
 * `type`); a partial event waits for the next chunk. Lines that aren't JSON are skipped.
 */
export function sse_parser() {
    let buffer = '';
    return {
        feed(chunk) {
            buffer += chunk.replace(/\r\n/g, '\n');
            const out = [];
            let end;
            while ((end = buffer.indexOf('\n\n')) >= 0) {
                const block = buffer.slice(0, end);
                buffer = buffer.slice(end + 2);
                const data = block
                    .split('\n')
                    .filter(l => l.startsWith('data:'))
                    .map(l => l.slice(5).replace(/^ /, ''))
                    .join('\n');
                if (!data) continue;
                try {
                    const event = JSON.parse(data);
                    if (event && typeof event.type === 'string') out.push(event);
                } catch {
                    // not an event we know
                }
            }
            return out;
        }
    };
}

/** The reply text shown in the chat: the draft block is shown as cards, not as raw JSON. */
export function visible_text(text) {
    return without_drafts_blocks(text).trimEnd();
}

/**
 * Whether a finished reply holds an issue-drafts block that gave no drafts (#399): the block is
 * hidden, so the chat says it couldn't be read. An empty list is read, and has none to show. Not
 * for a reply still streaming or read half written, nor one with an error, which says so itself.
 * @param {{ role: string, text: string, parts?: { kind: string, text: string }[], drafts: unknown[],
 *   done: boolean, unfinished?: boolean, error?: string }} t
 */
export function drafts_unread(t) {
    if (t.role !== 'claude' || !t.done || t.unfinished || t.error || t.drafts.length) return false;
    // The bridge reads the last message; a block in an earlier one, hidden too, is in the parts
    const texts = [t.text, ...(t.parts ?? []).filter(p => p.kind === 'text').map(p => p.text)];
    return texts.some(text => {
        const block = drafts_blocks(text).at(-1);
        return !!block && !(block.closed && /^\s*\[\s*\]\s*$/.test(block.json));
    });
}

/** The bridge's base URL from NEXT_PUBLIC_BRIDGE_URL, without a trailing slash; null if unset. */
export function bridge_url(value) {
    const v = String(value || '').trim().replace(/\/+$/, '');
    return /^https?:\/\/[^\s/]+$/.test(v) ? v : null;
}
