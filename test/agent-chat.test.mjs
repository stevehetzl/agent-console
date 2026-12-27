import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    apply_event,
    check_images,
    composer_height,
    data_url_image,
    image_src,
    IMAGE_TYPES,
    marked_turns,
    merge_turns,
    STOPPED,
    MAX_IMAGE_BYTES,
    MAX_IMAGES,
    screenshots,
    conversation_turns,
    conversation_when,
    history_entries,
    history_step,
    parse_conversation_list,
    parse_slash,
    remember,
    slash_menu,
    SLASH_COMMANDS,
    step_view,
    returned_text,
    take_queued,
    turn_parts,
    turns_mark,
    unqueue
} from '../lib/agent-chat.mjs';

const empty = { role: 'claude', text: '', tools: [], drafts: [], done: false };

test('apply_event builds a reply from the bridge events', () => {
    let t = apply_event(empty, { type: 'text', delta: 'Hel' });
    t = apply_event(t, { type: 'text', delta: 'lo' });
    t = apply_event(t, { type: 'tool', name: 'Read', detail: '/a.md' });
    t = apply_event(t, { type: 'denied', name: 'Bash' });
    t = apply_event(t, { type: 'drafts', drafts: [{ repo: null, title: 'x', body: '', labels: [] }] });
    assert.equal(t.text, 'Hello');
    assert.deepEqual(t.tools, ['Read /a.md', 'Bash: not allowed']);
    assert.equal(t.drafts.length, 1);
    // The result's text replaces the streamed text; an error result says so
    t = apply_event(t, { type: 'result', text: 'Hello there', is_error: true });
    assert.equal(t.text, 'Hello there');
    assert.equal(t.error, 'Claude stopped with an error');
    assert.equal(apply_event(empty, { type: 'error', message: 'boom' }).error, 'boom');
    // Events about the conversation leave the reply alone
    assert.equal(apply_event(empty, { type: 'conversation', id: 'x' }), empty);
    assert.equal(apply_event(empty, { type: 'session', session_id: 'x' }), empty);
});

test('conversation_turns: a stored conversation as done turns, malformed parts dropped', () => {
    const turns = conversation_turns({
        turns: [
            { role: 'you', text: 'Add a thing', at: '2026-11-29T10:00:00.000Z' },
            {
                role: 'claude',
                text: 'Drafted.',
                tools: ['Read /a', 3],
                drafts: [{ repo: 'me/app', title: 'T', body: 'B', labels: ['bug', 1] }, { title: 2 }],
                error: null
            },
            { role: 'system', text: 'x' },
            null
        ]
    });
    assert.deepEqual(turns, [
        { role: 'you', text: 'Add a thing', tools: [], drafts: [], done: true },
        {
            role: 'claude',
            text: 'Drafted.',
            tools: ['Read /a'],
            drafts: [{ repo: 'me/app', title: 'T', body: 'B', labels: ['bug'] }],
            done: true
        }
    ]);
    assert.equal(conversation_turns({ turns: [{ role: 'claude', text: '', error: 'Stopped.' }] })[0].error, 'Stopped.');
    assert.deepEqual(conversation_turns(null), []);
});

test('turns_mark: what was streamed matches what the bridge kept, and a change shows (#295)', () => {
    const you = { role: 'you', text: 'Hi', tools: [], drafts: [], done: true };
    let reply = apply_event(empty, { type: 'text', delta: 'Hello' });
    reply = apply_event(reply, { type: 'tool', name: 'Read', detail: '/a.md' });
    const stored = conversation_turns({
        turns: [
            { role: 'you', text: 'Hi' },
            { role: 'claude', text: 'Hello', tools: ['Read /a.md'], drafts: [], error: null }
        ]
    });
    const mark = turns_mark([you, reply]);
    assert.equal(turns_mark(stored), mark);
    // A reply read half written, then finished: as many turns, another mark
    for (const later of [{ text: 'Hello there' }, { tools: [] }, { drafts: [{}] }, { error: 'Stopped.' }]) {
        assert.notEqual(turns_mark([you, { ...reply, ...later }]), mark);
    }
    assert.equal(turns_mark([]), '');
});

