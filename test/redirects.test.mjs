// next.config.ts's redirects run before pages, so one whose source is a page's address hides
// the page (#264: the pre-#11 /runs redirect hid the Runs page, #233).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import next_config from '../next.config.ts';
import { SECTIONS } from '../lib/sidebar.mjs';

// Next's test helper needs the global that Next's own server sets, before it loads
globalThis.AsyncLocalStorage = AsyncLocalStorage;
const { default: testing } = await import('next/experimental/testing/server.js');

const ORIGIN = 'https://console.example';

/** Where the config sends a path (path and query), or null when it leaves it to the pages. */
async function redirect_of(path) {
    const res = await testing.unstable_getResponseFromNextConfig({
        url: `${ORIGIN}${path}`,
        nextConfig: next_config
    });
    const to = testing.getRedirectUrl(res);
    return to && to.replace(ORIGIN, '');
}

test('no sidebar section’s address is redirected away', async () => {
    for (const s of SECTIONS) assert.equal(await redirect_of(s.href), null, s.href);
});

test('the Runs page keeps its filters and chosen run', async () => {
    assert.equal(await redirect_of('/runs?status=failed&project=invokedb&run=1-2'), null);
});

test('an old link to one run still reaches its page under Evals', async () => {
    assert.equal(await redirect_of('/runs/123-456'), '/evals/invokedb/runs/123-456');
});

test('/ is left to app/route.ts, which picks by the session (#267)', async () => {
    assert.equal(await redirect_of('/'), null);
});

test('Work’s old links from / still reach it, with their query', async () => {
    assert.equal(await redirect_of('/?board=2'), '/boards?board=2');
    assert.equal(await redirect_of('/?done=3'), '/boards?done=3');
});
