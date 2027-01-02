import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { MAX_FILES, MAX_TEXT, both_files, both_texts, changes, merge, tab_sync } from '../full/page/tabs.js';
import { MAX_TABS, tab_store } from '../full/tabs.mjs';

const tab = (name, more) => ({ key: `key-of-${name}`, id: null, text: '', projects: null, files: [], ...more });
const names = tabs => tabs.map(t => t.key.slice(7)).join(' ');
const store = (...tabs) => tab_store({ kept: { rev: 1, tabs }, save() {} });

test('the mini keeps the tabs in their order, and nothing it wasn’t meant to', () => {
    const saved = [];
    const s = tab_store({ kept: null, save: v => saved.push(v) });
    s.change({ put: [tab('a'), tab('b')] });
    s.change({ put: [{ ...tab('c'), after: 'key-of-a', junk: 1 }, { ...tab('d'), after: null }] });
    assert.equal(names(s.state().tabs), 'd a c b');
    assert.ok(!JSON.stringify(s.state()).includes('junk'));
    s.change({ put: [tab('a', { text: 'hi' })], close: [{ key: 'key-of-d' }] });
    assert.deepEqual(saved.at(-1), s.state());
    assert.equal(s.state().tabs[0].text, 'hi');
    const before = s.state().rev;
    assert.equal(s.change({ put: [tab('a', { text: 'hi' })] }).rev, before);

    const odd = [{ key: '../x' }, { key: undefined }, { id: 5 }, { text: null }, { text: 'x'.repeat(MAX_TEXT + 1) }, { projects: 'a' }, { files: [{ id: 1, name: 'x' }] }, { files: null }];
    for (const more of odd) assert.throws(() => s.change({ put: [tab('ok'), tab('e', more)] }), /can’t be kept/);
    assert.throws(() => s.change({ put: Array.from({ length: MAX_TABS + 1 }, (_, i) => tab(`n${i}`)) }), /At most/);
    assert.equal(s.state().rev, before);
});

test('the mini: one tab a chat, and no file that’s gone', () => {
    const s = tab_store({ kept: { rev: 1, tabs: [tab('a', { id: 'chat', files: [{ id: 'x', name: 'x.png' }, { id: 'y', name: 'y.png' }] })] }, save() {}, has_file: id => id === 'y' });
    s.change({ put: [tab('b', { id: 'chat' })] });
    assert.equal(names(s.state().tabs), 'a');
    s.change({ put: [tab('b', { id: 'chat', text: 'unsent' })] });
    s.change({ put: [tab('b', { id: 'chat', text: 'unsent' })] });
    assert.deepEqual([names(s.state().tabs), s.state().tabs[0].text], ['a', 'unsent']);
    s.sweep();
    assert.deepEqual(s.state().tabs[0].files.map(f => f.id), ['y']);
    // Closed and opened again before the mini heard of either
    s.change({ put: [tab('c', { id: 'chat' })], close: [{ key: 'key-of-a', had: s.state().tabs[0] }] });
    assert.equal(names(s.state().tabs), 'c');
    // Typed in on a device that hasn't heard yet that it was sent
    s.change({ put: [tab('c', { id: null, text: 'more', changed: ['text'] })] });
    assert.deepEqual([s.state().tabs[0].id, s.state().tabs[0].text], ['chat', 'more']);
});

test('what to tell the mini', () => {
    const base = [tab('a'), tab('b')];
    assert.equal(changes([tab('a'), tab('b')], base), null);
    assert.equal(names(changes([tab('a', { text: 'x'.repeat(MAX_TEXT + 1) }), tab('b', { text: 'x' })], base).put), 'b');
    const sending = { name: 'big.png', sending: Promise.resolve() };
    assert.equal(changes([tab('a', { files: [sending] }), tab('b')], base), null);
    const { put, close } = changes([tab('a'), tab('c'), tab('d')], base);
    assert.deepEqual(put.map(t => [names([t]), t.after]), [['c', 'key-of-a'], ['d', 'key-of-c']]);
    assert.deepEqual(close, [{ key: 'key-of-b', had: { id: null, text: '', files: [] } }]);
});

