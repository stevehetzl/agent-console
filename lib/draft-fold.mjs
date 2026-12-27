// A long draft's body in the chat is folded (#350): its first lines, then "More…". The rules for
// whether a card needs the button and whether its open body scrolls, and for keeping a card in
// view as it folds again (components/draft-batch.tsx). Pure.

/** The lines a folded body shows, as they wrap (`.draft-body`'s line clamp in app/globals.css) */
export const FOLD_LINES = 6;

/**
 * Whether a body is cut when folded (so it has a button), and whether, open, it scrolls. Folded,
 * the box is what's shown; open, a body is cut if it's taller than the folded lines. A pixel of
 * rounding counts as neither.
 *
 * @param {{ open: boolean, scroll_height: number, client_height: number, line_height: number }} box
 */
export function fold_state({ open, scroll_height, client_height, line_height }) {
    const folded = open ? line_height * FOLD_LINES : client_height;
    return { cut: scroll_height > folded + 1, scrolls: open && scroll_height > client_height + 1 };
}

/**
 * How far to scroll the conversation so a card just folded is in view: nothing if it is, else
 * as little as shows it. A card taller than the conversation shows its top, or as much further
 * down as it takes to show the button. Each box is its `top` and `bottom` on screen.
 *
 * @param {{ top: number, bottom: number }} view
 * @param {{ top: number, bottom: number }} card
 * @param {{ bottom: number }} button
 */
export function scroll_to_keep(view, card, button) {
    const height = view.bottom - view.top;
    const top = Math.max(card.top, button.bottom - height);
    const bottom = Math.min(card.bottom, top + height);
    if (top < view.top) return top - view.top;
    if (bottom > view.bottom) return Math.min(bottom - view.bottom, top - view.top);
    return 0;
}