test('turns_mark: a turn read half written still differs after the chat’s own turns (#295)', () => {
    const you = { role: 'you', text: 'Hi', tools: [], drafts: [], done: true };
    const whole = { ...empty, text: 'Hello there', done: true };
    const own = [you, { ...empty, text: 'Sure', done: true }];
    // What a chat that read "Hello" holds after its own turn, against what the bridge has then
    const seen = turns_mark([you, { ...whole, text: 'Hello' }]) + turns_mark(own);
    assert.notEqual(turns_mark([you, whole, ...own]), seen);
    // Read whole, its own turn added: the same, so the view stays
    assert.equal(turns_mark([you, whole, ...own]), turns_mark([you, whole]) + turns_mark(own));
});

// A message and its reply as this chat streamed them, and as the bridge kept them (#302)
const said = (text, more = {}) => ({ role: 'you', text, tools: [], drafts: [], done: true, ...more });
const streamed = (events, more = {}) => ({ ...events.reduce(apply_event, { ...empty, here: true }), done: true, ...more });
const kept = (...pairs) =>
    conversation_turns({
        turns: pairs.flatMap(([text, reply, images]) => [
            { role: 'you', text, images },
            { role: 'claude', text: '', tools: [], drafts: [], ...reply }
        ])
    });
const draft = { repo: null, title: 'T', body: 'B', labels: [] };
const delta = d => ({ type: 'text', delta: d });
const read = { type: 'tool', name: 'Read', detail: '/a.md' };

test('merge_turns: a stopped reply keeps its text, steps in order, "Stopped." and screenshots', () => {
    const you = said('Look', { images: [{ media_type: 'image/png', data: 'AAAA' }] });
    const reply = streamed([delta('First. '), read, delta('Then more')], { error: STOPPED });
    const shown = [you, reply];
    // Read before the bridge finished, after it did, and with a little more than got here
    for (const theirs of [
        { text: 'First. ', tools: ['Read /a.md'] },
        { text: 'First. Then more', tools: ['Read /a.md'], error: STOPPED },
        { text: 'First. Then more and more', tools: ['Read /a.md'], error: STOPPED }
    ]) {
        const merged = merge_turns(shown, kept(['Look', theirs, 1]));
        assert.equal(merged.length, 2);
        assert.equal(merged[0], you);
        assert.equal(merged[1], reply);
    }
    // Also once the queued message after it was answered
    const next = [said('And?'), streamed([delta('Yes')])];
    const merged = merge_turns([...shown, ...next], kept(['Look', { text: 'First. ' }, 1], ['And?', { text: 'Yes' }]));
    assert.deepEqual(merged, [...shown, ...next]);
    assert.deepEqual(
        turn_parts(merged[1]).map(p => p.kind),
        ['text', 'step', 'text']
    );
});

test('merge_turns: stopped with nothing streamed stays "Stopped.", and gets drafts the bridge has', () => {
    const none = [said('Hi'), streamed([], { error: STOPPED })];
    assert.deepEqual(merge_turns(none, kept(['Hi', {}])), none);
    const merged = merge_turns(none, kept(['Hi', { drafts: [draft] }]));
    assert.deepEqual(merged[1], { ...none[1], drafts: [draft] });
});

test('merge_turns: a half-written reply read from the bridge is replaced once it is finished', () => {
    const half = kept(['Plan it', { text: 'Let me look through the whole repo first. ', tools: ['Read /a.md'] }]);
    // The finished text is the last message's, so it can be shorter
    const done = kept(['Plan it', { text: 'Drafted.', tools: ['Read /a.md'], drafts: [draft] }]);
    assert.deepEqual(merge_turns(half, done), done);
});

test('merge_turns: a reply cut off by a lost connection gives way only to one that got further', () => {
    const shown = [said('Hi'), streamed([delta('Hel')], { error: 'Lost the connection' })];
    assert.equal(merge_turns(shown, kept(['Hi', { text: 'Hel', error: STOPPED }]))[1], shown[1]);
    assert.equal(merge_turns(shown, kept(['Hi', { text: 'H' }]))[1], shown[1]);
    const whole = kept(['Hi', { text: 'Hello there' }]);
    assert.equal(merge_turns(shown, whole)[1], whole[1]);
});

