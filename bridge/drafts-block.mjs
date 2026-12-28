// The ```issue-drafts block Claude ends a reply with (planner-prompt.md), and where it ends
// (#399): at a closing fence on a line of its own. A draft's body may hold fenced code blocks of
// its own, but a JSON string can't hold a line break, so those never start a line. One rule for
// the bridge, which reads the drafts, and the console, which hides the block (lib/plan-stream.mjs):
// here in bridge/, so what the Mac runs stays in that held path, and with no imports, since the
// console's page takes it too.

// The opening fence, the JSON, then the closing line or, in a block still open, the text's end.
// A fence is three backticks or more: Claude may use four around a body that holds code blocks.
const BLOCK = /`{3,}issue-drafts\s*\n([\s\S]*?)(?:(?<=\n)([ \t]*`{3,}[ \t\r]*)(?![^\n])|(?![\s\S]))/g;

/**
 * The text's issue-drafts blocks in order: what each holds, and whether its closing fence is
 * there (only the last one can lack it).
 * @param {string} text
 * @returns {{ json: string, closed: boolean }[]}
 */
export function drafts_blocks(text) {
    return [...String(text || '').matchAll(BLOCK)].map(m => ({ json: m[1], closed: m[2] !== undefined }));
}

/**
 * The text without its issue-drafts blocks; one still open takes everything after it.
 * @param {string} text
 */
export function without_drafts_blocks(text) {
    return String(text || '').replace(BLOCK, '');
}
