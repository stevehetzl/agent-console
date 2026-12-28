// How the console looks in this browser, chosen on Settings' Appearance pane: the theme (#384),
// Dark (the default), Light or System, and the size (#385), Comfortable (the default) or Compact.
// The server renders `<html data-theme="dark">` with no size, the inline scripts in <head> put
// saved choices there before the first paint, and app/globals.css goes by the attributes. The
// components (components/theme.tsx) use these; they are pure and tested in
// test/appearance.test.mjs.

/** The localStorage key holding the chosen theme. */
export const THEME_KEY = 'appearance-theme';

/** The attribute on <html> the CSS goes by. */
export const THEME_ATTR = 'data-theme';

/** The theme with nothing saved, no storage or no JavaScript. */
export const DEFAULT_THEME = 'dark';

/** The choices, in the order shown; `note` is said beside the label. */
export const THEMES = [
    { value: 'dark', label: 'Dark', note: '' },
    { value: 'light', label: 'Light', note: '' },
    { value: 'system', label: 'System', note: 'Follows this device' }
];

/**
 * The theme a stored value means: one of `THEMES`, else (missing, unreadable, unknown) dark.
 * @param {string | null | undefined} raw
 * @returns {string}
 */
export function parse_theme(raw) {
    return THEMES.find(t => t.value === raw)?.value ?? DEFAULT_THEME;
}

/**
 * The theme another tab's `storage` event means for this one, or null when the event isn't about
 * the theme. A cleared storage (no key) is nothing saved: dark.
 * @param {{ key: string | null, newValue: string | null }} event
 * @returns {string | null}
 */
export function theme_of_storage_event({ key, newValue }) {
    if (key === null) return DEFAULT_THEME;
    return key === THEME_KEY ? parse_theme(newValue) : null;
}

/** The localStorage key holding the chosen size. */
export const SIZE_KEY = 'appearance-size';

/** The attribute on <html> the CSS goes by; absent is the default. */
export const SIZE_ATTR = 'data-size';

/** The size with nothing saved, no storage or no JavaScript. */
export const DEFAULT_SIZE = 'comfortable';

/** The choices, in the order shown. */
export const SIZES = [
    { value: 'comfortable', label: 'Comfortable', note: '' },
    { value: 'compact', label: 'Compact', note: '' }
];

/**
 * The size a stored value means: one of `SIZES`, else (missing, unreadable, unknown) comfortable.
 * @param {string | null | undefined} raw
 * @returns {string}
 */
export function parse_size(raw) {
    return SIZES.find(s => s.value === raw)?.value ?? DEFAULT_SIZE;
}

/**
 * The size another tab's `storage` event means for this one, or null when the event isn't about
 * the size. A cleared storage (no key) is nothing saved: comfortable.
 * @param {{ key: string | null, newValue: string | null }} event
 * @returns {string | null}
 */
export function size_of_storage_event({ key, newValue }) {
    if (key === null) return DEFAULT_SIZE;
    return key === SIZE_KEY ? parse_size(newValue) : null;
}

/**
 * The inline script in <head> that sets a saved size on <html> before the first paint. With
 * nothing saved, an unknown value or storage that refuses, there's no attribute: comfortable.
 * @returns {string}
 */
export function size_script() {
    const saved = SIZES.map(s => s.value).filter(v => v !== DEFAULT_SIZE);
    return `try{var s=localStorage.getItem(${JSON.stringify(SIZE_KEY)});if(${JSON.stringify(saved)}.indexOf(s)>=0)document.documentElement.setAttribute(${JSON.stringify(SIZE_ATTR)},s)}catch(e){}`;
}

/**
 * The inline script in <head> that sets a saved theme on <html> before the first paint. With
 * nothing saved, an unknown value or storage that refuses, the server's dark stays.
 * @returns {string}
 */
export function theme_script() {
    const saved = THEMES.map(t => t.value).filter(v => v !== DEFAULT_THEME);
    return `try{var t=localStorage.getItem(${JSON.stringify(THEME_KEY)});if(${JSON.stringify(saved)}.indexOf(t)>=0)document.documentElement.setAttribute(${JSON.stringify(THEME_ATTR)},t)}catch(e){}`;
}
