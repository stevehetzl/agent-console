'use client';

// The theme (#384) and the size (#385) in the browser (their rules lib/appearance.mjs):
// Settings' radio groups, and `ThemeSync`, mounted on every page, which takes a change made in
// another tab. What's shown is `<html data-theme>` and `<html data-size>`, set before paint by
// the inline scripts in <head>.
import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
import {
    SIZES,
    SIZE_ATTR,
    SIZE_KEY,
    THEMES,
    THEME_ATTR,
    THEME_KEY,
    parse_size,
    parse_theme,
    size_of_storage_event,
    theme_of_storage_event
} from '@/lib/appearance.mjs';

const listeners = new Set<() => void>();
function subscribe(changed: () => void) {
    listeners.add(changed);
    return () => {
        listeners.delete(changed);
    };
}
// The server can't know this browser's choice, so no radio is on until it's read
const unknown = () => null;

/** One setting: saved under `key`, shown as `attr` on <html>. */
function setting(
    key: string,
    attr: string,
    parse: (raw: string | null) => string,
    of_event: (e: StorageEvent) => string | null
) {
    // The choice made since the page loaded, so it holds until a reload when storage refuses it
    let picked: string | null = null;

    // Browser storage can be missing or refuse (private windows)
    function load(): string | null {
        try {
            return window.localStorage.getItem(key);
        } catch {
            return null;
        }
    }
    function show(value: string) {
        document.documentElement.setAttribute(attr, value);
        listeners.forEach(changed => changed());
    }

    return {
        choose(value: string) {
            picked = value;
            try {
                window.localStorage.setItem(key, value);
            } catch {}
            show(value);
        },
        shown: () => parse(document.documentElement.getAttribute(attr)),
        restore: () => show(parse(picked ?? load())),
        take(e: StorageEvent) {
            const value = of_event(e);
            if (!value) return;
            picked = value;
            show(value);
        }
    };
}

const theme_setting = setting(THEME_KEY, THEME_ATTR, parse_theme, theme_of_storage_event);
const size_setting = setting(SIZE_KEY, SIZE_ATTR, parse_size, size_of_storage_event);
const settings = [theme_setting, size_setting];

/** Keeps this tab's theme and size in step with the others. Renders nothing. */
export function ThemeSync() {
    // Before paint: React can put back the server's attributes when it builds <html> again (in
    // development, or after a failed hydration)
    useLayoutEffect(() => {
        settings.forEach(s => s.restore());
    }, []);

    useEffect(() => {
        const changed = (e: StorageEvent) => settings.forEach(s => s.take(e));
        window.addEventListener('storage', changed);
        return () => window.removeEventListener('storage', changed);
    }, []);

    return null;
}

/** A radio group: a choice applies at once and is kept in this browser. */
function Choice({
    name,
    legend,
    choices,
    of
}: {
    name: string;
    legend: string;
    choices: { value: string; label: string; note: string }[];
    of: ReturnType<typeof setting>;
}) {
    const value = useSyncExternalStore(subscribe, of.shown, unknown);
    return (
        <fieldset className="setting">
            <legend>{legend}</legend>
            {choices.map(c => (
                <label key={c.value}>
                    <input
                        type="radio"
                        name={name}
                        value={c.value}
                        checked={value === c.value}
                        onChange={() => of.choose(c.value)}
                    />
                    <span>
                        {c.label}
                        {c.note && <span className="muted setting-note">{c.note}</span>}
                    </span>
                </label>
            ))}
        </fieldset>
    );
}

export function ThemeChoice() {
    return <Choice name="theme" legend="Theme" choices={THEMES} of={theme_setting} />;
}

export function SizeChoice() {
    return <Choice name="size" legend="Size" choices={SIZES} of={size_setting} />;
}