test('what changed elsewhere shows, and what was done here stays', () => {
    const base = [tab('a', { text: 'x' }), tab('b'), tab('c'), tab('d')];
    const sending = { name: 'big.png', sending: Promise.resolve() };
    // b was typed in, c was closed, n is new
    const mine = [tab('a', { text: 'x', files: [sending] }), tab('b', { text: 'here' }), tab('n'), tab('d')];
    const [a] = mine;
    const next = merge(mine, base, [tab('a', { text: 'there' }), tab('b', { text: 'there' }), tab('c'), tab('e')]);
    assert.equal(names(next), 'a b n e');
    assert.equal(next[0], a);
    assert.equal(a.text, 'there');
    assert.deepEqual(a.files, [sending]);
    assert.equal(next[1].text, 'there\nhere');
    // Closed there but typed in here: it stays
    assert.equal(names(merge([tab('b', { text: 'here' })], [tab('b')], [])), 'b');
    // Opened on both: the mini's one, with what was written in the other
    const [y] = merge([tab('x', { id: 'chat', text: 'mine', files: [{ id: 'f', name: 'f' }, sending] })], [], [tab('y', { id: 'chat', text: 'theirs' })]);
    assert.deepEqual([names([y]), y.text, y.files.length], ['y', 'theirs\nmine', 2]);
    // Closed there while a file or a message was on its way from here
    for (const more of [{ files: [sending] }, { sending: true }]) assert.equal(names(merge([tab('b', more)], [tab('b')], [])), 'b');
    // The part changed here stays, the part changed there comes
    const [half] = merge([tab('b', { text: 'here' })], [tab('b')], [tab('b', { id: 'chat' })]);
    assert.deepEqual([half.id, half.text], ['chat', 'here']);
    // The one that's sending stays, with what was written in the other
    const own = tab('o', { id: 'chat', text: 'words', sending: true });
    assert.deepEqual([merge([own], [tab('o', { id: 'chat' })], [tab('p', { id: 'chat', text: 'theirs' })])[0] === own, own.text], [true, 'words\ntheirs']);
});

test('what two devices did to one text or its files: both count', () => {
    const cases = [
        ['', 'mine', 'theirs', 'theirs\nmine'],
        ['a', 'abc', 'ab', 'abc'],
        ['one two three', 'ONE two three', 'one two THREE', 'ONE two THREE'],
        ['hello', '', 'hello there', ' there'],
        ['hello', 'hello', 'changed', 'changed'],
        ['hello', 'mine', 'hello', 'mine'],
        ['abc', 'aXc', 'aYc', 'aY\nXc'],
        ['aaa', 'aaaa', 'aa', 'aaa'],
        ['<a>', '<b><a>', '<c><a>', '<c>\n<b><a>'],
        ['x😀', 'x😁', 'x😂', 'x😂\n😁']
    ];
    for (const [was, mine, theirs, want] of cases) assert.equal(both_texts(was, mine, theirs), want, want);
    const f = id => ({ id, name: id });
    const many = name => Array.from({ length: 12 }, (_, i) => f(name + i));
    assert.equal(both_files([], many('a'), many('b')).length, MAX_FILES);
    const going = { name: 'x', sending: true };
    assert.deepEqual(both_files([f('a'), f('b')], [f('b'), f('c'), going], [f('a'), f('b'), f('d')]), [f('b'), f('d'), f('c'), going]);
});

/** A page, stopped with its test also when that fails: its line would keep the run from ending. With its own tabs, on a line to the mini that takes `ms` each way and can be cut. */
function page(t, s, { tabs = [], ms = 5, fail = () => false, lose = () => false, had } = {}) {
    const p = { tabs, shown: 0 };
    p.sync = tab_sync({
        wait_ms: 5,
        retry_ms: 20,
        mine: () => p.tabs,
        show: next => ((p.tabs = next), p.shown++),
        async send(change) {
            const sent = structuredClone(change);
            await sleep(ms);
            if (fail()) throw new Error('down');
            const reply = structuredClone(s.change(sent));
            if (lose()) throw new Error('no reply');
            await sleep(ms);
            return reply;
        },
        listen(got, signal) {
            return new Promise(done => {
                const later = state => {
                    const copy = structuredClone(state);
                    setTimeout(() => got(copy), ms);
                };
                later(s.state());
                const stop = s.watch(later);
                p.cut = () => (stop(), done());
                signal.addEventListener('abort', p.cut);
            });
        }
    });
    p.sync.start(had);
    t.after(() => p.sync.stop());
    return p;
}
/** Until nothing has changed on the mini for a while. */
async function settle(s) {
    for (let rev = -1, i = 0; i < 50 && rev !== (rev = s.state().rev); i++) await sleep(150);
}

test('two devices end up with the same tabs', async t => {
    const s = store(tab('a'));
    const [one, two] = [page(t, s), page(t, s, { ms: 12 })];
    await settle(s);
    one.tabs.push(tab('b', { text: 'from one' }));
    two.tabs.push(tab('c', { text: 'from two' }));
    one.sync.changed();
    two.sync.changed();
    await settle(s);
    assert.equal(one.tabs.length, 3);
    assert.deepEqual(one.tabs, two.tabs);
    two.tabs = two.tabs.filter(t => t.text !== 'from one');
    two.sync.changed();
    await settle(s);
    assert.equal(names(one.tabs), 'a c');
    const shown = one.shown;
    await settle(s);
    assert.equal(one.shown, shown);
});

