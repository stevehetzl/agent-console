'use client';

// The agent's chat (#44, #63), one per tab of the Chat panel and page (one set, #401) and of a
// ticket's Chats (components/chat-tabs.tsx). Talks to the bridge on the owner's Mac mini straight from the
// browser (bridge/README.md): GET /health to see whether
// it's reachable, POST /plan for each turn, streamed as server-sent events. There's no repo to
// pick: Claude works out which of the bridge's repos the owner means, and each draft names
// its own. Draft issues come back as cards, filed from there (#45, components/draft-batch.tsx).
//
// Conversations (#80) are kept by the bridge, beside the Claude sessions they resume (GET
// /conversations, GET /conversations/<id>). The tabs list them and choose which one this chat
// opens. A message sent while Claude works waits as pending and goes as the next turn
// (lib/agent-chat.mjs).
//
// The CLI feel (#84): Esc stops a turn, ↑ / ↓ in an empty box recall earlier messages (this
// conversation's, then those this browser kept), Claude's steps show between its text as they
// run, its replies and the owner's messages (#98) render as Markdown (components/markdown.tsx,
// never as HTML), and /new,
// /resume and /clear work in the box (typing / lists them). /clear (#367) leaves the conversation
// on the bridge and starts a new one here, with the same projects; while this chat answers or
// waits, the new one opens beside it.
//
// The tabs pass each chat the conversation to open (`initial`), hear which conversation it has
// (`onConversation`) and which projects are ticked in it (`onTicked`, #411), keep the
// conversation list themselves (`onResume`, `onNew` take /resume and /new, `onClearBusy` a /clear
// that must not stop a reply), and record its turns (`turn`, lib/chat-turns.mjs). Each chat
// sends as soon as its own conversation is free (#400): a message the bridge refuses (full, or
// that conversation still answering elsewhere) waits as pending and goes by itself once there's a
// place. A ticket's tabs also pass the ticket
// (`about`, #297), which a new conversation's first message gets in front of it. Next keeps a left
// page hidden (#295): shown again, a ticket's chat has its box and screenshots as they were, and
// reads its conversation again in case it went on elsewhere. The panel's chats are never hidden
// that way; they read it again each time the Chat page shows them (`visits`, #401).
//
// Tickets (#226): `#` at the start of a word lists Work's tickets (components/chat-tickets.ts,
// read when the menu first opens), filtered by number or title and by the projects chosen in the
// dropdown above the conversation (components/chat-projects.tsx, #243; remembered in this browser
// per conversation). With none chosen it offers no tickets and leads to the dropdown. A pick
// puts `owner/name#123` in the box. A ticket a message mentions links to its page on Work
// (components/markdown.tsx). The rules are lib/agent-chat.mjs's.
//
// Files (#229): `@` at the start of a word lists files the bridge finds (GET /files, asked as the
// owner types, straight from the browser) in the chosen projects and the owner's notes, the notes
// with their titles; with no project chosen only the notes, and a line leading to the dropdown. A
// pick puts `name/path` in the box. The chosen projects also go with every message (`repos`), so
// Claude knows which ones the owner means. Only those the bridge holds (GET /health) are sent; its
// list is read again when one is missing or refused, and a message names those it went without.
//
// Screenshots (#99): images pasted or dropped on the box are attached to the message (at most
// 4, 5 MB each, checked by check_images) and sent to the bridge as base64 with it; the turn
// shows them during the session, and a stored conversation only says how many there were.
//
// Files (#359): PDFs and text files from the owner's computer go the same ways, or through the
// attach button by the box (lib/attachments.mjs: which are taken and their limits). Each is a
// chip with its name and size; a stored conversation keeps only the names. A bridge that doesn't
// say it takes files (GET /health `attachments`) is sent none.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { check_files, data_bytes, file_size, read_attachment } from '@/lib/attachments.mjs';
import {
    add_attachments,
    apply_event,
    ask_files,
    at_query,
    check_images,
    composer_height,
    conversation_turns,
    data_url_image,
    file_menu,
    file_ref,
    files_url,
    hash_query,
    health_repos,
    health_takes_files,
    held_by_bridge,
    history_entries,
    history_step,
    image_src,
    IMAGE_TYPES,
    insert_ticket,
    MAX_PROMPT,
    menu_key,
    merge_turns,
    menu_scroll,
    parse_files,
    parse_slash,
    parse_working,
    place_free,
    REF_JOIN,
    refusal_wait,
    remember,
    returned_text,
    screenshots,
    send_with_projects,
    slash_menu,
    SLASH_COMMANDS,
    step_view,
    STOPPED,
    take_queued,
    ticket_menu,
    title_event,
    ticket_ref,
    toggle_all,
    toggle_working,
    turn_parts,
    turns_mark,
    unqueue,
    waiting_note,
    with_ticket_ref,
    with_working,
    working_of,
    WORKING_KEY,
    type Wait
} from '@/lib/agent-chat.mjs';
import { short_repo } from '@/lib/boards.mjs';
import type { ChatTicket } from '@/lib/chat-actions';
import { ChatProjects } from '@/components/chat-projects';
import { load_repos, load_tickets } from '@/components/chat-tickets';
import { DraftBatch, link_remembered, type Draft } from '@/components/draft-batch';
import { drafts_unread, sse_parser, visible_text } from '@/lib/plan-stream.mjs';
import { Markdown } from './markdown';

interface Part {
    kind: 'text' | 'step';
    text: string;
}

interface Image {
    media_type: string;
    data: string;
}

interface Attachment {
    name: string;
    media_type: string;
    data: string;
}

interface Turn {
    role: 'you' | 'claude';
    text: string;
    tools: string[];
    parts?: Part[];
    drafts: Draft[];
    // The owner's screenshots, during the session; a stored turn has only their count
    images?: Image[];
    image_count?: number;
    // And their attached files (#359); a stored turn has only their names
    files?: Attachment[];
    file_names?: string[];
    // The chosen projects this message went without, since the bridge doesn't hold them (#342)
    left_out?: string[];
    error?: string;
    done: boolean;
    // A reply streamed into this chat, and one the bridge refused (#302, merge_turns)
    here?: boolean;
    refused?: boolean;
    // A stored reply the bridge was still writing when it was read
    unfinished?: boolean;
}

interface Queued {
    text: string;
    images: Image[];
    files: Attachment[];
}

interface ChatFile {
    repo: string;
    path: string;
    title?: string;
}

/** The bridge's answer to one file search (its address), or why there's none. */
interface FileResult {
    url: string;
    files: ChatFile[];
    error: string;
}

/** How long after a Stop a refusal is taken as the stopped turn still finishing (killed within 5 s). */
const STOP_WAIT_MS = 8000;

/** How long typing pauses before the bridge is asked for files. */
const FILES_WAIT_MS = 100;

/** A pasted or dropped file as the image the bridge takes, or null if it can't be read. */
function read_image(file: File): Promise<Image | null> {
    return new Promise(done => {
        const r = new FileReader();
        r.onload = () => done(data_url_image(typeof r.result === 'string' ? r.result : '') as Image | null);
        r.onerror = () => done(null);
        r.readAsDataURL(file);
    });
}

/** A file (#359) read as the attachment to send, or why it isn't taken. */
async function read_file(file: File): Promise<{ file: Attachment } | { error: string }> {
    try {
        return read_attachment(file.name, new Uint8Array(await file.arrayBuffer()));
    } catch {
        return { error: `${file.name} couldn’t be read.` };
    }
}