test('merge_turns: a reply cut off here gets the bridge’s final text, even a shorter one', () => {
    const before = [delta('Let me look through the whole repo first. '), read];
    const shown = [said('Plan it'), streamed(before, { error: 'Lost the connection' })];
    const stored = kept(['Plan it', { text: 'Drafted.', tools: ['Read /a.md', 'Grep x'], drafts: [draft] }]);
    const merged = merge_turns(shown, stored);
    assert.equal(merged[1].error, undefined);
    assert.deepEqual(merged[1].drafts, [draft]);
    assert.deepEqual(turn_parts(merged[1]), [
        ...turn_parts(shown[1]),
        { kind: 'step', text: 'Grep x' },
        { kind: 'text', text: 'Drafted.' }
    ]);
    // The same the next time
    assert.deepEqual(merge_turns(merged, stored), merged);
    // Cut off in the final message, or after it: it's there once
    for (const got of ['Draf', 'Drafted.']) {
        const cut = [said('Plan it'), streamed([...before, delta(got)], { error: 'Lost the connection' })];
        const done = merge_turns(cut, kept(['Plan it', { text: 'Drafted.', tools: ['Read /a.md'] }]))[1];
        assert.equal(done.error, undefined);
        assert.deepEqual(
            turn_parts(done).map(p => p.text),
            ['Let me look through the whole repo first. ', 'Read /a.md', 'Drafted.']
        );
    }
    // One that ended in an error says that instead
    const failed = kept(['Plan it', { text: 'Too long.', tools: ['Read /a.md'], error: 'Claude stopped with an error' }]);
    assert.equal(merge_turns(shown, failed)[1].error, 'Claude stopped with an error');
    // A stopped one stays as it was
    const stopped = [said('Plan it'), streamed(before, { error: STOPPED })];
    assert.equal(merge_turns(stopped, stored)[1].error, STOPPED);
    assert.deepEqual(turn_parts(merge_turns(stopped, stored)[1]), turn_parts(stopped[1]));
});

test('merge_turns: a half-written copy adds to a cut-off reply, and the finished one keeps what streamed', () => {
    const shown = [said('Plan it'), streamed([delta('Let me look. '), read], { error: 'Lost the connection' })];
    const tools = ['Read /a.md', 'Grep x'];
    const half = kept(['Plan it', { text: 'Let me look. Now this. ', tools, cost_usd: null }]);
    const meanwhile = merge_turns(shown, half);
    assert.equal(meanwhile[1].error, 'Lost the connection');
    const so_far = [...turn_parts(shown[1]), { kind: 'text', text: 'Now this. ' }, { kind: 'step', text: 'Grep x' }];
    assert.deepEqual(turn_parts(meanwhile[1]), so_far);
    assert.deepEqual(merge_turns(meanwhile, half), meanwhile);
    const done = kept(['Plan it', { text: 'Drafted.', tools, drafts: [draft], cost_usd: 0.01 }]);
    const merged = merge_turns(meanwhile, done);
    assert.equal(merged[1].error, undefined);
    assert.deepEqual(merged[1].drafts, [draft]);
    assert.deepEqual(turn_parts(merged[1]), [...so_far, { kind: 'text', text: 'Drafted.' }]);
});

test('merge_turns: a cut-off reply with all the text loses the note once the bridge finishes', () => {
    const shown = [said('Hi'), streamed([delta('Hel')], { error: 'Lost the connection' })];
    const half = kept(['Hi', { text: 'Hello', cost_usd: null }]);
    const meanwhile = merge_turns(shown, half);
    assert.equal(meanwhile[1].error, 'Lost the connection');
    const done = kept(['Hi', { text: 'Hello', cost_usd: 0.01 }]);
    // The same text, but a change to read
    assert.notEqual(turns_mark(half), turns_mark(done));
    assert.deepEqual(merge_turns(meanwhile, done)[1], { ...meanwhile[1], error: undefined });
    const failed = kept(['Hi', { text: 'Hello', error: 'Claude stopped with an error', cost_usd: 0.01 }]);
    assert.equal(merge_turns(meanwhile, failed)[1].error, 'Claude stopped with an error');
});