test('typing is never undone by its own echo, or by another tab’s news', async t => {
    const s = store(tab('a'), tab('b'));
    const [one, two] = [page(t, s, { ms: 9 }), page(t, s, { ms: 3 })];
    await settle(s);
    const [box, other] = [one.tabs[0], two.tabs[1]];
    let said = '';
    for (let i = 0; i < 60; i++) {
        // Also taking a letter back, to what the mini last had
        said = i % 5 === 4 ? said.slice(0, -1) : said + i;
        box.text = said;
        one.sync.changed();
        other.text += 'z';
        two.sync.changed();
        await sleep(3);
        assert.equal(box.text, said);
    }
    await settle(s);
    assert.equal(two.tabs[0].text, said);
    assert.equal(one.tabs[1].text, 'z'.repeat(60));
});

test('offline for hours, or both typing at once: nothing written is lost', async t => {
    const s = store(tab('a'));
    let down = true;
    const [phone, mac] = [page(t, s, { fail: () => down }), page(t, s, { ms: 8 })];
    await settle(s);
    phone.cut();
    phone.tabs[0].text = 'on the train';
    phone.sync.changed();
    mac.tabs[0].text = 'a long prompt';
    mac.sync.changed();
    await settle(s);
    down = false;
    await settle(s);
    assert.equal(s.state().tabs[0].text, 'a long prompt\non the train');
    for (let i = 0; i < 30; i++) {
        phone.tabs[0].text += 'p';
        mac.tabs[0].text = 'm' + mac.tabs[0].text;
        phone.sync.changed();
        mac.sync.changed();
        await sleep(4);
    }
    await settle(s);
    assert.equal(s.state().tabs[0].text, `${'m'.repeat(30)}a long prompt\non the train${'p'.repeat(30)}`);
    assert.deepEqual(phone.tabs, mac.tabs);
});

test('a tab closed by who hadn’t heard what was written in it stays', async t => {
    const s = store(tab('a'), tab('b'), tab('c', { text: 'known' }));
    let down = true;
    const phone = page(t, s, { fail: () => down });
    const mac = page(t, s);
    await settle(s);
    phone.cut();
    phone.tabs = phone.tabs.slice(0, 1);
    phone.sync.changed();
    mac.tabs[1].text = 'a long prompt';
    mac.sync.changed();
    await settle(s);
    down = false;
    await settle(s);
    assert.deepEqual([names(s.state().tabs), s.state().tabs[1].text], ['a b', 'a long prompt']);
    assert.deepEqual(phone.tabs, mac.tabs);
    // The close gets there first
    s.change({ close: [{ key: 'key-of-b', had: { id: null, text: '', files: [] } }] });
    assert.equal(names(s.state().tabs), 'a b');
    s.change({ close: [{ key: 'key-of-b', had: { id: null, text: 'a long prompt', files: [] } }] });
    assert.equal(names(s.state().tabs), 'a');
});

test('a text too long to keep stays in its box while the other tabs go on', async t => {
    const s = store(tab('a'), tab('b'));
    const [one, two] = [page(t, s), page(t, s)];
    await settle(s);
    const long = 'x'.repeat(MAX_TEXT + 1);
    one.tabs[0].text = long;
    one.tabs.push(tab('n', { text: long }));
    one.tabs[1].text = 'short';
    one.sync.changed();
    await settle(s);
    two.tabs[0].text = 'from two';
    two.sync.changed();
    await settle(s);
    assert.deepEqual([names(one.tabs), one.tabs[1].text, s.state().tabs[1].text], ['a b n', 'short', 'short']);
    assert.ok(one.tabs[0].text.includes(long) && one.tabs[2].text === long);
    // Cut short, it goes, with what the other wrote
    one.tabs[0].text = one.tabs[0].text.replace(long, 'cut');
    one.sync.changed();
    await settle(s);
    assert.equal(s.state().tabs[0].text, 'from two\ncut');
});

test('a page that goes while a change is on its way: told again, in any order, it’s there once', async t => {
    for (const again_first of [false, true]) {
        const s = store(tab('a', { text: 'so' }));
        const p = page(t, s, { ms: 30 });
        await settle(s);
        p.tabs[0].text = 'so far';
        p.tabs.push(tab('n', { text: 'new' }));
        const on_its_way = structuredClone(p.sync.unsent());
        p.sync.flush();
        p.tabs[0].text = 'so far, so good';
        const again = structuredClone(p.sync.unsent());
        assert.equal(again.put.length, 2);
        p.sync.stop();
        for (const change of again_first ? [again, on_its_way] : [on_its_way, again]) s.change(change);
        await settle(s);
        assert.deepEqual(s.state().tabs.map(x => x.text), ['so far, so good', 'new']);
    }
});

