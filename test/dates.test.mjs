import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recent_age, relative_time, zoned_time } from '../lib/dates.mjs';

const NEW_YORK = 'America/New_York';
const NOW = Date.parse('2026-11-29T12:00:00Z');

test('zoned_time says a time in the zone, with its name', () => {
    assert.equal(zoned_time('2026-12-31T13:49:00Z', NEW_YORK), 'Dec 31, 08:49 EST');
    assert.equal(zoned_time('2026-07-01T13:49:00Z', NEW_YORK), 'Jul 1, 09:49 EDT');
    assert.equal(zoned_time('2026-12-31T13:49:00Z', 'UTC'), 'Dec 31, 13:49 UTC');
});

test('zoned_time: the day is the zone’s, and midnight is 00', () => {
    assert.equal(zoned_time('2027-01-01T03:00:00Z', NEW_YORK), 'Dec 31, 22:00 EST');
    assert.equal(zoned_time('2026-12-31T05:05:00Z', NEW_YORK), 'Dec 31, 00:05 EST');
});

test('zoned_time: – for what isn’t a time', () => {
    for (const at of [null, undefined, '', 'soon', NaN]) assert.equal(zoned_time(at, 'UTC'), '–');
});

test('zoned_time reads an InvokeDB date cell as UTC, and milliseconds', () => {
    assert.equal(zoned_time('2026-12-31 05:45:00 PM', NEW_YORK), 'Dec 31, 12:45 EST');
    assert.equal(zoned_time(Date.parse('2026-12-31T17:45:00Z'), NEW_YORK), 'Dec 31, 12:45 EST');
});

test('zoned_time: without the zone’s name for a column', () => {
    assert.equal(zoned_time('2026-12-31T17:45:00Z', NEW_YORK, { name: false }), 'Dec 31, 12:45');
});

test('zoned_time: the year when it isn’t `now`’s, by the zone’s calendar', () => {
    const now = Date.parse('2027-01-01T12:00:00Z');
    assert.equal(zoned_time('2027-01-01T03:00:00Z', 'UTC', { now }), 'Jan 1, 03:00 UTC');
    assert.equal(zoned_time('2027-01-01T03:00:00Z', NEW_YORK, { now }), 'Dec 31, 2026, 22:00 EST');
});

test('relative_time: just now, minutes, hours, yesterday, then the date', () => {
    const at = value => relative_time(value, NOW, 'UTC');
    assert.equal(at('2026-11-29T11:59:30Z'), 'just now');
    assert.equal(at('2026-11-29T13:00:00Z'), 'just now');
    assert.equal(at('2026-11-29T11:55:00Z'), '5 min ago');
    assert.equal(at('2026-11-29T10:00:00Z'), '2 h ago');
    assert.equal(at('2026-11-28T13:00:00Z'), '23 h ago');
    assert.equal(at('2026-11-28T11:00:00Z'), 'yesterday');
    assert.equal(at('2026-11-28 01:05:00 AM'), 'yesterday');
    assert.equal(at(Date.parse('2026-11-24T08:00:00Z')), 'Nov 24');
    assert.equal(at('2025-12-30T08:00:00Z'), 'Dec 30, 2025');
    assert.equal(at(null), '–');
    assert.equal(at('not a date'), '–');
});

test('relative_time: yesterday and the date are the zone’s', () => {
    // 22:00 on the 27th in New York, the 28th in UTC
    assert.equal(relative_time('2026-11-28T03:00:00Z', NOW, 'UTC'), 'yesterday');
    assert.equal(relative_time('2026-11-28T03:00:00Z', NOW, NEW_YORK), 'Nov 27');
});

test('recent_age: null once it’s older than yesterday, or no time', () => {
    assert.equal(recent_age('2026-11-29T10:00:00Z', NOW, 'UTC'), '2 h ago');
    assert.equal(recent_age('2026-11-28T01:00:00Z', NOW, 'UTC'), 'yesterday');
    assert.equal(recent_age('2026-11-27T23:00:00Z', NOW, 'UTC'), null);
    assert.equal(recent_age(null, NOW, 'UTC'), null);
});

test('recent_age: over 24 hours ago on the 25-hour day is still not a date', () => {
    // Summer time ends in New York on 2026-11-01: 00:10 EDT to 23:50 EST is 24 h 40 min
    assert.equal(recent_age('2026-11-01T04:10:00Z', Date.parse('2026-11-02T04:50:00Z'), NEW_YORK), 'yesterday');
});
