'use client';

// The page's frame (#223): the left sidebar (brand, sections, a collapse button at its foot) and
// the content column, whose header holds the Chat button and the account (`account`). The
// sidebar stays in place while the page scrolls. Collapsed to icons is remembered in this
// browser (lib/sidebar.mjs): an inline script in <head> marks <html> before the first paint, so
// CSS shows it collapsed with no jump, and this component only keeps its button's label in
// step. On phones there is no sidebar: the header shows the brand and a menu button that opens
// the same sections, closing on Esc, a tap outside or a choice.
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { SIDEBAR_ATTR, SIDEBAR_KEY, parse_collapsed, save_collapsed } from '@/lib/sidebar.mjs';

// Browser storage can be missing or refuse (private windows): the sidebar then stays expanded,
// and a collapse lasts until the reload
function load(): string | null {
    try {
        return window.localStorage.getItem(SIDEBAR_KEY);
    } catch {
        return null;
    }
}
function save(value: string) {
    try {
        window.localStorage.setItem(SIDEBAR_KEY, value);
    } catch {}
}

export function Shell({ nav, account, children }: { nav: ReactNode; account: ReactNode; children: ReactNode }) {
    const [collapsed, setCollapsed] = useState(false);
    const [menu, setMenu] = useState(false);
    const aside = useRef<HTMLElement | null>(null);
    const menuButton = useRef<HTMLButtonElement | null>(null);

    // After hydration, take what the inline script (or storage) says
    useEffect(() => {
        const frame = requestAnimationFrame(() =>
            setCollapsed(
                document.documentElement.getAttribute(SIDEBAR_ATTR) === 'collapsed' || parse_collapsed(load())
            )
        );
        return () => cancelAnimationFrame(frame);
    }, []);

    // The phone menu closes on Esc (focus back on its button) and on a tap outside it
    useEffect(() => {
        if (!menu) return;
        // The menu comes before its button in the page, so Tab from the button would skip it:
        // opening it moves focus to its first section, and Tab past the last one reaches the
        // header again
        aside.current?.querySelector<HTMLElement>('a.side-link')?.focus();
        const outside = (e: PointerEvent) => {
            const t = e.target as Node;
            if (aside.current?.contains(t) || menuButton.current?.contains(t)) return;
            setMenu(false);
        };
        const key = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            setMenu(false);
            menuButton.current?.focus();
        };
        document.addEventListener('pointerdown', outside);
        document.addEventListener('keydown', key);
        return () => {
            document.removeEventListener('pointerdown', outside);
            document.removeEventListener('keydown', key);
        };
    }, [menu]);

    const toggle = () => {
        const now = !collapsed;
        setCollapsed(now);
        if (now) document.documentElement.setAttribute(SIDEBAR_ATTR, 'collapsed');
        else document.documentElement.removeAttribute(SIDEBAR_ATTR);
        save(save_collapsed(now));
    };

    return (
        <div className="shell">
            <aside
                id="sidebar"
                className="sidebar"
                ref={aside}
                data-open={menu ? '' : undefined}
                // A choice of section closes the phone menu
                onClick={e => {
                    if ((e.target as Element).closest('a')) setMenu(false);
                }}
            >
                {/* Home goes by the session (app/route.ts, #267), so never a prefetched answer */}
                <Link href="/" prefetch={false} className="brand side-brand" data-tip="agent-console">
                    <BrandMark />
                    <span className="side-label">agent-console</span>
                </Link>
                {nav}
                <button
                    type="button"
                    className="side-link side-collapse"
                    aria-controls="sidebar"
                    aria-expanded={!collapsed}
                    data-tip={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                    onClick={toggle}
                >
                    <svg
                        className="side-icon collapse-icon"
                        width="18"
                        height="18"
                        viewBox="0 0 18 18"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                    >
                        <rect x="2.5" y="3" width="13" height="12" rx="2" />
                        <path d="M7 3v12" />
                        <path d="M12 7.5 10.5 9l1.5 1.5" />
                    </svg>
                    <span className="side-label">{collapsed ? 'Expand sidebar' : 'Collapse sidebar'}</span>
                </button>
            </aside>
            <div className="content">
                <header className="page-top">
                    <button
                        ref={menuButton}
                        type="button"
                        className="menu-button"
                        aria-controls="sidebar"
                        aria-expanded={menu}
                        aria-label="Menu"
                        onClick={() => setMenu(m => !m)}
                    >
                        <svg
                            width="18"
                            height="18"
                            viewBox="0 0 18 18"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.6"
                            strokeLinecap="round"
                            aria-hidden="true"
                        >
                            {menu ? <path d="M4.5 4.5l9 9M13.5 4.5l-9 9" /> : <path d="M3 5h12M3 9h12M3 13h12" />}
                        </svg>
                    </button>
                    <Link href="/" prefetch={false} className="brand phone-brand">
                        <BrandMark />
                        <span className="brand-name">agent-console</span>
                    </Link>
                    {account}
                </header>
                <main>{children}</main>
            </div>
        </div>
    );
}

/** The favicon's >_ mark (app/icon.svg) in the theme's colours, so it shows on either theme */
function BrandMark() {
    return (
        <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
            <rect width="32" height="32" rx="7" fill="var(--ink)" />
            <path
                d="M8.5 9.5 15 16l-6.5 6.5"
                fill="none"
                stroke="var(--surface)"
                strokeWidth="3.2"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
            <rect x="16.5" y="20.4" width="8.5" height="3.2" rx="1.6" fill="var(--accent)" />
        </svg>
    );
}