test('merge_turns: turns added elsewhere show up where they happened', () => {
    const a = [said('One'), streamed([delta('1')])];
    const c = [said('Three'), streamed([delta('3')])];
    const stored = kept(['One', { text: '1' }], ['Two', { text: '2' }], ['Three', { text: '3' }], ['One', { text: '4' }]);
    const merged = merge_turns([...a, ...c], stored);
    assert.deepEqual(merged, [...a, stored[2], stored[3], ...c, stored[6], stored[7]]);
    // Nothing more the next time
    assert.deepEqual(merge_turns(merged, stored), merged);
    assert.deepEqual(merge_turns([], stored), stored);
    // The same message sent elsewhere first, not read before this chat's own
    const own = [said('continue'), streamed([delta('Mine')])];
    const both = kept(['continue', { text: 'Theirs, which is longer' }], ['continue', { text: 'Mine' }]);
    assert.deepEqual(merge_turns(own, both), [both[0], both[1], ...own]);
});

test('merge_turns: a message the bridge never kept stays, apart from the one sent again', () => {
    const ok = [said('Go'), streamed([delta('Gone')])];
    const stored = kept(['Go', { text: 'Gone' }]);
    const refused = [said('Go'), streamed([], { error: 'busy', refused: true })];
    const lost = [said('Go'), streamed([], { error: 'Lost the connection' })];
    for (const failed of [refused, lost]) {
        assert.deepEqual(merge_turns([...failed, ...ok], stored), [...failed, ...ok]);
    }
    // Refused here, then sent from another chat: both show
    assert.deepEqual(merge_turns(refused, stored), [...refused, ...stored]);
});

test('merge_turns: a cleared view stays cleared, with what comes after', () => {
    const stored = kept(['One', { text: '1' }], ['Two', { text: '2' }]);
    const cleared = marked_turns(turns_mark(stored.slice(0, 2)) + turns_mark(stored.slice(2)));
    assert.equal(cleared, 4);
    assert.equal(marked_turns(turns_mark([])), 0);
    assert.deepEqual(merge_turns([], stored, cleared), []);
    const later = kept(['One', { text: '1' }], ['Two', { text: '2' }], ['Three', { text: '3' }]);
    assert.deepEqual(merge_turns([], later, cleared), later.slice(4));
    // What this chat sent after clearing stays as it was here
    const own = [said('Three'), streamed([delta('3')])];
    assert.deepEqual(merge_turns(own, later, cleared), own);
});

test('take_queued sends what was typed meanwhile as one turn, as much as fits', () => {
    const q = (...texts) => texts.map(text => ({ text, images: [] }));
    assert.deepEqual(take_queued([]), { prompt: '', images: [], rest: [] });
    assert.deepEqual(take_queued(q('one')), { prompt: 'one', images: [], rest: [] });
    assert.deepEqual(take_queued(q('one', 'two', 'three')), { prompt: 'one\n\ntwo\n\nthree', images: [], rest: [] });
    // Over the limit, the rest waits for the turn after
    assert.deepEqual(take_queued(q('aaaa', 'bbbb', 'cc'), 10), { prompt: 'aaaa\n\nbbbb', images: [], rest: q('cc') });
    // The first always goes, even alone over the limit
    assert.deepEqual(take_queued(q('a'.repeat(12), 'b'), 10), { prompt: 'a'.repeat(12), images: [], rest: q('b') });
});

test('take_queued combines the queued screenshots, at most 4 a turn (#99)', () => {
    const img = n => ({ media_type: 'image/png', data: `AA${n}A` });
    const queue = [
        { text: 'one', images: [img(1), img(2)] },
        { text: '', images: [img(3)] },
        { text: 'three', images: [img(4)] },
        { text: 'four', images: [img(5)] }
    ];
    const first = take_queued(queue);
    assert.equal(first.prompt, 'one\n\nthree');
    assert.deepEqual(first.images, [img(1), img(2), img(3), img(4)]);
    assert.deepEqual(first.rest, [queue[3]]);
    // An image-only message after an image-only one leaves the prompt empty
    assert.deepEqual(take_queued([{ text: '', images: [img(1)] }, { text: '', images: [img(2)] }]), {
        prompt: '',
        images: [img(1), img(2)],
        rest: []
    });
});

