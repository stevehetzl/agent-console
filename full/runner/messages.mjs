// What the page is told of Claude's messages (full/README.md). Pure, tested in test/full-runner.test.mjs.

import { read_files } from '../files.mjs';
import { EDIT, read_edit } from './edit.mjs';
import { SHOW, read_shown } from './show.mjs';

const MAX_OUT = 1500;
const cut = (text, max) => (text.length > max ? text.slice(0, max) + '…' : text);
const text_of = content =>
    typeof content === 'string' ? content : (content ?? []).map(c => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n');

/** One line on what a tool is about to do. */
export function about(input = {}) {
    if (Array.isArray(input.questions)) return cut(input.questions.map(q => q.question).join(' '), 200);
    const first = ['description', 'command', 'file_path', 'notebook_path', 'pattern', 'path', 'url', 'query', 'skill', 'prompt'].find(
        k => typeof input[k] === 'string' && input[k]
    );
    return cut(first ? input[first].split('\n')[0] : JSON.stringify(input), 200);
}

const captions = input => cut((Array.isArray(input?.images) ? input.images : []).map(i => i?.caption).filter(Boolean).join(', '), 200);

/** What the step of a tool says of its input. */
const about_tool = (name, input) => (name === SHOW ? captions(input) : name === EDIT ? String(input?.path ?? '') : about(input));

/** Everything a tool would do, for the owner to approve: nothing is cut. */
export const whole = (name, input = {}) => (name === 'Bash' ? String(input.command ?? '') : JSON.stringify(input, null, 2));

const TICKED = '<projects>\nThe owner ticked these projects for this chat, on this Mac. Before working in one, read its AGENTS.md:\n';
const TICKED_END = '\n</projects>\n\n';
/** What Claude is told: the projects ticked (their paths), then the owner's words. */
export const with_projects = (text, paths) => (paths.length ? TICKED + paths.join('\n') + TICKED_END + text : text);
/** The owner's words alone, for a chat that's read back. */
const without_projects = said => (said.startsWith(TICKED) ? said.slice(said.indexOf(TICKED_END) + TICKED_END.length) : said);

/** The page's items for one message. `past`: read back from a transcript, where the owner's own words show too. */
export function read_message(m, { past = false } = {}) {
    if (m.parent_tool_use_id) return [];
    if (m.type === 'stream_event') {
        const d = m.event?.type === 'content_block_delta' ? m.event.delta : null;
        return d?.type === 'text_delta' ? [{ kind: 'delta', text: d.text }] : [];
    }
    if (m.type === 'assistant') {
        return (m.message?.content ?? []).flatMap(c => {
            if (c.type === 'text' && c.text.trim()) return [{ kind: 'text', text: c.text }];
            // A question has a card of its own
            if (c.type === 'tool_use' && (past || c.name !== 'AskUserQuestion')) {
                return [{ kind: 'tool', id: c.id, name: c.name, about: about_tool(c.name, c.input) }];
            }
            return [];
        });
    }
    if (m.type === 'user') {
        const content = m.message?.content;
        const results = (Array.isArray(content) ? content : [])
            .filter(c => c.type === 'tool_result')
            .flatMap(c => {
                const out = text_of(c.content);
                const images = c.is_error ? null : read_shown(out);
                const edit = c.is_error ? null : read_edit(out);
                const done = { kind: 'tool_done', id: c.tool_use_id, failed: !!c.is_error, out: cut(out, MAX_OUT) };
                if (edit) return [done, { kind: 'edit', tool: c.tool_use_id, ...edit }];
                return images ? [done, { kind: 'shown', id: c.tool_use_id, images }] : [done];
            });
        if (results.length || !past) return results;
        const { text, files } = read_files(without_projects(text_of(content).trim()));
        if (files.length) return [{ kind: 'you', text, files }];
        if (text.startsWith('[Request interrupted by user')) return [{ kind: 'note', text: 'Stopped.' }];
        // Claude Code's own notes to the model are user messages too, in tags
        return text && !text.startsWith('<') ? [{ kind: 'you', text }] : [];
    }
    if (m.type === 'system' && m.subtype === 'task_notification') {
        return [{ kind: 'note', text: cut(m.summary || `Background work ${m.status}`, 300) }];
    }
    if (m.type === 'result' && m.subtype !== 'success') {
        return [{ kind: 'note', failed: true, text: cut((m.errors ?? []).join('\n') || 'Stopped.', MAX_OUT) }];
    }
    if (m.type === 'result' && m.is_error) return [{ kind: 'note', failed: true, text: cut(m.result || 'It failed.', MAX_OUT) }];
    return [];
}
