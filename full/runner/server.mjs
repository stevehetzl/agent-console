#!/usr/bin/env node
// Starts the runner (full/runner/runner.mjs) on its socket. Like the gate's, always starts when loaded (pm2).

import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getSessionMessages, query } from '@anthropic-ai/claude-agent-sdk';
import { file_store } from '../files.mjs';
import { data_folder } from '../lib.mjs';
import { runner_server } from './http.mjs';
import { create_runner } from './runner.mjs';

const env_file = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(env_file)) process.loadEnvFile(env_file);
const data = data_folder();
const cwd = process.env.FULL_CWD || path.join(os.homedir(), 'dev/workspace');
/** The usual folder first, then every repo next to it. A worktree's `.git` is a file: not a project of its own. */
function folders() {
    const beside = path.dirname(cwd);
    const repos = readdirSync(beside).filter(name => statSync(path.join(beside, name, '.git'), { throwIfNoEntry: false })?.isDirectory());
    return Object.fromEntries([path.basename(cwd), ...repos.sort()].map(name => [name, path.join(beside, name)]));
}
mkdirSync(data, { recursive: true, mode: 0o700 });
chmodSync(data, 0o700);

// Claude starts as it would in a new terminal: nothing from a session that started pm2, no API key, none of the gate's settings
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC|FULL_)/.test(k)));
const chats = path.join(data, 'chats.json');
const files = file_store(data);
const runner = create_runner({
    query,
    // Looked for in every folder's sessions
    history: id => getSessionMessages(id),
    load: () => (existsSync(chats) ? JSON.parse(readFileSync(chats, 'utf8')) : []),
    save: list => {
        writeFileSync(`${chats}.new`, JSON.stringify(list, null, 4), { mode: 0o600 });
        renameSync(`${chats}.new`, chats);
    },
    find_file: files.find,
    folders,
    options: {
        additionalDirectories: [files.root],
        env,
        permissionMode: 'auto',
        settingSources: ['user', 'project', 'local'],
        systemPrompt: { type: 'preset', preset: 'claude_code' },
        pathToClaudeCodeExecutable: process.env.FULL_CLAUDE || path.join(os.homedir(), '.local/bin/claude'),
        extraArgs: { chrome: null },
        stderr: text => console.error(text.trimEnd())
    }
});
const socket = path.join(data, 'runner.sock');
rmSync(socket, { force: true });
runner_server(runner).listen(socket, () => {
    chmodSync(socket, 0o600);
    console.log(`runner on ${socket}, in ${cwd} and the repos next to it`);
});
for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
        runner.stop_all('Claude’s runner restarted.');
        setTimeout(() => process.exit(0), 500);
    });
}