test('check_images: allowed types, 5 MB each, 4 a message, with a reason for the rest (#99)', () => {
    const f = (type, size = 1000, name = 'shot.png') => ({ type, size, name });
    const ok = check_images(0, [f('image/png'), f('image/jpeg'), f('image/gif'), f('image/webp')]);
    assert.equal(ok.take.length, 4);
    assert.equal(ok.error, null);
    const bad = check_images(0, [f('application/pdf', 10, 'a.pdf'), f('image/svg+xml', 10, 'b.svg')]);
    assert.deepEqual(bad.take, []);
    assert.match(bad.error, /a\.pdf isn’t a PNG, JPEG, GIF or WebP image/);
    assert.match(bad.error, /b\.svg/);
    assert.equal(check_images(0, [f('image/png', MAX_IMAGE_BYTES)]).take.length, 1);
    const big = check_images(0, [f('image/png', MAX_IMAGE_BYTES + 1, 'big.png')]);
    assert.deepEqual(big.take, []);
    assert.match(big.error, /big\.png is over 5 MB/);
    // Three attached already: one more fits
    const more = check_images(3, [f('image/png'), f('image/png')]);
    assert.equal(more.take.length, 1);
    assert.match(more.error, new RegExp(`At most ${MAX_IMAGES} screenshots a message; 1 left out`));
    assert.match(check_images(0, [f('', 1, '')]).error, /That file/);
});

test('data_url_image reads a data URL as { media_type, data }; image_src turns it back', () => {
    assert.deepEqual(data_url_image('data:image/png;base64,iVBORw0K'), { media_type: 'image/png', data: 'iVBORw0K' });
    assert.deepEqual(data_url_image('data:image/WEBP;base64,AAAA'), { media_type: 'image/webp', data: 'AAAA' });
    for (const bad of ['', 'data:image/svg+xml;base64,AAAA', 'data:image/png,raw', 'data:image/png;base64,', null]) {
        assert.equal(data_url_image(bad), null);
    }
    assert.equal(image_src({ media_type: 'image/png', data: 'AAAA' }), 'data:image/png;base64,AAAA');
    assert.equal(screenshots(1), '1 screenshot');
    assert.equal(screenshots(3), '3 screenshots');
});

test('conversation_turns: a stored message keeps how many screenshots it had (#99)', () => {
    const [you, claude, bad] = conversation_turns({
        turns: [
            { role: 'you', text: '', images: 2 },
            { role: 'claude', text: 'A login page.', images: 3 },
            { role: 'you', text: 'x', images: 'many' }
        ]
    });
    assert.equal(you.image_count, 2);
    assert.ok(!('image_count' in claude));
    assert.ok(!('image_count' in bad));
});

test('returned_text puts unsent messages back in the box, before what is typed (#293)', () => {
    const q = (...texts) => texts.map(text => ({ text, images: [] }));
    assert.equal(returned_text(q('one', 'two'), ''), 'one\n\ntwo');
    assert.equal(returned_text(q('one'), 'typed'), 'one\n\ntyped');
    assert.equal(returned_text(q('one'), '  '), 'one');
    // Screenshots alone leave the typed text as it is
    assert.equal(returned_text(q(''), 'typed'), 'typed');
});

test('unqueue takes one queued message out', () => {
    assert.deepEqual(unqueue(['a', 'b', 'c'], 1), ['a', 'c']);
    assert.deepEqual(unqueue(['a'], 5), ['a']);
});

test('composer_height grows from 2 lines to 10, then scrolls', () => {
    // 20px lines, 8px of padding
    assert.deepEqual(composer_height(28, 20, 8), { height: 48, scroll: false });
    assert.deepEqual(composer_height(108, 20, 8), { height: 108, scroll: false });
    assert.deepEqual(composer_height(208, 20, 8), { height: 208, scroll: false });
    assert.deepEqual(composer_height(400, 20, 8), { height: 208, scroll: true });
    assert.deepEqual(composer_height(100.4, 20.3, 8), { height: 101, scroll: false });
    assert.deepEqual(composer_height(NaN, 20, 8), { height: 48, scroll: false });
});