const chips_of = (files: Attachment[]) => files.map(f => ({ name: f.name, size: data_bytes(f.data) }));

/** A message's attached files (#359): name, size when known, and × while it can be removed. */
function Chips({ files, onRemove }: { files: { name: string; size?: number }[]; onRemove?: (i: number) => void }) {
    return (
        <ul className="agent-chips" aria-label="Attached files">
            {files.map((f, i) => (
                <li key={i} className="agent-chip">
                    <span className="agent-chip-name" title={f.name}>
                        {f.name}
                    </span>
                    {f.size !== undefined && <span className="agent-chip-size">{file_size(f.size)}</span>}
                    {onRemove && (
                        <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onRemove(i)}>
                            ×
                        </button>
                    )}
                </li>
            ))}
        </ul>
    );
}

/** One of Claude's steps as Claude Code shows a tool call: ⏺ Name(detail), a refusal under it. */
function Step({ text }: { text: string }) {
    const s = step_view(text);
    return (
        <div className="plan-step">
            <span className="plan-step-mark" aria-hidden="true">
                ⏺
            </span>
            <span className="plan-step-text">
                <span className="plan-step-name">{s.name}</span>
                {s.detail !== null && `(${s.detail})`}
                {s.note && (
                    <span className="plan-step-note">
                        <span aria-hidden="true">⎿ </span>
                        {s.note}
                    </span>
                )}
            </span>
        </div>
    );
}

/** A message's screenshots as small thumbnails; a click opens one full size in the panel. */
function Thumbs({ images, onOpen, onRemove }: { images: Image[]; onOpen: (src: string) => void; onRemove?: (i: number) => void }) {
    return (
        <ul className="agent-thumbs">
            {images.map((img, i) => {
                const src = image_src(img);
                return (
                    <li key={i}>
                        <button
                            type="button"
                            className="agent-thumb"
                            onClick={() => onOpen(src)}
                            title="Open full size"
                            aria-label={`Screenshot ${i + 1}, open full size`}
                            style={{ backgroundImage: `url("${src}")` }}
                        />
                        {onRemove && (
                            <button
                                type="button"
                                className="agent-thumb-remove"
                                aria-label={`Remove screenshot ${i + 1}`}
                                onClick={() => onRemove(i)}
                            >
                                ×
                            </button>
                        )}
                    </li>
                );
            })}
        </ul>
    );
}

/** The owner's earlier messages, newest first, for ↑ / ↓ across conversations (#84). */
const HISTORY_KEY = 'agent-history';
function load_history(): string[] {
    try {
        const v: unknown = JSON.parse(window.localStorage.getItem(HISTORY_KEY) || '[]');
        return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    } catch {
        return [];
    }
}
function save_history(list: string[]) {
    try {
        window.localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
    } catch {}
}

/** Each conversation's chosen projects (#226), kept in this browser by conversation. */
function load_working(): Record<string, string[]> {
    try {
        return parse_working(window.localStorage.getItem(WORKING_KEY));
    } catch {
        return {};
    }
}
function save_working(id: string, repos: string[]) {
    try {
        window.localStorage.setItem(WORKING_KEY, JSON.stringify(with_working(load_working(), id, repos)));
    } catch {}
}

// offline: no answer (this device isn't on Tailscale, or the Mac mini or the bridge is down);
// refused: the bridge answered but turned this device away (another Tailscale user)
export type BridgeStatus = 'checking' | 'online' | 'offline' | 'refused';

/** A network failure in plain words, not the browser's "Failed to fetch" / "Load failed". */
const LOST = 'Lost the connection to the bridge. Check that this device is on Tailscale and the Mac mini is awake, then try again.';

/** This chat's turns among the browser tab's (#400, lib/chat-turns.mjs). */
export interface ChatTurn {
    /** It's sending: its tab shows it */
    start: () => void;
    /** Its turn is over (nothing to do without one) */
    end: () => void;
    /** The bridge didn't take the message, so there was no turn */
    refused: () => void;
    /** Calls `send` once `free` says the bridge has a place */
    wait: (free: () => Promise<boolean>, send: () => void) => void;
    /** Forgets this chat's waiting message, so it isn't sent once the chat is gone. */
    drop: () => void;
    /** Calls `fn` each time a turn ends, any chat's (#295); returns the unsubscribe. */
    on_end: (fn: () => void) => () => void;
}

export interface AgentChatProps {
    bridge: string;
    onStatus?: (s: BridgeStatus) => void;
    /** A conversation to open first (the tab's) */
    initial?: string | null;
    onConversation?: (id: string | null) => void;
    /** Whether the chat holds text, screenshots or messages (no link or past chat takes it then) */
    onFilled?: (filled: boolean) => void;
    /** The projects ticked here, at the start and on each change (+ and /new copy them, #411) */
    onTicked?: (repos: string[]) => void;
    /** The title Claude wrote for a new conversation arrived (#270) */
    onTitle?: (id: string, title: string) => void;
    turn: ChatTurn;
    /** /new */
    onNew: () => void;
    /** /clear while this chat answers or waits (#367): a new chat beside it, with these projects */
    onClearBusy: (working: string[]) => void;
    /** /resume; what it returns shows as the command's answer */
    onResume: () => string | void;
    /** The ticket (`owner/name#123`) a new conversation here is about (#297) */
    about?: string;
    /** Text to start the box with, not sent ("Chat about this", #226) */
    draft?: string;
    /** Files attached to the box as it starts, not sent (#414) */
    files?: Attachment[];
    /** The projects chosen as a new conversation starts (#226) */
    working?: string[];
    /** Focus the box once it shows (the tab row's +, #287) */
    focus?: boolean;
    /** Counts up each time the box is to take the focus again (#348) */
    focusAgain?: number;
    /** False while its tab is hidden: the box is sized once it shows */
    shown?: boolean;
    /** Ticket links open in a new browser tab (on a page, where leaving cuts a reply off) */
    ticketsInNewTab?: boolean;
    /** Counts the showings of the Chat page (#401): the conversation is read again on each */
    visits?: number;
}

