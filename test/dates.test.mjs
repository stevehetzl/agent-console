import assert from 'node:assert/strict';
import { test } from 'node:test';
import { zoned_time } from '../lib/dates.mjs';

test('zoned_time says a time in the zone, with its name', () => {
    assert.equal(zoned_time('2026-12-31T13:49:00Z', 'America/New_York'), 'Dec 31, 08:49 EST');
    assert.equal(zoned_time('2026-07-01T13:49:00Z', 'America/New_York'), 'Jul 1, 09:49 EDT');
    assert.equal(zoned_time('2026-12-31T13:49:00Z', 'UTC'), 'Dec 31, 13:49 UTC');
});

test('zoned_time: the day is the zone’s, and midnight is 00', () => {
    assert.equal(zoned_time('2027-01-01T03:00:00Z', 'America/New_York'), 'Dec 31, 22:00 EST');
    assert.equal(zoned_time('2026-12-31T05:05:00Z', 'America/New_York'), 'Dec 31, 00:05 EST');
});

test('zoned_time: – for what isn’t a time', () => {
    for (const at of [null, undefined, '', 'soon']) assert.equal(zoned_time(at, 'UTC'), '–');
});