test('parse_conversation_list keeps well-formed entries', () => {
    assert.deepEqual(
        parse_conversation_list({
            conversations: [
                { id: 'a', title: 'Fix it', updated_at: '2026-11-29T10:00:00.000Z', messages: 3 },
                { id: 'b', title: '', updated_at: '2026-11-28T10:00:00.000Z' },
                { id: 3, updated_at: 'x' },
                null
            ]
        }),
        [
            { id: 'a', title: 'Fix it', updated_at: '2026-11-29T10:00:00.000Z', messages: 3 },
            { id: 'b', title: 'Untitled', updated_at: '2026-11-28T10:00:00.000Z', messages: 0 }
        ]
    );
    assert.deepEqual(parse_conversation_list(null), []);
});

test('conversation_when: recent ones by how long ago, older ones by day and time', () => {
    const now = Date.parse('2026-11-29T12:00:00.000Z');
    assert.equal(conversation_when('2026-11-29T11:59:30.000Z', now), 'just now');
    assert.equal(conversation_when('2026-11-29T11:55:00.000Z', now), '5 min ago');
    assert.equal(conversation_when('2026-11-29T09:00:00.000Z', now), '3 h ago');
    assert.equal(conversation_when('2026-11-27T14:05:00.000Z', now, 'UTC'), 'Nov 27, 14:05');
    assert.equal(conversation_when('not a date', now), '');
});

test('apply_event keeps the steps and the text in the order they streamed (#84)', () => {
    let t = empty;
    for (const e of [
        { type: 'text', delta: 'Let me ' },
        { type: 'text', delta: 'look.' },
        { type: 'tool', name: 'Read', detail: 'agent-console/AGENTS.md' },
        { type: 'tool', name: 'Grep', detail: '"agent-button"' },
        { type: 'text', delta: 'Found it.' },
        { type: 'denied', name: 'Bash' },
        { type: 'result', text: 'Found it.' }
    ]) {
        t = apply_event(t, e);
    }
    assert.deepEqual(t.parts, [
        { kind: 'text', text: 'Let me look.' },
        { kind: 'step', text: 'Read agent-console/AGENTS.md' },
        { kind: 'step', text: 'Grep "agent-button"' },
        { kind: 'text', text: 'Found it.' },
        { kind: 'step', text: 'Bash: not allowed' }
    ]);
    // A result's text shows only when none streamed
    const read = apply_event(empty, { type: 'tool', name: 'Read', detail: '' });
    assert.deepEqual(apply_event(read, { type: 'result', text: 'Done' }).parts, [
        { kind: 'step', text: 'Read' },
        { kind: 'text', text: 'Done' }
    ]);
});