export function AgentChat({
    bridge,
    onStatus,
    initial = null,
    onConversation,
    onFilled,
    onTicked,
    onTitle,
    turn,
    onNew,
    onClearBusy,
    onResume,
    about,
    draft = '',
    files: startFiles = [],
    working = [],
    focus = false,
    focusAgain = 0,
    shown = true,
    ticketsInNewTab = false,
    visits = 0
}: AgentChatProps) {
    const [status, setStatus] = useState<BridgeStatus>('checking');
    const [why, setWhy] = useState('');
    const [attempt, setAttempt] = useState(0);
    const [prompt, setPrompt] = useState(draft);
    // Where the caret is in the box, for the `#` and `@` menus, and where to put it (focusing the
    // box) after a pick, or once the box first shows with a draft or `focus`
    const [caret, setCaret] = useState(draft.length);
    const placeCaret = useRef<number | null>(draft || focus ? draft.length : null);
    // The repos on Work (null until read), the references with a ticket page, the projects chosen
    // in the dropdown, and the tickets the `#` menu offers
    const [repos, setRepos] = useState<string[] | null>(null);
    const [reposError, setReposError] = useState('');
    const [pages, setPages] = useState<Record<string, string>>({});
    // The repos with an agent queue (#462), for the draft cards; null until read, or unknown
    const [queues, setQueues] = useState<Set<string> | null>(null);
    const [ticked, setTickedState] = useState<string[]>(working);
    const tickedRef = useRef<string[]>(working);
    const setTicked = (next: string[]) => {
        tickedRef.current = next;
        setTickedState(next);
    };
    const [tickets, setTickets] = useState<ChatTicket[] | null>(null);
    const [ticketsError, setTicketsError] = useState('');
    // The repos the bridge holds (#229), and its latest answer for the `@` menu
    const [held, setHeld] = useState<string[]>([]);
    const heldRef = useRef<string[]>([]);
    const [fileResult, setFileResult] = useState<FileResult | null>(null);
    // The projects' dropdown (#243), and whether a `#` or `@` menu opened it (Esc goes back to
    // the box)
    const [projectsOpen, setProjectsOpen] = useState(false);
    const fromMenu = useRef(false);
    const projectsButton = useRef<HTMLButtonElement | null>(null);
    // The `#` or `@` whose menu Esc closed (the sign and its place in the box, "#3")
    const [dismissed, setDismissed] = useState<string | null>(null);
    const [turns, setTurns] = useState<Turn[]>([]);
    // The bridge's id for the open conversation; null until a new one's first turn starts
    const [conversationId, setConversationId] = useState<string | null>(initial);
    const [running, setRunning] = useState(false);
    // The initial conversation: still to read from the bridge, read, or why it couldn't be
    const [opening, setOpening] = useState<string>(initial ? 'pending' : 'done');
    // The bridge didn't take the message, and why: it's sent again when there's a place (#400)
    const [waiting, setWaiting] = useState<Wait | null>(null);
    // When a turn was last stopped here: the bridge takes a moment to finish it
    const stopped = useRef(0);
    // Messages not sent yet, oldest first: the next turn
    const [queue, setQueue] = useState<Queued[]>([]);
    // The screenshots (#99) and files (#359) attached to the message being written, why some
    // weren't, and the screenshot open full size
    const [attached, setAttachedState] = useState<Image[]>([]);
    const [attachedFiles, setFilesState] = useState<Attachment[]>(startFiles);
    const [attachError, setAttachError] = useState('');
    // Whether the bridge says it takes files
    const takesFiles = useRef(false);
    const picker = useRef<HTMLInputElement | null>(null);
    const [viewing, setViewing] = useState<string | null>(null);
    const abort = useRef<AbortController | null>(null);
    // Bumped whenever another conversation is shown, so a turn still finishing changes nothing
    const generation = useRef(0);
    // What was last seen of the conversation on the bridge (null: not read yet), the latest read
    // asked for, and whether this chat is the one ending a turn
    const seen = useRef<string | null>(initial ? null : turns_mark([]));
    const asked = useRef(0);
    const releasing = useRef(false);
    const list = useRef<HTMLOListElement | null>(null);
    const box = useRef<HTMLTextAreaElement | null>(null);
    const form = useRef<HTMLFormElement | null>(null);
    // Which earlier message ↑ / ↓ put in the box (-1: none)
    const recalled = useRef(-1);
    // The slash command highlighted in the menu, and a line from the last command (or an unknown one)
    const [pick, setPick] = useState(0);
    const [note, setNote] = useState('');

    useEffect(() => {
        const c = new AbortController();
        // A first Tailscale connection from another device can take a few seconds
        const timer = setTimeout(() => c.abort(), 8000);
        fetch(`${bridge}/health`, { signal: c.signal })
            .then(async r => {
                if (r.status === 403) {
                    const body = await r.json().catch(() => ({}));
                    setWhy(body.error || '');
                    return setStatus('refused');
                }
                const health = r.ok ? await r.json() : null;
                const repos = health_repos(health);
                takesFiles.current = health_takes_files(health);
                heldRef.current = repos ?? [];
                setHeld(heldRef.current);
                setStatus(repos ? 'online' : 'offline');
            })
            .catch(() => setStatus('offline'))
            .finally(() => clearTimeout(timer));
        return () => c.abort();
    }, [bridge, attempt]);

    // The panel's title bar and the Chat page's head show it
    useEffect(() => onStatus?.(status), [status, onStatus]);
    // And the projects ticked here, however they changed (the dropdown, a conversation's restored)
    useEffect(() => onTicked?.(ticked), [ticked, onTicked]);
    // The tabs follow it, and so the panel's "Open in Chat" link (#225)
    useEffect(() => onConversation?.(conversationId), [conversationId, onConversation]);

    // Keep the newest message in view as it streams
    useEffect(() => {
        const el = list.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [turns, queue]);

    // The message box grows with its text, from 2 lines to 10, then scrolls
    // The text size and width it was last fitted to
    const fitted = useRef({ font: '', width: 0 });
    const fit_box = useCallback(() => {
        const el = box.current;
        // A hidden box (another tab's) has no height to measure
        if (!el || !el.getClientRects().length) return;
        const css = getComputedStyle(el);
        const line = parseFloat(css.lineHeight) || 20;
        const padding = (parseFloat(css.paddingTop) || 0) + (parseFloat(css.paddingBottom) || 0);
        // A conversation at its newest message stays there as the box takes or gives up room
        // (moved between the panel and the Chat page, #401)
        const turns = list.current;
        const newest = !!turns && turns.scrollHeight - turns.scrollTop - turns.clientHeight < 2;
        el.style.height = 'auto';
        // Measured without a scrollbar, which would narrow the text
        el.style.overflowY = 'hidden';
        const { height, scroll } = composer_height(el.scrollHeight, line, padding);
        el.style.height = `${height}px`;
        el.style.overflowY = scroll ? 'auto' : 'hidden';
        if (turns && newest) turns.scrollTop = turns.scrollHeight;
        fitted.current = { font: css.fontSize, width: el.offsetWidth };
    }, []);
    // And again when it gets narrower or wider (the panel, the drawer, the window: #391) or the
    // size setting changes its text (#385), a box hidden then once it shows
    useEffect(() => {
        const el = box.current;
        if (!el) return;
        let frame = 0;
        const seen = new ResizeObserver(() => {
            cancelAnimationFrame(frame);
            // Outside the observer's own call, since fitting resizes the box
            frame = requestAnimationFrame(() => {
                // Not on a change of height alone, which fitting makes
                const { font, width } = fitted.current;
                if (el.offsetWidth !== width || getComputedStyle(el).fontSize !== font) fit_box();
            });
        });
        seen.observe(el);
        return () => {
            cancelAnimationFrame(frame);
            seen.disconnect();
        };
    }, [status, opening, fit_box]);
    useLayoutEffect(() => {
        const el = box.current;
        if (!el || !el.getClientRects().length) return;
        fit_box();
        // A picked ticket (or "Chat about this") leaves the caret after what it put in
        if (placeCaret.current !== null) {
            const at = Math.min(placeCaret.current, el.value.length);
            placeCaret.current = null;
            el.focus();
            el.setSelectionRange(at, at);
        }
    }, [prompt, status, opening, shown, fit_box]);

    // Shown again by "Chat about this" (#348): the box as it was left, caret and all
    useEffect(() => {
        if (focusAgain) box.current?.focus();
    }, [focusAgain]);

    // The queue and the open conversation are read when a turn ends, so they're kept in refs too
    const queued = useRef<Queued[]>([]);
    const setQueued = (next: Queued[]) => {
        queued.current = next;
        setQueue(next);
    };
    // The attached screenshots and files too, so two quick pastes count each other's
    const attachedRef = useRef<Image[]>([]);
    const filesRef = useRef<Attachment[]>(startFiles);
    const setAttached = useCallback((images: Image[], files: Attachment[]) => {
        attachedRef.current = images;
        setAttachedState(images);
        filesRef.current = files;
        setFilesState(files);
    }, []);

    /** Whether the bridge takes files, asked again if it didn't say so (it may have restarted). */
    async function bridge_takes_files() {
        if (!takesFiles.current) await read_health(new AbortController().signal);
        return takesFiles.current;
    }

    /** Attaches the images and files pasted, dropped or picked, saying why any were left out. */
    async function add_files(chosen: File[]) {
        const shots = check_images(
            attachedRef.current.length,
            chosen.filter(f => IMAGE_TYPES.includes(f.type))
        );
        const others = check_files(chosen.filter(f => !IMAGE_TYPES.includes(f.type)));
        const why: string[] = [...(shots.error ? [shots.error] : []), ...others.errors];
        setAttachError(why.join(' '));
        let take = others.take as File[];
        if (take.length && !(await bridge_takes_files())) {
            why.push('The bridge can’t take files yet: restart it.');
            take = [];
        }
        const [read, results] = await Promise.all([
            Promise.all(shots.take.map(read_image)),
            Promise.all(take.map(read_file))
        ]);
        const images = read.filter((x): x is Image => x !== null);
        if (images.length < read.length) why.push('A screenshot couldn’t be read.');
        const files: Attachment[] = [];
        for (const r of results) {
            if ('file' in r) files.push(r.file);
            else why.push(r.error);
        }
        const all = add_attachments({ images: attachedRef.current, files: filesRef.current }, { images, files });
        setAttached(all.images as Image[], all.files);
        setAttachError([...why, ...(all.error ? [all.error] : [])].join(' '));
    }
    const conversation = useRef<string | null>(initial);
    const setConversation = useCallback((id: string | null) => {
        conversation.current = id;
        setConversationId(id);
    }, []);

    // Takes what's queued out without sending it, back into the box with its screenshots and files
    const give_back = useCallback(() => {
        const waited = queued.current;
        if (!waited.length) return;
        queued.current = [];
        setQueue([]);
        setPrompt(p => returned_text(waited, p));
        const back = add_attachments(
            { images: [], files: [] },
            {
                images: [...waited.flatMap(q => q.images), ...attachedRef.current],
                files: [...waited.flatMap(q => q.files), ...filesRef.current]
            }
        );
        if (back.error) setAttachError(back.error);
        setAttached(back.images as Image[], back.files);
    }, [setAttached]);

    /** This chat's turn is over (nothing without one). */
    const let_go = useCallback(() => {
        releasing.current = true;
        turn.end();
        releasing.current = false;
    }, [turn]);

    // Shows a stored conversation (null: a new one), leaving whatever was showing: a turn still
    // running is stopped and the queue dropped
    const show = useCallback(
        (id: string | null, shown: Turn[]) => {
            generation.current++;
            asked.current++;
            seen.current = turns_mark(shown);
            abort.current?.abort();
            abort.current = null;
            let_go();
            turn.drop();
            setWaiting(null);
            setRunning(false);
            queued.current = [];
            setQueue([]);
            setTurns(shown);
            setNote('');
            setDismissed(null);
            setProjectsOpen(false);
            setConversation(id);
            // The conversation's chosen projects come back with it; a new one starts with none
            const saved = working_of(load_working(), id);
            tickedRef.current = saved;
            setTickedState(saved);
            // Tickets filed from it that the bridge may not know of (#317)
            if (id) link_remembered(bridge, id);
        },
        [bridge, setConversation, let_go, turn]
    );

    const fetch_conversation = useCallback(
        async (id: string): Promise<Turn[] | null> => {
            const r = await fetch(`${bridge}/conversations/${encodeURIComponent(id)}`);
            if (r.status === 404) return null;
            if (!r.ok) throw new Error(`the bridge answered ${r.status}`);
            return conversation_turns(await r.json()) as Turn[];
        },
        [bridge]
    );

    // What the tabs must not lose when a link or the history opens something else (#295)
    const carries = attached.length > 0 || attachedFiles.length > 0;
    const filled = !!prompt.trim() || carries || queue.length > 0 || turns.length > 0;
    useEffect(() => onFilled?.(filled), [filled, onFilled]);

    // The tab opens its conversation once the bridge answers; one the bridge doesn't
    // have leaves a new chat saying so. One that couldn't be read is tried again when its page
    // shows again: a ticket's chat has its effects run again, the panel's go by `visits` (#401).
    const opened = useRef(false);
    useEffect(() => {
        if (status !== 'online' || !initial || opened.current) return;
        opened.current = true;
        fetch_conversation(initial)
            .then(shown => {
                if (shown) {
                    show(initial, shown);
                } else {
                    show(null, []);
                    setNote('That conversation isn’t on the bridge (it may have been removed). This is a new chat.');
                }
                setOpening('done');
            })
            .catch(err => {
                opened.current = false;
                setOpening(err instanceof TypeError ? LOST : err instanceof Error ? err.message : String(err));
            });
    }, [status, initial, visits, fetch_conversation, show]);

    // The conversation may have gone on elsewhere (#295: the panel, another tab or device): read
    // again, and merged into the view if the bridge's has changed since this chat last saw it
    // (#302, merge_turns: what's on screen is never put back to the bridge's poorer copy)
    const read_again = useCallback(() => {
        const id = conversation.current;
        if (!id || seen.current === null) return;
        const mine = ++asked.current;
        fetch_conversation(id)
            .then(stored => {
                // Not over a turn running; nor a read overtaken by another, a turn sent or
                // another conversation shown
                if (!stored || asked.current !== mine || abort.current) return;
                const mark = turns_mark(stored);
                if (mark === seen.current) return;
                seen.current = mark;
                setTurns(all => merge_turns(all, stored) as Turn[]);
            })
            // What's here stays
            .catch(() => {});
    }, [fetch_conversation]);

    // Read again when shown after its page was left
    const left = useRef(false);
    useEffect(() => {
        if (left.current) read_again();
        return () => {
            left.current = true;
        };
    }, [read_again]);

    // And each time the Chat page shows the panel's chats (#401), which are never hidden with it
    useEffect(() => {
        if (visits) read_again();
    }, [visits, read_again]);

    // And when another chat's turn ends: it may have been in this conversation, and a read made
    // while it ran has only part of the reply. This chat's own turns are already here; `run` reads
    // again after the last of them
    useEffect(
        () =>
            turn.on_end(() => {
                if (!releasing.current) read_again();
            }),
        [turn, read_again]
    );

    // A chat that goes away (its tab closed, or its section or page left) stops its turn and
    // sends nothing more (#293): the queue is emptied here, before the stopped turn ends and
    // would send it. It goes back in the box, for a page only hidden (Next keeps it) that shows
    // again with this chat.
    useEffect(() => {
        const mine = abort;
        return () => {
            mine.current?.abort();
            let_go();
            turn.drop();
            give_back();
            setWaiting(null);
        };
    }, [let_go, turn, give_back]);

    // Changes the last turn, Claude's reply, unless another conversation is showing by now
    const update = (mine: number, fn: (t: Turn) => Turn) => {
        if (generation.current !== mine) return;
        setTurns(all => {
            const last = all[all.length - 1];
            return last?.role === 'claude' ? [...all.slice(0, -1), fn(last)] : all;
        });
    };

    /**
     * The bridge's health read again: its repos (#342), since its list changes, and whether it
     * takes files (#359). Null when they can't be read.
     */
    const read_health = useCallback(
        async (signal: AbortSignal): Promise<string[] | null> => {
            const c = new AbortController();
            const give_up = () => c.abort();
            signal.addEventListener('abort', give_up);
            const timer = setTimeout(give_up, 8000);
            try {
                const r = await fetch(`${bridge}/health`, { signal: c.signal });
                const health = r.ok ? await r.json() : null;
                const repos = health_repos(health);
                if (repos) {
                    takesFiles.current = health_takes_files(health);
                    heldRef.current = repos;
                    setHeld(repos);
                }
                return repos;
            } catch {
                return null;
            } finally {
                clearTimeout(timer);
                signal.removeEventListener('abort', give_up);
            }
        },
        [bridge]
    );

    /** POST /plan; a bridge still finishing a turn just stopped here refuses for a moment. */
    async function post_plan(
        { text, images, files }: Queued,
        repos: string[],
        signal: AbortSignal
    ): Promise<Response> {
        for (let tries = 0; ; tries++) {
            const res = await fetch(`${bridge}/plan`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    prompt: text,
                    ...(images.length ? { images } : {}),
                    ...(files.length ? { files } : {}),
                    ...(repos.length ? { repos } : {}),
                    conversation_id: conversation.current
                }),
                signal
            });
            const refused = res.status === 409 || res.status === 429;
            if (!refused || Date.now() - stopped.current > STOP_WAIT_MS || tries >= 7) return res;
            await new Promise(ok => setTimeout(ok, 1000));
            if (signal.aborted) return res;
        }
    }

    /** What waited as one turn, leaving a new conversation's first one room for its ticket (#297). */
    const next_queued = () =>
        take_queued(queued.current, MAX_PROMPT - (about && !conversation.current ? about.length + REF_JOIN : 0));

    async function run(typed: string, images: Image[], files: Attachment[]) {
        // A new conversation about a ticket (#297) starts by naming it
        const text = about && !conversation.current ? with_ticket_ref(typed, about) : typed;
        const mine = generation.current;
        asked.current++;
        setRunning(true);
        turn.start();
        let you: Turn = {
            role: 'you',
            text,
            tools: [],
            drafts: [],
            ...(images.length ? { images } : {}),
            ...(files.length ? { files } : {}),
            done: true
        };
        // The reply as it stands, and whether the bridge took the turn
        let reply: Turn = { role: 'claude', text: '', tools: [], drafts: [], done: false, here: true };
        let reached = false;
        let refused = false;
        setTurns(all => [...all, you, reply]);
        const change = (fn: (t: Turn) => Turn) => {
            reply = fn(reply);
            update(mine, fn);
        };
        const c = new AbortController();
        abort.current = c;
        let lost = false;
        // Why the bridge didn't take the message, when it's to be sent again
        let held: Wait | null = null;
        try {
            // The projects chosen as the message goes (#229), so a change counts from the next one
            const { res, left_out } = await send_with_projects({
                ticked: tickedRef.current,
                held: heldRef.current,
                read_held: () => read_health(c.signal),
                post: repos => post_plan({ text, images, files }, repos, c.signal)
            });
            if (left_out.length && generation.current === mine) {
                const sent = you;
                const named: Turn = { ...sent, left_out };
                you = named;
                setTurns(all => all.map(t => (t === sent ? named : t)));
            }
            if (!res.ok || !res.body) {
                const why = await res.json().catch(() => ({}));
                const wait = refusal_wait(res.status, why);
                if (wait && !c.signal.aborted && generation.current === mine) {
                    held = wait;
                    return;
                }
                // The bridge no longer has this conversation: the next message starts a new one
                if (res.status === 404 && generation.current === mine) {
                    setConversation(null);
                    seen.current = turns_mark([]);
                }
                // The bridge answers with an error before it keeps anything
                refused = !res.ok;
                throw new Error(why.error || `the bridge answered ${res.status}`);
            }
            reached = true;
            turn.drop();
            const parser = sse_parser();
            const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
            for (;;) {
                const { value, done } = await reader.read();
                if (done || c.signal.aborted) break;
                for (const e of parser.feed(value)) {
                    // Nothing from a turn that was stopped or left
                    if (c.signal.aborted || generation.current !== mine) break;
                    const named = title_event(e);
                    if (named) onTitle?.(named.id, named.title);
                    else if (e.type === 'conversation' && typeof e.id === 'string') {
                        // A new conversation keeps what was ticked before its first message
                        if (e.id !== conversation.current) save_working(e.id, tickedRef.current);
                        setConversation(e.id);
                    }
                    else change(t => apply_event(t, e) as Turn);
                }
            }
        } catch (err) {
            // fetch and stream reads reject with a TypeError when the network drops
            lost = !c.signal.aborted && err instanceof TypeError;
            const message = c.signal.aborted
                ? STOPPED
                : lost
                  ? LOST
                  : err instanceof Error
                    ? err.message
                    : String(err);
            change(t => ({ ...t, error: message, ...(refused ? { refused } : {}) }));
        } finally {
            if (held) {
                // It leaves the conversation and waits at the head of the queue (#400)
                abort.current = null;
                setRunning(false);
                turn.refused();
                setTurns(all => all.filter(t => t !== you && t !== reply));
                setQueued([{ text: typed, images, files }, ...queued.current]);
                setWaiting(held);
                turn.wait(bridge_free, resume);
            } else {
                change(t => ({ ...t, done: true }));
                if (generation.current === mine) {
                    // The bridge has these two now; if it says otherwise, a read shows its version
                    if (reached && seen.current !== null) seen.current += turns_mark([you, reply]);
                    abort.current = null;
                    setRunning(false);
                    turn.drop();
                    let_go();
                    if (lost) {
                        // The bridge is out of reach: what was queued goes back in the box, not lost
                        give_back();
                    } else if (queued.current.length) {
                        // What was sent meanwhile goes as the next turn, screenshots and files together
                        const next = next_queued();
                        setQueued(next.rest);
                        void run(next.prompt, next.images as Image[], next.files);
                    } else if (reached) {
                        // A turn ahead may have been read half written, and the read made as it
                        // ended dropped for this one (#295)
                        read_again();
                    }
                }
            }
        }
    }

    /** Whether the bridge has a place for what waits here. */
    async function bridge_free(): Promise<boolean> {
        const c = new AbortController();
        const timer = setTimeout(() => c.abort(), 8000);
        try {
            const r = await fetch(`${bridge}/health`, { signal: c.signal });
            return r.ok && place_free(await r.json(), conversation.current);
        } finally {
            clearTimeout(timer);
        }
    }

    /** There's a place: what waited goes now, as one turn. */
    function resume() {
        setWaiting(null);
        if (!queued.current.length) return turn.drop();
        const next = next_queued();
        setQueued(next.rest);
        void run(next.prompt, next.images as Image[], next.files);
    }

    function remove_queued(i: number) {
        const rest = unqueue(queued.current, i);
        setQueued(rest);
        if (waiting && !rest.length) {
            turn.drop();
            setWaiting(null);
        }
    }

    function stop() {
        stopped.current = Date.now();
        abort.current?.abort();
    }

    function command(name: string) {
        setPrompt('');
        setDismissed(null);
        setPick(0);
        recalled.current = -1;
        if (name === 'new') {
            onNew();
        } else if (name === 'resume') {
            const answer = onResume();
            if (answer) setNote(answer);
        } else if (name === 'clear') {
            const repos = tickedRef.current;
            // Never over a reply or a waiting message, as with a conversation picked from the menu
            if (running || waiting) return onClearBusy(repos);
            // No conversation until the next message; the old one stays on the bridge
            show(null, []);
            setTicked(repos);
        }
    }

    function send() {
        const text = prompt.trim();
        const images = attachedRef.current;
        const files = filesRef.current;
        // A message may be screenshots (#99) or files (#359) alone
        const attachments = images.length + files.length;
        if (!text && !attachments) return;
        // With anything attached it's a message, never a command
        const slash = attachments ? null : parse_slash(text);
        if (slash && 'command' in slash) return command(slash.command);
        if (slash) {
            const known = SLASH_COMMANDS.map(c => `/${c.name}`).join(', ');
            setNote(`There’s no /${slash.unknown}. The commands are ${known}.`);
            return;
        }
        setPrompt('');
        setDismissed(null);
        setNote('');
        setAttached([], []);
        setAttachError('');
        recalled.current = -1;
        save_history(remember(load_history(), text));
        if (running || waiting) setQueued([...queued.current, { text, images, files }]);
        else void run(text, images, files);
    }

    function pasted_or_dropped(files: FileList | null | undefined): File[] {
        return files ? Array.from(files) : [];
    }

    // Tickets the conversation mentions link to their pages (#226)
    const links = { pages, newTab: ticketsInNewTab };
    const menu = slash_menu(prompt);
    // The `#` menu (#226): a `#` starting the word at the caret, unless Esc closed it
    const hash = menu.length ? null : hash_query(prompt, caret);
    const hashOpen = hash !== null && `#${hash.start}` !== dismissed;
    const found = hashOpen
        ? ticket_menu({ tickets, error: ticketsError, query: hash.query, ticked, repos, repos_error: reposError })
        : null;
    const matches = (found?.tickets ?? []) as ChatTicket[];
    // The `@` menu (#229), the same way: the bridge is asked for what's typed
    const at = menu.length || hash ? null : at_query(prompt, caret);
    const atOpen = at !== null && `@${at.start}` !== dismissed;
    const fileRepos = held_by_bridge(ticked, held) as string[];
    const fileQuery = atOpen ? at.query : '';
    const fileUrl = atOpen ? files_url(bridge, fileQuery, fileRepos) : null;
    const fileMenu = atOpen
        ? file_menu({
              files: fileResult?.files ?? null,
              loading: fileResult?.url !== fileUrl,
              error: fileResult?.error,
              query: at.query,
              ticked,
              repos: fileRepos,
              choices: repos
          })
        : null;
    const files = (fileMenu?.files ?? []) as ChatFile[];
    // "Pick a project first" (#243) is a line to take, as a ticket is; so is the line after the
    // files that leads to the projects (#229)
    const count =
        menu.length || (fileMenu ? files.length + (fileMenu.pick ? 1 : 0) : found?.pick ? 1 : matches.length);
    const picked = Math.min(pick, Math.max(count - 1, 0));

    useEffect(() => {
        if (!fileUrl) return;
        const c = new AbortController();
        const timer = setTimeout(() => {
            // A refused project has the list read again, and the new address asked (#362)
            ask_files({
                url: fileUrl,
                url_for: held => files_url(bridge, fileQuery, held_by_bridge(tickedRef.current, held)),
                read_held: () => read_health(c.signal),
                get: url => fetch(url, { signal: c.signal })
            })
                .then(async r => {
                    if (!r) return;
                    if (r.status === 404) throw new Error('The bridge can’t list files yet: restart it.');
                    if (!r.ok) throw new Error(`the bridge answered ${r.status}`);
                    setFileResult({ url: fileUrl, files: parse_files(await r.json()), error: '' });
                })
                .catch(err => {
                    if (c.signal.aborted) return;
                    const error = err instanceof TypeError ? LOST : err instanceof Error ? err.message : String(err);
                    setFileResult({ url: fileUrl, files: [], error });
                });
        }, FILES_WAIT_MS);
        return () => {
            clearTimeout(timer);
            c.abort();
        };
    }, [fileUrl, fileQuery, bridge, read_health]);

    // The repos on Work (#226), the dropdown's choices, and which references have a ticket page;
    // read again when a `#` or `@` menu opens and they couldn't be read
    const needRepos = (hashOpen || atOpen) && repos === null;
    useEffect(() => {
        let live = true;
        void load_repos().then(r => {
            if (!live) return;
            if (!r.ok) return setReposError(r.error);
            setReposError('');
            setRepos(r.repos);
            setPages(r.pages);
            setQueues(r.queues && new Set(r.queues));
        });
        return () => {
            live = false;
        };
    }, [needRepos]);

    // The tickets are read when the menu first opens with a project chosen (and again once
    // they're a few minutes old)
    const needTickets = hashOpen && ticked.length > 0;
    useEffect(() => {
        if (!needTickets) return;
        let live = true;
        void load_tickets().then(r => {
            if (!live) return;
            if (r.ok) {
                setTickets(r.tickets);
                setTicketsError('');
            } else setTicketsError(r.error);
        });
        return () => {
            live = false;
        };
    }, [needTickets]);

    // On a short panel a menu scrolls (#226): keep the picked row in sight, scrolling only the menu
    useLayoutEffect(() => {
        const row = form.current?.querySelector<HTMLElement>('.agent-slash [aria-selected="true"]');
        const menuBox = row?.closest<HTMLElement>('.agent-slash');
        if (!row || !menuBox) return;
        menuBox.scrollTop = menu_scroll(menuBox.scrollTop, menuBox.clientHeight, row.offsetTop, row.offsetHeight);
    }, [picked, count, hash?.query, at?.query]);

    /** Puts a picked ticket or file in place of the `#` or `@` word. */
    function put_in(where: { start: number; end: number } | null, ref: string) {
        if (!where) return;
        const next = insert_ticket(prompt, where, ref);
        placeCaret.current = next.caret;
        setPrompt(next.text);
        setCaret(next.caret);
        setPick(0);
        recalled.current = -1;
    }
    const pick_ticket = (t: ChatTicket) => put_in(hash, ticket_ref(t));
    const pick_file = (f: ChatFile) => put_in(at, file_ref(f));

    function choose(next: string[]) {
        setTicked(next);
        setPick(0);
        if (conversation.current) save_working(conversation.current, next);
    }

    function show_projects(open: boolean, byMenu = false) {
        fromMenu.current = byMenu;
        setProjectsOpen(open);
    }

    function escape_projects() {
        setProjectsOpen(false);
        if (fromMenu.current) box.current?.focus();
        else projectsButton.current?.focus();
    }

    function on_key(e: KeyboardEvent<HTMLTextAreaElement>) {
        if (e.nativeEvent.isComposing) return;
        if (menu.length || hashOpen || atOpen) {
            // Every menu: ↑ / ↓ pick, Enter or Tab takes it, Esc closes the menu (never the turn)
            const k = menu_key(e.key, e.shiftKey, picked, count);
            if (k && 'move' in k) {
                e.preventDefault();
                return setPick(k.move);
            }
            if (k && 'pick' in k) {
                e.preventDefault();
                if (menu.length) return command(menu[picked].name);
                if (atOpen) return picked < files.length ? pick_file(files[picked]) : show_projects(true, true);
                return found?.pick ? show_projects(true, true) : pick_ticket(matches[picked]);
            }
            if (k && 'close' in k) {
                e.preventDefault();
                e.stopPropagation();
                if (menu.length) setPrompt('');
                else if (hash) setDismissed(`#${hash.start}`);
                else if (at) setDismissed(`@${at.start}`);
                return;
            }
        }
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            const step = history_step(history_entries(turns, load_history()), recalled.current, e.key, prompt);
            if (step) {
                e.preventDefault();
                recalled.current = step.index;
                setPrompt(step.text);
                setCaret(step.text.length);
                // A recalled message ending in a `#` or `@` word opens no menu, so ↑ / ↓ go on
                const tail = hash_query(step.text, step.text.length);
                const file = at_query(step.text, step.text.length);
                setDismissed(tail ? `#${tail.start}` : file ? `@${file.start}` : null);
            }
            return;
        }
        // Enter sends; Shift+Enter is a new line
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            send();
        }
    }

    if (status === 'checking') return <p className="empty agent-note">Looking for the bridge…</p>;
    if (status === 'offline' || status === 'refused') {
        return (
            <div className="agent-note">
                {status === 'offline' ? (
                    <p>
                        <strong>Can’t reach the bridge from this device.</strong> The agent runs on the
                        Mac mini, so connect this device to Tailscale. If it already is, the Mac mini
                        may be asleep or the bridge stopped (<code>pm2 status console-bridge</code>).
                    </p>
                ) : (
                    <p>
                        <strong>The bridge turned this device away</strong>
                        {why ? ` (${why})` : ''}. Only the owner’s Tailscale account can use it.
                    </p>
                )}
                <p>
                    <button
                        type="button"
                        onClick={() => {
                            setStatus('checking');
                            setAttempt(a => a + 1);
                        }}
                    >
                        Try again
                    </button>
                </p>
                <p className="muted">Looking at {bridge}</p>
            </div>
        );
    }

    if (opening === 'pending') return <p className="empty agent-note">Opening the conversation…</p>;
    if (opening !== 'done') {
        return (
            <div className="agent-note">
                <p className="plan-error">Couldn’t open the conversation: {opening}</p>
            </div>
        );
    }

    return (
        <div
            className="agent-chat"
            onKeyDown={e => {
                // Esc closes a screenshot open full size, else stops the turn, as Stop does
                if (e.key === 'Escape' && viewing) {
                    e.preventDefault();
                    e.stopPropagation();
                    setViewing(null);
                } else if (e.key === 'Escape' && running) {
                    e.preventDefault();
                    stop();
                }
            }}
        >
            {((repos?.length ?? 0) > 0 || ticked.length > 0) && (
                // Which projects' tickets `#` offers (#226, #243) and files `@` does (#229)
                <ChatProjects
                    repos={repos ?? []}
                    ticked={ticked}
                    open={projectsOpen}
                    buttonRef={projectsButton}
                    onOpen={open => show_projects(open)}
                    onEscape={escape_projects}
                    onToggle={repo => choose(toggle_working(tickedRef.current, repo, repos ?? []))}
                    onAll={() => choose(toggle_all(tickedRef.current, repos ?? []))}
                />
            )}
            <ol className="plan-turns" ref={list}>
                {turns.length === 0 && note && <li className="agent-note-line">{note}</li>}
                {turns.length === 0 && queue.length === 0 && !note && (
                    <li className="agent-welcome">
                        <p className="agent-welcome-title">What should get done?</p>
                        <p className="agent-welcome-text">Describe a change. Claude drafts the issues.</p>
                    </li>
                )}
                {turns.map((t, i) => {
                    if (t.role === 'you') {
                        return (
                            <li key={i} className="plan-turn you">
                                {t.images?.length ? (
                                    <Thumbs images={t.images} onOpen={setViewing} />
                                ) : t.image_count ? (
                                    <div className="plan-shots">{screenshots(t.image_count)}</div>
                                ) : null}
                                {t.files?.length ? (
                                    <Chips files={chips_of(t.files)} />
                                ) : t.file_names?.length ? (
                                    <Chips files={t.file_names.map(name => ({ name }))} />
                                ) : null}
                                {t.text && <Markdown text={t.text} tickets={links} />}
                                {t.left_out?.length ? (
                                    <p className="plan-left-out" role="status">
                                        Sent without {t.left_out.map(short_repo).join(', ')}: the bridge doesn’t
                                        hold {t.left_out.length === 1 ? 'it' : 'them'}.
                                    </p>
                                ) : null}
                            </li>
                        );
                    }
                    // Claude's text and steps in the order they ran (#84)
                    const parts = turn_parts(t, visible_text) as Part[];
                    return (
                        <li key={i} className="plan-turn claude">
                            <div className="plan-who">Claude</div>
                            {parts.map((p, j) =>
                                p.kind === 'step' ? (
                                    <Step key={j} text={p.text} />
                                ) : (
                                    <Markdown key={j} text={p.text} tickets={links} />
                                )
                            )}
                            {!t.done && parts[parts.length - 1]?.kind !== 'text' && (
                                <div className="plan-thinking" role="status" aria-label="Thinking">
                                    <span />
                                    <span />
                                    <span />
                                </div>
                            )}
                            {t.error && <p className="plan-error">{t.error}</p>}
                            {drafts_unread(t) && (
                                <p className="plan-error" role="status">
                                    The draft issues in this reply couldn’t be read. Ask Claude to send them again.
                                </p>
                            )}
                            {t.drafts.length > 0 && (
                                // Keyed by the conversation, so another one's drafts start afresh
                                <DraftBatch
                                    key={conversationId ?? ''}
                                    bridge={bridge}
                                    drafts={t.drafts}
                                    queues={queues}
                                    conversationId={conversationId}
                                />
                            )}
                        </li>
                    );
                })}
                {turns.length > 0 && note && <li className="agent-note-line">{note}</li>}
                {queue.map((q, i) => (
                    <li key={`q${i}`} className="plan-turn you pending">
                        {q.images.length > 0 && <Thumbs images={q.images} onOpen={setViewing} />}
                        {q.files.length > 0 && <Chips files={chips_of(q.files)} />}
                        {q.text && <div className="plan-text">{q.text}</div>}
                        <div className="plan-pending" role={waiting && i === 0 ? 'status' : undefined}>
                            {waiting ? waiting_note(waiting) : 'Sends when Claude finishes'} ·{' '}
                            <button type="button" className="link-button" onClick={() => remove_queued(i)}>
                                Remove
                            </button>
                        </div>
                    </li>
                ))}
            </ol>

            {viewing && (
                <div
                    className="agent-viewer"
                    role="dialog"
                    aria-label="Screenshot"
                    onClick={() => setViewing(null)}
                >
                    <div className="agent-viewer-image" style={{ backgroundImage: `url("${viewing}")` }} />
                    <button type="button" className="agent-viewer-close" aria-label="Close" autoFocus>
                        ×
                    </button>
                </div>
            )}

            <form
                ref={form}
                className="agent-input"
                onSubmit={e => {
                    e.preventDefault();
                    send();
                }}
                onDragOver={e => {
                    // Files can be dropped on the box (#99)
                    if (e.dataTransfer.types.includes('Files')) e.preventDefault();
                }}
                onDrop={e => {
                    const files = pasted_or_dropped(e.dataTransfer.files);
                    if (!files.length) return;
                    e.preventDefault();
                    void add_files(files);
                }}
            >
                {attached.length > 0 && (
                    <Thumbs
                        images={attached}
                        onOpen={setViewing}
                        onRemove={i => {
                            setAttached(
                                attachedRef.current.filter((_, j) => j !== i),
                                filesRef.current
                            );
                            setAttachError('');
                        }}
                    />
                )}
                {attachedFiles.length > 0 && (
                    <Chips
                        files={chips_of(attachedFiles)}
                        onRemove={i => {
                            setAttached(
                                attachedRef.current,
                                filesRef.current.filter((_, j) => j !== i)
                            );
                            setAttachError('');
                        }}
                    />
                )}
                {attachError && (
                    <p className="plan-error agent-attach-error" role="alert">
                        {attachError}
                    </p>
                )}
                {menu.length > 0 && (
                    <ul className="agent-slash" id="agent-slash-menu" role="listbox" aria-label="Commands">
                        {menu.map((c, j) => (
                            <li
                                key={c.name}
                                role="option"
                                aria-selected={j === picked}
                                className={j === picked ? 'current' : undefined}
                                onMouseDown={e => {
                                    // Keep the box focused
                                    e.preventDefault();
                                    command(c.name);
                                }}
                            >
                                <span className="agent-slash-name">/{c.name}</span>
                                <span className="agent-slash-about">{c.about}</span>
                            </li>
                        ))}
                    </ul>
                )}
                {found && (
                    <div className="agent-slash agent-tickets">
                        {matches.length > 0 && (
                            <ul id="agent-ticket-menu" role="listbox" aria-label="Tickets">
                                {matches.map((t, j) => (
                                    <li
                                        key={ticket_ref(t)}
                                        role="option"
                                        aria-selected={j === picked}
                                        className={j === picked ? 'current' : undefined}
                                        title={ticket_ref(t)}
                                        onMouseDown={e => {
                                            // Keep the box focused
                                            e.preventDefault();
                                            pick_ticket(t);
                                        }}
                                    >
                                        <span className="agent-slash-name">#{t.number}</span>
                                        <span className="agent-ticket-board">{t.board}</span>
                                        <span className="agent-slash-about">{t.title}</span>
                                        {!t.open && <span className="agent-ticket-done">done</span>}
                                    </li>
                                ))}
                            </ul>
                        )}
                        {found.pick && (
                            <ul id="agent-ticket-menu" role="listbox" aria-label="Tickets">
                                <li
                                    role="option"
                                    aria-selected
                                    className="current"
                                    onMouseDown={e => {
                                        e.preventDefault();
                                        show_projects(true, true);
                                    }}
                                >
                                    {found.note}
                                </li>
                            </ul>
                        )}
                        {!found.pick && !matches.length && (
                            <p className="agent-menu-note" role="status">
                                {found.note}
                            </p>
                        )}
                    </div>
                )}
                {fileMenu && (
                    <div className="agent-slash agent-tickets agent-files">
                        {fileMenu.note && (
                            <p className="agent-menu-note" role="status">
                                {fileMenu.note}
                            </p>
                        )}
                        {count > 0 && (
                            <ul id="agent-file-menu" role="listbox" aria-label="Files">
                                {files.map((f, j) => (
                                    <li
                                        key={`${f.repo}/${f.path}`}
                                        role="option"
                                        aria-selected={j === picked}
                                        className={j === picked ? 'current' : undefined}
                                        onMouseDown={e => {
                                            // Keep the box focused
                                            e.preventDefault();
                                            pick_file(f);
                                        }}
                                    >
                                        <span className="agent-file-path">{file_ref(f)}</span>
                                        {f.title && <span className="agent-file-title">{f.title}</span>}
                                    </li>
                                ))}
                                {fileMenu.pick && (
                                    <li
                                        role="option"
                                        aria-selected={picked === files.length}
                                        className={picked === files.length ? 'current' : undefined}
                                        onMouseDown={e => {
                                            e.preventDefault();
                                            show_projects(true, true);
                                        }}
                                    >
                                        {fileMenu.pick}
                                    </li>
                                )}
                            </ul>
                        )}
                    </div>
                )}
                <div className="agent-composer">
                    <span className="agent-prompt" aria-hidden="true">
                        ❯
                    </span>
                    <textarea
                        ref={box}
                        value={prompt}
                        onChange={e => {
                            const at = e.target.selectionStart ?? e.target.value.length;
                            setPrompt(e.target.value);
                            setCaret(at);
                            setPick(0);
                            // A `#` or `@` menu Esc closed opens again on the next one
                            if (!hash_query(e.target.value, at) && !at_query(e.target.value, at)) setDismissed(null);
                        }}
                        onSelect={e => setCaret(e.currentTarget.selectionStart ?? 0)}
                        onKeyDown={on_key}
                        onPaste={e => {
                            // A pasted screenshot or file is attached; pasted text goes in the box as before
                            const files = pasted_or_dropped(e.clipboardData.files);
                            if (!files.length) return;
                            e.preventDefault();
                            void add_files(files);
                        }}
                        aria-controls={
                            menu.length
                                ? 'agent-slash-menu'
                                : hashOpen
                                  ? 'agent-ticket-menu'
                                  : atOpen
                                    ? 'agent-file-menu'
                                    : undefined
                        }
                        placeholder={
                            running
                                ? 'Claude is working; what you send goes next'
                                : waiting
                                  ? 'Waiting to send; what you write goes with it'
                                : turns.length
                                  ? 'Answer, or ask for changes'
                                  : 'Describe what you want done… (paste or drop a file to attach)'
                        }
                        rows={2}
                        maxLength={about && !conversationId ? MAX_PROMPT - about.length - REF_JOIN : MAX_PROMPT}
                        aria-label="Message"
                    />
                    {/* Any file: what's taken is decided by its content (#359) */}
                    <input
                        ref={picker}
                        type="file"
                        multiple
                        hidden
                        onChange={e => {
                            const files = pasted_or_dropped(e.target.files);
                            // So the same file can be picked again
                            e.target.value = '';
                            if (files.length) void add_files(files);
                        }}
                    />
                    <button
                        type="button"
                        className="agent-attach"
                        aria-label="Attach files"
                        title="Attach images, PDFs or text files"
                        onClick={() => picker.current?.click()}
                    >
                        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
                            <path
                                d="M13 7.5 8 12.5a3.2 3.2 0 0 1-4.5-4.5l5.5-5.5a2.1 2.1 0 0 1 3 3L6.5 11a1 1 0 0 1-1.5-1.5l5-5"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.4"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                            />
                        </svg>
                    </button>
                    {running && (
                        <button
                            type="button"
                            className="agent-send"
                            aria-label="Stop"
                            title="Stop this turn (Esc)"
                            onClick={stop}
                        >
                            <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                                <rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor" />
                            </svg>
                        </button>
                    )}
                    {(!running || prompt.trim() || carries) && (
                        <button
                            type="submit"
                            className="agent-send"
                            aria-label={running ? 'Send next' : 'Send'}
                            disabled={!prompt.trim() && !carries}
                        >
                            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                                <path
                                    d="M8 13V3M3.5 7.5 8 3l4.5 4.5"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.8"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                />
                            </svg>
                        </button>
                    )}
                </div>
                <div className="agent-input-actions">
                    {/* One span a hint, so a line breaks only between them; narrow panels drop
                        them by width in globals.css (#113) */}
                    <span className={running ? 'agent-keys running' : 'agent-keys'}>
                        <span className="agent-key key-send">
                            <kbd>Enter</kbd> send
                        </span>
                        <span className="agent-key key-newline">
                            <kbd>Shift</kbd>+<kbd>Enter</kbd> new line
                        </span>
                        <span className="agent-key key-commands">
                            <kbd>/</kbd> commands
                        </span>
                        <span className="agent-key key-tickets">
                            <kbd>#</kbd> tickets
                        </span>
                        <span className="agent-key key-files">
                            <kbd>@</kbd> files
                        </span>
                        {running && (
                            <span className="agent-key key-stop">
                                <kbd>Esc</kbd> stop
                            </span>
                        )}
                    </span>
                </div>
            </form>
        </div>
    );
}
