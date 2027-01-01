#!/usr/bin/env node
// Starts the runner (full/runner/runner.mjs) on its socket. Like the gate's, always starts when loaded (pm2).

import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSdkMcpServer, getSessionMessages, query, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { edit_store } from '../edits.mjs';
import { file_store } from '../files.mjs';
import { data_folder, usual_folder } from '../lib.mjs';
import * as edit from './edit.mjs';
import { finder } from './find.mjs';
import { project_folders } from './folders.mjs';
import { runner_server } from './http.mjs';
import { read_commands } from './commands.mjs';
import { asker, model_list } from './models.mjs';
import { old_chats } from './old.mjs';
import { create_runner } from './runner.mjs';
import { ABOUT, MAX_CAPTION, MAX_SHOWN, SERVER, SHOW, TOOL, show_images } from './show.mjs';
import { titler } from './title.mjs';
import { read_repos, tracked } from './tracked.mjs';

const env_file = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(env_file)) process.loadEnvFile(env_file);
const data = data_folder();
const cwd = usual_folder();
mkdirSync(data, { recursive: true, mode: 0o700 });
chmodSync(data, 0o700);

// Claude starts as it would in a new terminal: nothing from a session that started pm2, no API key, none of the gate's settings
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC|FULL_)/.test(k)));
const chats = path.join(data, 'chats.json');
const pick = path.join(data, 'model.json');
const places = path.join(data, 'places.json');
const files = file_store(data);
const edits = edit_store(data, { cwd });
const WORDS = { finished: 'Claude finished', asks: 'Claude needs an answer', failed: 'Claude stopped with an error' };
/** Never the words of the chat: they'd go through Telegram. */
function tell_owner(what, where) {
    const program = process.env.FULL_NOTIFY?.trim();
    if (program) execFile(program, [`Console: ${WORDS[what]} in ${where}.`], { timeout: 15_000 }, e => e && console.error(`notify: ${e.message}`));
}
const claude = {
    env,
    pathToClaudeCodeExecutable: process.env.FULL_CLAUDE || path.join(os.homedir(), '.local/bin/claude'),
    stderr: text => console.error(text.trimEnd())
};
/** Whole or not at all, and for the owner alone. */
const write = (file, value) => {
    writeFileSync(`${file}.new`, JSON.stringify(value, null, 4), { mode: 0o600 });
    renameSync(`${file}.new`, file);
};
const shown_images = z
    .array(z.object({ path: z.string().describe('The whole path of the file'), caption: z.string().max(MAX_CAPTION).describe('What it is, in a few words') }))
    .min(1)
    .max(MAX_SHOWN);
const asked_edit = {
    path: z.string().describe('The whole path of the file'),
    names: z.array(z.string()).max(edit.MAX_NAMES).optional().describe('Of a .env file: the names whose values they have to fill in'),
    line: z.number().int().min(1).optional().describe('Of another text file: the line to go to'),
    note: z.string().max(edit.MAX_NOTE).describe('What to put there and where they get it, in a sentence or two. Links work')
};
const say = (text, isError = false) => ({ content: [{ type: 'text', text }], isError });
/** Claude's ways to show the owner an image (show.mjs) and to have them edit a file (edit.mjs). */
const our_server = () =>
    createSdkMcpServer({
        name: SERVER,
        alwaysLoad: true,
        tools: [
            tool(TOOL, ABOUT, { images: shown_images }, async ({ images }) => {
                try {
                    return say(show_images(images, files.save));
                } catch (e) {
                    return say(`Nothing was shown: ${e.message}`, true);
                }
            }),
            tool(edit.TOOL, edit.ABOUT, asked_edit, async asked => {
                try {
                    return say(await edit.ask_for_edit(asked, edits));
                } catch (e) {
                    return say(`No card was made: ${e.message}`, true);
                }
            })
        ]
    });
const settingSources = ['user', 'project', 'local'];
const quiet = { query, options: { ...claude, cwd, settingSources } };
const model_lists = model_list(quiet);
const ask = asker(quiet);
const commands = where => ask(async session => read_commands(await session.supportedCommands()), { cwd: where });
const folders = () => project_folders(cwd);
const runner = create_runner({
    query,
    // Looked for in every folder's sessions
    history: id => getSessionMessages(id),
    load: () => (existsSync(chats) ? JSON.parse(readFileSync(chats, 'utf8')) : []),
    save: list => write(chats, list),
    models: model_lists.list,
    effort_of: model_lists.effort_of,
    ...(existsSync(pick) ? { pick: JSON.parse(readFileSync(pick, 'utf8')) } : {}),
    save_pick: value => write(pick, value),
    ...(existsSync(places) ? { places: JSON.parse(readFileSync(places, 'utf8')) } : {}),
    save_places: value => write(places, value),
    find_file: files.find,
    folders,
    tell_owner,
    name_chat: titler({ query, options: claude }),
    servers: () => ({ [SERVER]: our_server() }),
    options: {
        ...claude,
        // One only copies an image into the chat's own files, the other only makes a card: the owner opens and saves
        allowedTools: [SHOW, edit.EDIT],
        additionalDirectories: [files.root],
        permissionMode: 'auto',
        settingSources,
        systemPrompt: { type: 'preset', preset: 'claude_code' },
        extraArgs: { chrome: null }
    }
});
const socket = path.join(data, 'runner.sock');
rmSync(socket, { force: true });
const old = old_chats(process.env.FULL_OLD_CHATS || path.join(os.homedir(), '.console-bridge/conversations'));
const listed = tracked({ read: read_repos(process.env.FULL_PROJECTS || fileURLToPath(new URL('../../.env.local', import.meta.url))) });
runner_server(runner, finder({ folders, commands }), old, listed).listen(socket, () => {
    chmodSync(socket, 0o600);
    console.log(`runner on ${socket}, in ${cwd} and the repos next to it`);
});
for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
        runner.stop_all('Claude’s runner restarted.');
        setTimeout(() => process.exit(0), 500);
    });
}
