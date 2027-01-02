// Holds the Claude sessions behind the gate (full/README.md). Each chat is one Claude Code session that
// stays running between messages, so its background work can report back.

import { randomUUID } from 'node:crypto';
import { MAX_FILES, as_file, with_files } from '../files.mjs';
import { tickets_in } from '../page/words.js';
import { read_message, whole, with_projects } from './messages.mjs';

/** Claude processes kept at once, until the owner sets another number. Each takes about 200 MB, and what it runs (tests, builds) far more. */
export const USUAL_PLACES = 4;
/** The most that can be set. */
export const MOST_PLACES = 12;
const is_places = n => Number.isInteger(n) && n >= 1 && n <= MOST_PLACES;
/** How long the owner has to look at a chat by themselves before they're told of it. */
const UNSEEN_MS = 60_000;
/** How long Claude has to start telling of a background task that ended, before its chat counts as idle. */
const REPORT_MS = 15_000;
const MAX_ITEMS = 2000;
const MAX_CHATS = 200;
/** Tickets remembered of a chat. */
const MAX_TICKETS = 50;
/** What a chat is named from: its first messages and its latest, each cut to this. */
const NAMED_FROM = { first: 2, last: 6, characters: 1500 };

/**
 * `find_file(id)`: where an attached file is. `folders()`: where a chat may run, a Map of names to paths, the usual one first. `query`: the Agent SDK's. `history(id)`: a session's past messages. `load`/`save`: the list of chats.
 * `name_chat(said, signal)`: `{ title, about }`, a name and a description for a chat where that was said, or null when it isn't clear yet.
 * `models()` and `effort_of(model)`: models.mjs's. `pick`: the last `{ model, effort }` picked, which a new chat starts with, kept with `save_pick`. Null in either is Claude Code's own setting.
 * `places`: how many sessions at once, as last set, kept with `save_places`.
 * `servers()`: MCP servers of our own for one session, made anew for each, as one serves a single session.
 * `tell_owner(what, where)`: Claude `finished`, `asks` or `failed` in a chat nobody has looked at since.
 */
