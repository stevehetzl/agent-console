// After each deploy (#18): the Evals pages load, show InvokeDB's data for `invokedb`, and log
// no errors. Read-only: it only opens pages.
import { expect, test, type Page } from '@playwright/test';

const PROJECT = 'invokedb';

/** Every console error and uncaught exception the app's own pages raise. */
function watch_errors(page: Page, base: string): string[] {
    const errors: string[] = [];
    const origin = new URL(base).origin;
    page.on('pageerror', e => errors.push(`uncaught: ${e.message}`));
    page.on('console', msg => {
        if (msg.type() !== 'error') return;
        // Scripts Vercel injects on previews (its toolbar) aren't the app's
        const from = msg.location().url;
        if (from && !from.startsWith(origin)) return;
        errors.push(`console: ${msg.text()}${from ? ` (${from})` : ''}`);
    });
    return errors;
}

test.describe('after a deploy', () => {
    let errors: string[] = [];

    test.beforeEach(({ page, baseURL }) => {
        errors = watch_errors(page, baseURL!);
    });

    test.afterEach(() => {
        expect(errors, 'console errors on the page').toEqual([]);
    });

    test('Evals lists the invokedb project', async ({ page }) => {
        const res = await page.goto('/evals');
        expect(res?.ok()).toBe(true);
        await expect(page.locator(`.projects-table a[href="/evals/${PROJECT}"]`)).toBeVisible();
        // #185: the tiles and the charts across projects, each naming its dates
        await expect(page.locator('.tiles .tile').first()).toBeVisible();
        await expect(page.locator('.chart-span').first()).not.toBeEmpty();
    });

    test('signed out, the console opens on Chat, with every section in the sidebar', async ({ page }) => {
        const res = await page.goto('/');
        expect(res?.ok()).toBe(true);
        await expect(page).toHaveURL(/\/chat$/);
        // #223: the sections are the sidebar's; at phone width they sit behind the menu button
        const first = page.locator('nav.nav a').first();
        await expect(first).toHaveText('Chat');
        await expect(first).toHaveAttribute('aria-current', 'page');
        // #504: all of them, with a lock on Chat and Library
        await expect(page.locator('nav.nav a')).toHaveText([
            'Chat',
            'Evals',
            'Work',
            'Runs',
            'Library',
            'Docs',
            'Settings',
            'Admin'
        ]);
        await expect(page.locator('nav.nav .side-lock')).toHaveCount(2);
        // What a visitor gets: a message box that is off, and no frame
        await expect(page.locator('.chat-visitor-box')).toBeDisabled();
        await expect(page.locator('iframe.full-chat')).toHaveCount(0);
    });

    test('signed out, Library says what it is and Admin has no teardown', async ({ page }) => {
        await page.goto('/library');
        await expect(page.locator('.library-main .card')).toContainText('only the owner can open the Library');
        await expect(page.locator('.library-side')).toHaveCount(0);
        await page.goto('/admin');
        await expect(page.locator('.health-table tbody tr')).toHaveCount(4);
        await expect(page.locator('[aria-labelledby="projects-title"] tbody tr').first()).toBeVisible();
        await expect(page.locator('a[href*="/teardown"]')).toHaveCount(0);
        expect(await page.content()).not.toContain('pipeline-sandbox');
        await page.goto('/settings');
        await page.locator('.ticket-nav a', { hasText: 'Chat' }).click();
        await expect(page.locator('#places')).toBeDisabled();
    });

    test("the project's overview shows its runs", async ({ page }) => {
        const res = await page.goto(`/evals/${PROJECT}`);
        expect(res?.ok()).toBe(true);
        await expect(page.locator('.tiles .tile').first()).toBeVisible();
        await expect(page.locator('.tile-value').first()).not.toBeEmpty();
    });

    test('runs list and a run trace load', async ({ page }) => {
        const res = await page.goto(`/evals/${PROJECT}/runs`);
        expect(res?.ok()).toBe(true);
        const first = page.locator(`tbody a[href^="/evals/${PROJECT}/runs/"]`).first();
        await expect(first).toBeVisible();
        await first.click();
        await expect(page).toHaveURL(new RegExp(`/evals/${PROJECT}/runs/[^/?]+`));
        await expect(page.locator('h1.page-title')).toBeVisible();
        await expect(page.locator('dl.facts')).toBeVisible();
        await expect(page.locator('.waterfall, .card .empty').first()).toBeVisible();
    });

    test('Runs lists the finished runs and opens one', async ({ page }) => {
        const res = await page.goto('/runs?status=succeeded');
        expect(res?.ok()).toBe(true);
        const first = page.locator('a.runs-row').first();
        await expect(first).toBeVisible();
        await first.click();
        await expect(page).toHaveURL(/[?&]run=\d+-\d+/);
        await expect(page.locator('.runs-detail dl.facts')).toBeVisible();
        await expect(page.locator('.runs-detail a', { hasText: 'Full trace' })).toBeVisible();
    });

    test('time to signal shows work items', async ({ page }) => {
        const res = await page.goto(`/evals/${PROJECT}/signal`);
        expect(res?.ok()).toBe(true);
        await expect(page.locator('section.card h2').first()).toBeVisible();
    });
});
