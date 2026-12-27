import { test } from 'node:test';
import assert from 'node:assert/strict';
import { panel_requests } from '../lib/panel-requests.mjs';

test('ask: false with no panel listening, so the link is followed', () => {
    assert.equal(panel_requests().ask({}), false);
});

test('ask: the panel listening gets the request, once each', () => {
    const channel = panel_requests();
    const got = [];
    const stop = channel.listen(r => got.push(r));
    assert.equal(channel.ask('a'), true);
    assert.deepEqual(got, ['a']);
    stop();
    assert.equal(channel.ask('b'), false);
    assert.deepEqual(got, ['a']);
});

test('listen: an earlier listener’s unsubscribe leaves a later one', () => {
    const channel = panel_requests();
    const stop = channel.listen(() => {});
    const got = [];
    channel.listen(r => got.push(r));
    stop();
    assert.equal(channel.ask('a'), true);
    assert.deepEqual(got, ['a']);
});