export function create_runner({ query, history, load, save, find_file, folders, name_chat = async () => null, tell_owner = () => {}, unseen_ms = UNSEEN_MS, report_ms = REPORT_MS, models = async () => ({ models: [], usual: null }), effort_of = async () => null, pick = { model: null, effort: null }, save_pick = () => {}, places = USUAL_PLACES, save_places = () => {}, servers = () => ({}), options = {} }) {
    if (!is_places(places)) places = USUAL_PLACES;
    /** Goes up each time everything is stopped. */
    let stops = 0;
    let naming = new AbortController();
    const folder_path = name => {
        const found = folders().get(name);
        if (!found) throw new Error('no such project');
        return found;
    };
    const [usual] = folders().keys();
    const chats = new Map(load().map(c => [c.id, fresh(c)]));

    function fresh({ id, title, about = null, named = false, at, started = false, context = null, model = null, effort = null, folder = usual, tickets = [], projects = folder === usual ? [] : [folder] }) {
        return { projects, id, title, about, named, naming: null, at, started, context, model, effort, folder, tickets, items: null, live: null, working: false, since: null, tasks: new Map(), waiting: new Map(), queued: new Map(), watchers: new Set(), looked: 0, told: new Set(), stopping: false, reporting: null, leaving: false };
    }
    const keep = () => {
        const newest = [...chats.values()].sort((a, b) => b.at - a.at);
        for (const c of newest.slice(MAX_CHATS)) if (!c.live && !c.watchers.size) chats.delete(c.id);
        save(newest.slice(0, MAX_CHATS).map(({ id, title, about, named, at, started, context, model, effort, folder, tickets, projects }) => ({ id, title, about, named, at, started, context, model, effort, folder, tickets, projects })));
    };
    const find = id => {
        const chat = chats.get(id);
        if (!chat) throw new Error('no such chat');
        return chat;
    };
    const tell = (chat, item) => {
        // Pieces of a reply are only for whoever is looking: the whole reply follows
        if (item.kind !== 'delta') {
            chat.items.push(item);
            if (chat.items.length > MAX_ITEMS) chat.items.splice(0, chat.items.length - MAX_ITEMS);
        }
        for (const watcher of chat.watchers) watcher(item);
    };
    /** A queued message takes its place in the chat once Claude reads it, or once it never will (`unread`). */
    const unqueue = (chat, id, more = {}) => {
        const item = chat.queued.get(id);
        if (!item) return false;
        chat.queued.delete(id);
        tell(chat, { ...item, ...more, kind: 'you' });
        return true;
    };
    const look = chat => {
        chat.looked = Date.now();
        chat.told.clear();
    };
    /** Tells the owner of it a little later, if it still holds and they haven't looked: once, until they do. */
    const tell_later = (chat, what) => {
        const at = Date.now();
        const holds = () => (what === 'asks' ? chat.waiting.size > 0 : !chat.working && !chat.tasks.size);
        setTimeout(() => {
            if (chat.looked >= at || chat.told.has(what) || !holds()) return;
            chat.told.add(what);
            tell_owner(what, chat.projects.join(', ') || chat.folder);
        }, unseen_ms).unref();
    };
    const set_working = (chat, working) => {
        if (chat.working === working) return;
        chat.working = working;
        chat.since = Date.now();
        for (const watcher of chat.watchers) watcher({ kind: 'state', working });
    };
    /** How full Claude's context is, in percent. The session knows it by itself: asking costs no tokens. */
    async function measure(chat, me) {
        const usage = await me.session.getContextUsage({ detail: 'summary' }).catch(() => null);
        if (!usage || chat.live !== me || chat.context === usage.percentage) return;
        chat.context = usage.percentage;
        keep();
        for (const watcher of chat.watchers) watcher({ kind: 'context', percent: chat.context });
    }
    /** Until a chat has a name its title is how its first message starts. A name or description stays once given. Tried at each message and each reply, one after the other. */
    function name(chat) {
        if (chat.named && chat.about) return;
        const { signal } = naming;
        const try_it = async () => {
            if ((chat.named && chat.about) || signal.aborted) return;
            const said = chat.items
                .filter(i => i.kind === 'you' || i.kind === 'text')
                .map(i => ({ who: i.kind === 'you' ? 'Owner' : 'Claude', text: (i.text.trim() || (i.files ?? []).map(f => f.name).join(', ')).slice(0, NAMED_FROM.characters) }));
            const got = await name_chat(said.filter((_, i) => i < NAMED_FROM.first || i >= said.length - NAMED_FROM.last), signal);
            if (!got || signal.aborted) return;
            Object.assign(chat, { title: chat.named ? chat.title : got.title, about: got.about, named: true });
            keep();
        };
        chat.naming = Promise.resolve(chat.naming).then(try_it).catch(e => console.error(`title: ${e.message}`));
    }
    async function fill(chat) {
        if (chat.items) return;
        chat.filling ??= (chat.started ? history(chat.id) : Promise.resolve([]))
            .catch(e => [{ failed: e.message }])
            .then(past => {
                chat.items = past
                    .flatMap(m => (m.failed ? [{ kind: 'note', failed: true, text: `Couldn’t read it back: ${m.failed}` }] : read_message(m, { past: true })))
                    .slice(-MAX_ITEMS);
                chat.filling = null;
            });
        await chat.filling;
    }

    const settle = (chat, id, result, how) => {
        const asked = chat.waiting.get(id);
        if (!asked) return false;
        chat.waiting.delete(id);
        asked.resolve(result);
        tell(chat, { kind: 'answered', id, how });
        return true;
    };
    const ask = chat => (name, input, { signal, title, decisionReason } = {}) =>
        new Promise(resolve => {
            const id = randomUUID();
            chat.waiting.set(id, { input, questions: name === 'AskUserQuestion' ? input.questions : null, resolve });
            const gone = () => settle(chat, id, { behavior: 'deny', message: 'Stopped' }, 'stopped');
            tell(
                chat,
                name === 'AskUserQuestion'
                    ? { kind: 'question', id, questions: input.questions }
                    : { kind: 'ask', id, name, title: title ?? null, why: decisionReason ?? null, input: whole(name, input) }
            );
            tell_later(chat, 'asks');
            if (signal?.aborted) gone();
            else signal?.addEventListener('abort', gone, { once: true });
        });

    const live_chats = () => [...chats.values()].filter(c => c.live);
    /** One with a message queued, or a background task that just ended, is about to work. */
    const is_idle = c => !c.working && !c.tasks.size && !c.waiting.size && !c.queued.size && !c.reporting;
    /** Ends idle sessions: those the owner closed, then the oldest first, until at most `most` are left. False when more than that are at work. */
    function make_room(most) {
        for (const chat of live_chats()) if (chat.leaving && is_idle(chat)) close(chat);
        const live = live_chats();
        const idle = live.filter(is_idle).sort((a, b) => a.at - b.at);
        const over = Math.max(0, live.length - most);
        for (const chat of idle.slice(0, over)) close(chat);
        return idle.length >= over;
    }

    /** A background task ended: Claude mostly says something about it next. If not, the chat is idle after all. */
    function await_report(chat) {
        const mine = (chat.reporting = {});
        setTimeout(() => {
            // At work, Claude may only get to it once this turn is over
            if (chat.reporting !== mine || chat.working) return;
            chat.reporting = null;
            make_room(places);
        }, report_ms).unref();
    }

    /** `usual_model`: what Claude Code's settings say, for a chat with no model picked. Left out, a resumed session would keep the one it had. */
    function start(chat, usual_model) {
        const model = chat.model ?? usual_model;
        const cwd = folder_path(chat.folder);
        if (!make_room(places - 1)) throw new Error(`${live_chats().length} chats are at work already, and the limit is ${places}. Stop one first, or raise it in Settings.`);
        const queue = [];
        let wake = () => {};
        let ended = false;
        async function* input() {
            while (true) {
                while (queue.length) yield queue.shift();
                if (ended) return;
                await new Promise(resolve => (wake = resolve));
            }
        }
        const session = query({
            prompt: input(),
            options: {
                ...options,
                cwd,
                ...(model ? { model } : {}),
                ...(chat.effort ? { effort: chat.effort } : {}),
                ...(chat.started ? { resume: chat.id } : { sessionId: chat.id }),
                mcpServers: servers(),
                includePartialMessages: true,
                canUseTool: ask(chat)
            }
        });
        const me = {
            session,
            say(text, uuid) {
                queue.push({ type: 'user', uuid, message: { role: 'user', content: text }, parent_tool_use_id: null });
                wake();
            },
            end() {
                ended = true;
                wake();
                session.close();
            }
        };
        chat.live = me;
        read(chat, me);
    }

    async function read(chat, me) {
        let failed = null;
        try {
            for await (const m of me.session) {
                if (chat.live !== me) return;
                if (m.type === 'system' && m.subtype === 'init' && !chat.started) {
                    chat.started = true;
                    keep();
                }
                // An ambient one is no work: it neither shows nor keeps the chat's place
                if (m.type === 'system' && m.subtype === 'task_started' && !m.ambient) {
                    // One Claude waits for is part of its turn, not in the background
                    const shown = m.is_backgrounded !== false;
                    chat.tasks.set(m.task_id, { id: m.task_id, about: String(m.description ?? '').slice(0, 200), at: Date.now(), shown });
                }
                if (m.type === 'system' && m.subtype === 'task_updated' && m.patch?.is_backgrounded && chat.tasks.has(m.task_id)) chat.tasks.get(m.task_id).shown = true;
                if (m.type === 'system' && m.subtype === 'task_notification') {
                    // One Claude waited for is told of in the same turn
                    if (chat.tasks.get(m.task_id)?.shown) await_report(chat);
                    chat.tasks.delete(m.task_id);
                }
                if (m.type === 'assistant' || m.type === 'stream_event' || (m.type === 'system' && m.subtype === 'init')) {
                    // A new turn: this is the telling
                    if (!chat.working) chat.reporting = null;
                    set_working(chat, true);
                }
                if (m.type === 'command_lifecycle' && m.state === 'started' && unqueue(chat, m.command_uuid)) set_working(chat, true);
                if (m.type === 'command_lifecycle' && m.state === 'cancelled') unqueue(chat, m.command_uuid, { unread: true });
                // Claude Code calls a turn the owner ended an error, in words of its own
                const ended = chat.stopping && m.type === 'result' && m.subtype !== 'success';
                for (const item of ended ? [{ kind: 'note', text: 'Stopped.' }] : read_message(m)) tell(chat, item);
                if (m.type === 'result') {
                    // A task that ended during the turn may be told of in one of its own
                    if (chat.reporting) await_report(chat);
                    // Past its turn, whatever still counts as work can be seen and stopped
                    for (const task of chat.tasks.values()) task.shown = true;
                    set_working(chat, false);
                    // One the owner stopped is no news
                    if (!chat.stopping) tell_later(chat, m.subtype !== 'success' || m.is_error ? 'failed' : 'finished');
                    chat.stopping = false;
                    name(chat);
                }
                if (m.type === 'assistant' && !m.parent_tool_use_id) measure(chat, me);
                // The limit may have been lowered while it was at work
                if (m.type === 'result') measure(chat, me).finally(() => make_room(places));
            }
        } catch (e) {
            failed = e;
        }
        if (chat.live !== me) return;
        if (failed) tell(chat, { kind: 'note', failed: true, text: `Claude stopped: ${failed.message}` });
        gone(chat);
        if (failed) tell_later(chat, 'failed');
    }

    function gone(chat) {
        chat.live = null;
        chat.tasks.clear();
        chat.stopping = false;
        chat.reporting = null;
        chat.leaving = false;
        for (const id of [...chat.waiting.keys()]) settle(chat, id, { behavior: 'deny', message: 'Stopped' }, 'stopped');
        for (const id of [...chat.queued.keys()]) unqueue(chat, id, { unread: true });
        set_working(chat, false);
    }
    /** What a chat with a session is doing: `replying`, since when, and its background tasks, oldest first. */
    const live_state = c => ({
        replying: c.working,
        since: c.since ?? c.at,
        tasks: [...c.tasks.values()].filter(t => t.shown).map(({ id, about, at }) => ({ id, about, at }))
    });
    /** Ends the turn. What's queued stays, and Claude reads it right away. */
    async function interrupt(chat) {
        chat.stopping = chat.working;
        await chat.live?.session.interrupt();
    }
    function close(chat) {
        const me = chat.live;
        gone(chat);
        me.end();
    }

    async function set_model(chat, model, effort) {
        const { models: all, usual: own } = await models();
        const chosen = model === null ? own : all.find(m => m.id === model);
        if (!chosen) throw new Error('no such model');
        if (effort !== null && !chosen.efforts.includes(effort)) throw new Error('that model has no such effort');
        if (chat) {
            const set_effort = effort ?? chosen.effort ?? (await effort_of(chosen.id));
            const session = chat.live?.session;
            // One that isn't running gets them when it starts. To the SDK none is the account's model and the model's effort, not the settings': both by name
            await session?.setModel(chosen.id);
            chat.model = model;
            await session?.applyFlagSettings({ effortLevel: set_effort });
            chat.effort = effort;
            keep();
        }
        pick = { model, effort };
        save_pick(pick);
        return pick;
    }
    /** For what's picked before anything was said: takes its turn as a chat's does. */
    const no_chat = {};
    /** Every pick on its way, in any chat: a new one starts with the last. Never fails. */
    let all_picks = Promise.resolve();

    return {
        /** `looking`: the chat the owner has before them now, if any. */
        list(looking) {
            if (chats.has(looking)) look(chats.get(looking));
            return [...chats.values()]
                .sort((a, b) => b.at - a.at)
                .map(c => ({ id: c.id, title: c.title, about: c.about, at: c.at, folder: c.folder, tickets: c.tickets, projects: c.projects, model: c.model, effort: c.effort, working: c.working || c.tasks.size > 0, waiting: c.waiting.size > 0, live: c.live ? live_state(c) : null }));
        },
        folders,
        models,
        /** How many sessions may run at once, and the most that can be set. */
        places: () => ({ places, most: MOST_PLACES }),
        /** Fewer ends idle sessions over it, never one at work: those give way once they finish. */
        set_places(value) {
            if (!is_places(value)) throw new Error(`a number from 1 to ${MOST_PLACES}`);
            save_places(value);
            places = value;
            make_room(places);
            return { places, most: MOST_PLACES };
        },
        /** What a new chat starts with. */
        picked: () => pick,
        /**
         * Sets a chat's model and effort, from Claude's next step on, and what new chats start with. Without `id` only the latter.
         * Null in either is Claude Code's own setting, which this never writes.
         */
        async pick_model(id, model = null, effort = null) {
            const chat = id ? find(id) : null;
            // One after the other, so that the last one picked holds
            const turn = chat ?? no_chat;
            const done = Promise.resolve(turn.picking).then(() => set_model(chat, model, effort));
            turn.picking = done.catch(() => {});
            all_picks = Promise.all([all_picks, turn.picking]);
            return done;
        },
        /**
         * Says something in a chat, or in a new one when `id` is null, which runs in the usual folder.
         * `files`: ids of attached ones. `projects`: those ticked, which Claude is told when they changed.
         * While Claude works it's queued: Claude reads it at its next step, or with `at_once` right away, which ends what it's doing. Returns the chat's id.
         */
        async send(id, text, files = [], projects = undefined, at_once = false) {
            if (!Array.isArray(files) || files.length > MAX_FILES) throw new Error(`at most ${MAX_FILES} files a message`);
            if (typeof text !== 'string' || (!text.trim() && !files.length)) throw new Error('nothing to send');
            if (projects && !Array.isArray(projects)) throw new Error('no such project');
            const ticked = (projects ?? []).map(folder_path);
            const paths = files.map(f => find_file(f));
            const attached = paths.map(as_file);
            const title = (text.trim() || attached.map(f => f.name).join(', ')).split('\n')[0].slice(0, 80);
            const before = stops;
            // What was picked just before holds for this message
            await (id ? find(id).picking : all_picks);
            const chat = id ? find(id) : fresh({ id: randomUUID(), title, at: Date.now(), ...pick });
            await fill(chat);
            // Its message goes out either way
            const own = !chat.live && chat.started && !chat.model ? await models().catch(() => null) : null;
            if (stops !== before) throw new Error('Stopped before it was sent.');
            if (!chat.live) start(chat, own?.usual?.id);
            chats.set(chat.id, chat);
            chat.leaving = false;
            chat.at = Date.now();
            // A command has to come first in its message: they're told with the next one
            const tells = projects && !text.startsWith('/') && JSON.stringify(projects) !== JSON.stringify(chat.projects);
            if (tells) chat.projects = projects;
            chat.tickets = [...new Set([...chat.tickets, ...tickets_in(text)])].slice(-MAX_TICKETS);
            look(chat);
            keep();
            const item = { id: randomUUID(), text, ...(attached.length ? { files: attached } : {}) };
            const queued = chat.working || chat.queued.size > 0;
            if (queued) {
                chat.queued.set(item.id, item);
                for (const watcher of chat.watchers) watcher({ kind: 'queued', ...item });
            } else tell(chat, { kind: 'you', ...item });
            set_working(chat, true);
            chat.live.say(with_projects(with_files(text, paths), tells ? ticked : []), item.id);
            name(chat);
            // It was sent either way
            if (queued && at_once) await interrupt(chat).catch(e => console.error(`send now: ${e.message}`));
            return chat.id;
        },
        /** The owner's answer to an approval (`allow`) or a question (`answers`, one per question's text). */
        answer(id, ask_id, { allow, answers }) {
            const chat = find(id);
            const asked = chat.waiting.get(ask_id);
            if (!asked) throw new Error('that was answered already');
            if (allow !== true) return settle(chat, ask_id, { behavior: 'deny', message: 'The owner said no.' }, 'denied');
            if (!asked.questions) return settle(chat, ask_id, { behavior: 'allow', updatedInput: asked.input }, 'allowed');
            const given = Object.fromEntries(asked.questions.map(({ question }) => [question, String(answers?.[question] ?? '').trim()]));
            if (Object.values(given).some(a => !a)) throw new Error('answer every question');
            const updatedInput = { ...asked.input, answers: given };
            return settle(chat, ask_id, { behavior: 'allow', updatedInput }, Object.values(given).join(' · '));
        },
        /** As Esc in the terminal: this turn ends, the session stays. */
        async stop(id) {
            await interrupt(find(id));
        },
        /** Has Claude read a queued message now, and any queued with it. One it has read by now changes nothing. */
        async send_now(id, message) {
            const chat = find(id);
            if (chat.queued.has(message)) await interrupt(chat);
        },
        /** Ends one background task. Claude is told, and may say something about it. */
        async stop_task(id, task) {
            const chat = find(id);
            if (!chat.live || !chat.tasks.has(task)) throw new Error('That task has ended already.');
            await chat.live.session.stopTask(task);
        },
        /**
         * Ends a chat's session, which gives its place to another: now when it's idle, or else once its work is done, unless the owner
         * opens it or writes in it before that. The chat goes on with its next message.
         */
        end(id) {
            const chat = find(id);
            chat.leaving = !!chat.live;
            make_room(places);
        },
        /** Ends every session and its background work, and whatever is about to start one. `why` is told in each chat. */
        stop_all(why) {
            stops++;
            naming.abort();
            naming = new AbortController();
            const live = [...chats.values()].filter(c => c.live);
            for (const chat of live) {
                tell(chat, { kind: 'note', text: why });
                close(chat);
                // Nor what was about to be told
                look(chat);
            }
            return live.length;
        },
        /** Tells `watcher` all of a chat so far, then what comes. Returns how to stop. */
        async watch(id, watcher) {
            const chat = find(id);
            // Opened again after it was closed
            chat.leaving = false;
            await fill(chat);
            for (const item of chat.items) watcher(item);
            for (const item of chat.queued.values()) watcher({ kind: 'queued', ...item });
            if (chat.context !== null) watcher({ kind: 'context', percent: chat.context });
            watcher({ kind: 'state', working: chat.working });
            chat.watchers.add(watcher);
            // One named before there were descriptions gets its own when it's opened
            if (chat.named && !chat.naming && chat.items.some(i => i.kind === 'you' || i.kind === 'text')) name(chat);
            return () => chat.watchers.delete(watcher);
        }
    };
}
