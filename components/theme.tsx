'use client';

// The theme in the browser (#384, its rules lib/appearance.mjs): Settings' radio group, and
// `ThemeSync`, mounted on every page, which takes a change made in another tab. What's shown is
// `<html data-theme>`, set before paint by the inline script in <head>.
import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
import {
    THEMES,
    THEME_ATTR,
    THEME_KEY,
    parse_theme,
    theme_of_storage_event
} from '@/lib/appearance.mjs';

// The choice made since the page loaded, so it holds until a reload when storage refuses it
let picked: string | null = null;
const listeners = new Set<() => void>();

// Browser storage can be missing or refuse (private windows)
function load(): string | null {
    try {
        return window.localStorage.getItem(THEME_KEY);
    } catch {
        return null;
    }
}
function save(theme: string) {
    try {
        window.localStorage.setItem(THEME_KEY, theme);
    } catch {}
}

function show(theme: string) {
    document.documentElement.setAttribute(THEME_ATTR, theme);
    listeners.forEach(changed => changed());
}

function choose(theme: string) {
    picked = theme;
    save(theme);
    show(theme);
}

function subscribe(changed: () => void) {
    listeners.add(changed);
    return () => {
        listeners.delete(changed);
    };
}
const shown = () => parse_theme(document.documentElement.getAttribute(THEME_ATTR));
// The server can't know this browser's choice, so no radio is on until it's read
const unknown = () => null;

/** Keeps this tab's theme in step with the others. Renders nothing. */
export function ThemeSync() {
    // Before paint: React can put back the server's attribute when it builds <html> again (in
    // development, or after a failed hydration)
    useLayoutEffect(() => {
        show(parse_theme(picked ?? load()));
    }, []);

    useEffect(() => {
        const changed = (e: StorageEvent) => {
            const theme = theme_of_storage_event(e);
            if (!theme) return;
            picked = theme;
            show(theme);
        };
        window.addEventListener('storage', changed);
        return () => window.removeEventListener('storage', changed);
    }, []);

    return null;
}

/** The Theme radio group: a choice applies at once and is kept in this browser. */
export function ThemeChoice() {
    const theme = useSyncExternalStore(subscribe, shown, unknown);
    return (
        <fieldset className="setting">
            <legend>Theme</legend>
            {THEMES.map(t => (
                <label key={t.value}>
                    <input
                        type="radio"
                        name="theme"
                        value={t.value}
                        checked={theme === t.value}
                        onChange={() => choose(t.value)}
                    />
                    <span>
                        {t.label}
                        {t.note && <span className="muted setting-note">{t.note}</span>}
                    </span>
                </label>
            ))}
        </fieldset>
    );
}