test('loaded again with the mini out of reach: what it hadn’t confirmed is merged, not put over', async t => {
    const s = store(tab('a', { text: 'so' }), tab('b'), tab('c'));
    const old = page(t, s, { fail: () => true });
    await settle(s);
    assert.equal(old.sync.unconfirmed(), null);
    old.tabs[0].text = 'so far';
    old.tabs = [...old.tabs.slice(0, 2), tab('n', { text: 'new' })];
    old.sync.changed();
    const { base, tabs } = JSON.parse(JSON.stringify(old.sync.unconfirmed()));
    old.sync.stop();
    s.change({ put: [tab('b', { text: 'from elsewhere', changed: ['text'] }), tab('a', { text: 'And so', changed: ['text'], had: { text: 'so', files: [] } })] });
    const p = page(t, s, { tabs, had: base });
    await settle(s);
    assert.deepEqual(s.state().tabs.map(x => x.text), ['And so far', 'from elsewhere', 'new']);
    assert.deepEqual(p.tabs, s.state().tabs);
    assert.equal(p.sync.unconfirmed(), null);
});

test('a new tab whose reply got lost keeps what another device wrote in it', async t => {
    const s = store(tab('a'));
    let lost = false;
    const phone = page(t, s, { lose: () => lost });
    const mac = page(t, s);
    await settle(s);
    lost = true;
    phone.tabs.push(tab('n'));
    phone.sync.changed();
    await sleep(8);
    phone.cut();
    await sleep(15);
    Object.assign(mac.tabs.find(t => t.key === 'key-of-n'), { id: 'chat', text: 'a long prompt' });
    mac.sync.changed();
    await sleep(30);
    lost = false;
    await settle(s);
    const { id, text } = s.state().tabs[1];
    assert.deepEqual([id, text], ['chat', 'a long prompt']);
    assert.deepEqual(phone.tabs, mac.tabs);
});

test('lines that drop and replies that get lost, at random: every word stays, and the devices agree', async t => {
    await Promise.all(
        Array.from({ length: 40 }, async (_, seed) => {
            // The same each run, but for the timers
            let n = seed + 1;
            const random = () => (n = (n * 48271) % 2147483647) / 2147483647;
            const s = store(tab('a'), tab('b'));
            let rough = true;
            const pages = ['p', 'q', 'r'].map((name, i) => Object.assign(page(t, s, { ms: 2 + i * 3, fail: () => rough && random() < 0.2, lose: () => rough && random() < 0.2 }), { name }));
            await sleep(60);
            let words = [];
            for (let i = 0; i < 40; i++) {
                const p = pages[Math.floor(random() * 3)];
                if (random() < 0.1) p.cut();
                if (random() < 0.05) p.tabs.push(tab(`${p.name}${i}`));
                if (random() < 0.08 && p.tabs.length > 1) {
                    // What it knew of goes with it, and nothing else
                    const [closed] = p.tabs.splice(Math.floor(random() * p.tabs.length), 1);
                    words = words.filter(w => !closed.text.includes(w));
                    p.sync.changed();
                }
                const its = p.tabs[Math.floor(random() * p.tabs.length)];
                // One letter each, and no two alike: none can be cut by what's put beside it
                const word = String.fromCodePoint(0x4e00 + i);
                words.push(word);
                its.text = random() < 0.5 ? its.text + word : word + its.text;
                p.sync.changed();
                await sleep(random() * 12);
            }
            rough = false;
            await settle(s);
            const all = s.state().tabs.map(x => x.text).join(' ');
            assert.deepEqual(words.filter(w => !all.includes(w)), [], `seed ${seed}`);
            for (const p of pages) assert.deepEqual(p.tabs, s.state().tabs, `seed ${seed}, ${p.name}`);
        })
    );
});

test('a line that drops: what was done meanwhile gets there, and a lock leaves nothing on its way', async t => {
    const s = store(tab('a'));
    let down = false;
    const p = page(t, s, { fail: () => down });
    await settle(s);
    down = true;
    p.cut();
    p.tabs[0].text = 'while it was down';
    p.sync.changed();
    await sleep(40);
    assert.equal(s.state().tabs[0].text, '');
    assert.equal(p.sync.unsent().put.length, 1);
    down = false;
    await settle(s);
    assert.equal(s.state().tabs[0].text, 'while it was down');
    assert.equal(p.sync.unsent(), null);

    p.tabs[0].text = 'typed as it locks';
    p.sync.changed();
    p.sync.stop();
    p.tabs = [];
    await settle(s);
    assert.equal(s.state().tabs.length, 1);
    assert.deepEqual(p.tabs, []);
});