test('turn_parts: streamed parts in order; a stored turn its steps, then its text', () => {
    const streamed = {
        ...empty,
        parts: [
            { kind: 'text', text: 'Hi' },
            { kind: 'step', text: 'Read a' },
            { kind: 'text', text: 'x```issue-drafts\n[]```' }
        ]
    };
    assert.deepEqual(
        turn_parts(streamed, s => s.replace(/```issue-drafts[\s\S]*/, '')),
        [
            { kind: 'text', text: 'Hi' },
            { kind: 'step', text: 'Read a' },
            { kind: 'text', text: 'x' }
        ]
    );
    const stored = { ...empty, text: 'Answer', tools: ['Read a', 'Grep b'], done: true };
    assert.deepEqual(turn_parts(stored), [
        { kind: 'step', text: 'Read a' },
        { kind: 'step', text: 'Grep b' },
        { kind: 'text', text: 'Answer' }
    ]);
    // A text left empty (only the draft block) isn't shown
    assert.deepEqual(
        turn_parts({ ...empty, text: 'drafts' }, () => ''),
        []
    );
});

test('remember keeps sent messages newest first, once each, up to a limit', () => {
    assert.deepEqual(remember([], ' hi '), ['hi']);
    assert.deepEqual(remember(['b', 'a'], 'a'), ['a', 'b']);
    assert.deepEqual(remember(['a'], '  '), ['a']);
    assert.deepEqual(remember(['c', 'b', 'a'], 'd', 3), ['d', 'c', 'b']);
});

test('history_entries: this conversation newest first, then the older ones, each once', () => {
    const turns = [
        { role: 'you', text: 'first' },
        { role: 'claude', text: 'ok' },
        { role: 'you', text: 'second' }
    ];
    assert.deepEqual(history_entries(turns, ['second', 'older', 'first', 'oldest']), [
        'second',
        'first',
        'older',
        'oldest'
    ]);
    assert.deepEqual(history_entries([], []), []);
});

test('history_step: ↑ in an empty box walks back, ↓ forward, then back to an empty box', () => {
    const h = ['newest', 'older', 'oldest'];
    let s = history_step(h, -1, 'ArrowUp', '');
    assert.deepEqual(s, { index: 0, text: 'newest' });
    s = history_step(h, s.index, 'ArrowUp', s.text);
    assert.deepEqual(s, { index: 1, text: 'older' });
    s = history_step(h, s.index, 'ArrowUp', s.text);
    assert.deepEqual(s, { index: 2, text: 'oldest' });
    // At the oldest it stays
    assert.deepEqual(history_step(h, 2, 'ArrowUp', 'oldest'), { index: 2, text: 'oldest' });
    assert.deepEqual(history_step(h, 2, 'ArrowDown', 'oldest'), { index: 1, text: 'older' });
    assert.deepEqual(history_step(h, 0, 'ArrowDown', 'newest'), { index: -1, text: '' });
    // The box's own keys: text the owner typed (or changed), ↓ when not browsing, no history
    assert.equal(history_step(h, -1, 'ArrowUp', 'typing'), null);
    assert.equal(history_step(h, 1, 'ArrowUp', 'older, edited'), null);
    assert.equal(history_step(h, -1, 'ArrowDown', ''), null);
    assert.equal(history_step([], -1, 'ArrowUp', ''), null);
    assert.equal(history_step(h, -1, 'Enter', ''), null);
});

test('slash commands: / lists them, a known one runs, another /word is unknown', () => {
    assert.deepEqual(
        slash_menu('/').map(c => c.name),
        SLASH_COMMANDS.map(c => c.name)
    );
    assert.deepEqual(
        slash_menu('/re').map(c => c.name),
        ['resume']
    );
    assert.deepEqual(
        slash_menu('/N').map(c => c.name),
        ['new']
    );
    assert.deepEqual(slash_menu('/x'), []);
    assert.deepEqual(slash_menu('/new please'), []);
    assert.deepEqual(slash_menu('hello'), []);
    assert.deepEqual(parse_slash('/new'), { command: 'new' });
    assert.deepEqual(parse_slash(' /Resume '), { command: 'resume' });
    assert.deepEqual(parse_slash('/clear'), { command: 'clear' });
    assert.deepEqual(parse_slash('/help'), { unknown: 'help' });
    // A message that starts with a path, or has words after the command, is a message
    assert.equal(parse_slash('/etc/hosts is wrong'), null);
    assert.equal(parse_slash('/new thing'), null);
    assert.equal(parse_slash('new'), null);
});

test('the panel checks screenshots by the bridge’s own limits (#99)', async () => {
    const bridge = await import('../bridge/lib.mjs');
    assert.deepEqual(IMAGE_TYPES, bridge.IMAGE_TYPES);
    assert.equal(MAX_IMAGES, bridge.MAX_IMAGES);
    assert.equal(MAX_IMAGE_BYTES, bridge.MAX_IMAGE_BYTES);
});

test('step_view shows a step as Claude Code shows a tool call', () => {
    assert.deepEqual(step_view('Read lib/boards.mjs'), { name: 'Read', detail: 'lib/boards.mjs', note: null });
    assert.deepEqual(step_view('Bash gh issue list --state open'), {
        name: 'Bash',
        detail: 'gh issue list --state open',
        note: null
    });
    assert.deepEqual(step_view('TodoWrite'), { name: 'TodoWrite', detail: null, note: null });
    assert.deepEqual(step_view('Write: not allowed'), { name: 'Write', detail: null, note: 'not allowed' });
    // The same text apply_event makes for each event
    const t = apply_event(empty, { type: 'denied', name: 'Edit' });
    assert.equal(step_view(t.tools[0]).note, 'not allowed');
});
