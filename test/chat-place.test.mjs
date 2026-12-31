import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chat_place } from '../lib/chat-place.mjs';

/** Stands in for a DOM element: what holds it, and nothing else. */
function element() {
    const el = {
        parentNode: null,
        appendChild(child) {
            child.parentNode = el;
        },
        remove() {
            el.parentNode = null;
        }
    };
    return el;
}

const NAMED = { c: 'c1', ticket: null, doc: null, repo: null };

test('chat_place: the chats go to the panel’s body, to the page while it shows, and back', () => {
    const place = chat_place();
    const [host, body, slot] = [element(), element(), element()];
    place.hold(host);
    place.settle(body);
    assert.equal(host.parentNode, body);
    const leave = place.visit(slot, NAMED);
    assert.equal(host.parentNode, slot);
    assert.equal(place.read().on_page, true);
    leave();
    assert.equal(host.parentNode, body);
    assert.equal(place.read().on_page, false);
    assert.equal(place.read().moves, 3);
});

test('chat_place: moved without loading a frame again where the browser can', () => {
    const place = chat_place();
    const [host, body, slot] = [element(), element(), element()];
    const how = [];
    body.moveBefore = () => {
        throw new Error('not on the page yet');
    };
    slot.moveBefore = (child, before) => {
        how.push(before);
        child.parentNode = slot;
    };
    place.hold(host);
    place.settle(body);
    assert.equal(host.parentNode, body);
    place.visit(slot, null);
    assert.equal(host.parentNode, slot);
    assert.deepEqual(how, [null]);
    // Only the first move, which couldn't be done so, loads a frame again
    assert.deepEqual([place.read().moves, place.read().loads], [2, 1]);
});

test('chat_place: the page can be there before the panel', () => {
    const place = chat_place();
    const [host, body, slot] = [element(), element(), element()];
    place.visit(slot, NAMED);
    assert.equal(place.read().on_page, true);
    place.hold(host);
    assert.equal(host.parentNode, slot);
    // The panel's body appearing doesn't take them from the page
    place.settle(body);
    assert.equal(host.parentNode, slot);
    assert.equal(place.read().moves, 1);
});

test('chat_place: what the address named is taken once, and a left page drops it', () => {
    const place = chat_place();
    const slot = element();
    const leave = place.visit(slot, NAMED);
    assert.equal(place.read().arrival, NAMED);
    place.arrived(NAMED);
    assert.equal(place.read().arrival, null);
    leave();
    const named = { ...NAMED };
    const again = place.visit(slot, named);
    assert.equal(place.read().visits, 2);
    // An older one taken late changes nothing
    place.arrived(NAMED);
    assert.equal(place.read().arrival, named);
    again();
    assert.equal(place.read().arrival, null);
});

test('chat_place: leaving a slot that was replaced changes nothing', () => {
    const place = chat_place();
    const [host, first, second] = [element(), element(), element()];
    place.hold(host);
    const leave_first = place.visit(first, NAMED);
    place.visit(second, NAMED);
    leave_first();
    assert.equal(host.parentNode, second);
    assert.equal(place.read().on_page, true);
});

test('chat_place: subscribers hear changes only, and read() is the same object between them', () => {
    const place = chat_place();
    let heard = 0;
    const stop = place.subscribe(() => heard++);
    assert.equal(place.read(), place.initial());
    place.hold(element());
    place.say('checking');
    assert.equal(heard, 0);
    place.say('online');
    assert.equal(heard, 1);
    assert.equal(place.read(), place.read());
    assert.equal(place.read().status, 'online');
    stop();
    place.say('offline');
    assert.equal(heard, 1);
});

test('chat_place: the element held is taken away again', () => {
    const place = chat_place();
    const [host, body] = [element(), element()];
    place.settle(body);
    const drop = place.hold(host);
    assert.equal(host.parentNode, body);
    drop();
    assert.equal(host.parentNode, null);
});
