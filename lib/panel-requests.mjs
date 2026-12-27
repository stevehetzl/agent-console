// A button elsewhere on the page asking the Chat panel to open (#348): "Chat about this" on a
// ticket's page and in the Library. The panel is in the header and the buttons are in
// server-rendered pages, so they meet here, in the browser. Pure: no React, no DOM.

/**
 * `listen(take)` is the panel saying it can take requests, and returns the unsubscribe;
 * `ask(request)` hands it one, and is false when no panel is listening (not there, or not yet
 * hydrated), so the link goes where it points.
 */
export function panel_requests() {
    /** @type {((request: any) => void) | null} */
    let taker = null;
    return {
        /** @param {(request: any) => void} take */
        listen(take) {
            taker = take;
            return () => {
                if (taker === take) taker = null;
            };
        },
        /** @param {unknown} request */
        ask(request) {
            if (!taker) return false;
            taker(request);
            return true;
        }
    };
}

/** The browser tab's one, shared by the panel and the buttons (a module is loaded once per page). */
export const shared_panel = panel_requests();
