import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extract_drafts } from '../bridge/lib.mjs';
import { bridge_url, drafts_unread, sse_parser, visible_text } from '../lib/plan-stream.mjs';

test('sse_parser returns whole events across chunk boundaries', () => {
    const p = sse_parser();
    assert.deepEqual(p.feed('event: session\ndata: {"type":"session","session_id":"a"}\n\nevent: te'), [
        { type: 'session', session_id: 'a' }
    ]);
    assert.deepEqual(p.feed('xt\ndata: {"type":"text","delta":"Hel'), []);
    assert.deepEqual(p.feed('lo"}\n\n'), [{ type: 'text', delta: 'Hello' }]);
    // CRLF line endings, junk and events without a type are skipped
    assert.deepEqual(p.feed('data: not json\r\n\r\ndata: {"x":1}\n\ndata: {"type":"denied","name":"Bash"}\r\n\r\n'), [
        { type: 'denied', name: 'Bash' }
    ]);
});

test('visible_text hides the draft block, even one still streaming', () => {
    assert.equal(visible_text('Plan:\n```issue-drafts\n[{"title":"x"}]\n```\n'), 'Plan:');
    assert.equal(visible_text('Plan:\n```issue-drafts\n[{"ti'), 'Plan:');
    assert.equal(visible_text('Just text'), 'Just text');
});

// A draft whose body holds code blocks of its own (#399), as Claude writes it: in JSON, on one line
const FENCE = '```';
const BODY = [
    '## Context',
    '',
    `${FENCE}svg`,
    '<svg viewBox="0 0 16 16"><path d="M0 0h16v16H0z"/></svg>',
    FENCE,
    '',
    'And the styles:',
    `${FENCE}css`,
    '.icon { fill: currentColor; }',
    FENCE
].join('\n');
const draft = title => ({ repo: 'me/app', title, body: BODY, labels: ['enhancement'] });
const block = (...drafts) => `${FENCE}issue-drafts\n${JSON.stringify(drafts, null, 2)}\n${FENCE}`;

test('a draft with code blocks in its body is read, and none of its JSON shows (#399)', () => {
    for (const reply of [
        `Plan:\n${block(draft('Icon'))}`,
        `Plan:\n${block(draft('Icon'))}\n`,
        `Plan:\n${block(draft('Icon'))}  \n`,
        `Plan:\n${block(draft('Icon'))}\n`.replace(/\n/g, '\r\n')
    ]) {
        assert.deepEqual(extract_drafts(reply), [draft('Icon')]);
        assert.equal(visible_text(reply), 'Plan:');
    }
    assert.equal(visible_text(`Plan:\n${block(draft('Icon'))}\nTell me if not.`), 'Plan:\n\nTell me if not.');
});

test('several drafts in a block, and several blocks, work with code in them (#399)', () => {
    const two = [draft('One'), draft('Two')];
    assert.deepEqual(extract_drafts(block(...two)), two);
    const revised = `First:\n${block(draft('Old'))}\nRevised:\n${block(...two)}`;
    assert.deepEqual(extract_drafts(revised), two);
    assert.equal(visible_text(revised), 'First:\n\nRevised:');
});

test('a half-streamed block shows no JSON, past an inner code block too (#399)', () => {
    const reply = `Plan:\n${block(draft('Icon'), draft('Two'))}`;
    const open = reply.indexOf('issue-drafts\n') + 'issue-drafts\n'.length;
    for (let end = open; end <= reply.length; end++) {
        assert.equal(visible_text(reply.slice(0, end)), 'Plan:', reply.slice(0, end));
        if (end < reply.length) assert.deepEqual(extract_drafts(reply.slice(0, end)), []);
    }
});

test('a block in a longer fence is read and hidden too (#399)', () => {
    // One more backtick at each end than block() writes
    const reply = `Plan:\n\`${block(draft('Icon'))}\`\nTell me if not.`;
    assert.deepEqual(extract_drafts(reply), [draft('Icon')]);
    assert.equal(visible_text(reply), 'Plan:\n\nTell me if not.');
});

test('drafts_unread: a finished reply whose block gave no drafts (#399)', () => {
    const reply = (text, more = {}) => ({ role: 'claude', text, drafts: [], done: true, ...more });
    const broken = `${FENCE}issue-drafts\n[{"title": "x",]\n${FENCE}`;
    assert.equal(drafts_unread(reply(broken)), true);
    // Never closed, or closed only on the JSON's own line
    assert.equal(drafts_unread(reply(`${FENCE}issue-drafts\n[{"ti`)), true);
    assert.equal(drafts_unread(reply(`${FENCE}issue-drafts\n[]${FENCE}`)), true);
    // The last block is the one read: an earlier one doesn't stand in for it
    const later = `${block(draft('Old'))}\n${broken}`;
    assert.deepEqual(extract_drafts(later), []);
    assert.equal(drafts_unread(reply(later)), true);
    // In a message before the last, which the bridge doesn't read
    assert.equal(drafts_unread(reply('Done.', { parts: [{ kind: 'text', text: broken }] })), true);

    assert.equal(drafts_unread(reply(block(draft('Icon')), { drafts: [draft('Icon')] })), false);
    assert.equal(drafts_unread(reply('No drafts here')), false);
    assert.equal(drafts_unread(reply(block())), false);
    assert.equal(drafts_unread(reply(broken, { done: false })), false);
    assert.equal(drafts_unread(reply(broken, { unfinished: true })), false);
    assert.equal(drafts_unread(reply(broken, { error: 'Stopped.' })), false);
    assert.equal(drafts_unread(reply(broken, { role: 'you' })), false);
});

test('bridge_url accepts only an origin', () => {
    assert.equal(bridge_url('https://mini.tail0.ts.net:8443/'), 'https://mini.tail0.ts.net:8443');
    assert.equal(bridge_url(''), null);
    assert.equal(bridge_url(undefined), null);
    assert.equal(bridge_url('javascript:alert(1)'), null);
    assert.equal(bridge_url('https://mini.ts.net/path'), null);
});
