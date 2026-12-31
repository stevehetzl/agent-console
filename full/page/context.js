// How full Claude's context is, as the meter under the box draws it (chat.js). Pure, tested in test/full-page.test.mjs.

/** `percent`: as the runner measured it, or null with no number yet. The fill stays in the track; the words keep the exact number. */
export function context_meter(percent) {
    if (percent === null) return null;
    return {
        fill: Math.min(100, Math.max(0, percent)),
        level: percent >= 80 ? 'high' : percent >= 50 ? 'mid' : 'low',
        words: `${percent}% context`
    };
}
