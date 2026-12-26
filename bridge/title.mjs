// Runs the small `claude` that names a new conversation (#270). Its command, its input and what
// is kept of its answer are bridge/lib.mjs's (`title_args`, `title_stdin`, `title_result`).

import { spawn } from 'node:child_process';
import { title_args, title_result, title_stdin } from './lib.mjs';

/**
 * A title for a chat starting with this message, or null when the run fails, takes longer than
 * `s.title_timeout_ms` or answers with something that isn't a title. The log never holds the
 * message or the answer.
 * @returns {Promise<string | null>}
 */
export function write_title(claude, s, prompt) {
    return new Promise(resolve => {
        const child = spawn(claude, title_args(s), {
            cwd: s.workdir,
            stdio: ['pipe', 'pipe', 'ignore'],
            env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: 'bridge' }
        });
        let output = '';
        let done = false;
        const end = (title, why) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (why) console.error(`${new Date().toISOString()} title: ${why}`);
            resolve(title);
        };
        const timer = setTimeout(() => {
            child.kill('SIGKILL');
            end(null, `stopped after ${s.title_timeout_ms / 1000} s`);
        }, s.title_timeout_ms);
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', c => {
            if (output.length < 100_000) output += c;
        });
        child.on('error', e => end(null, `couldn't start claude: ${e.message}`));
        child.on('close', (code, signal) => {
            if (code !== 0) return end(null, `claude exited with ${code ?? signal}`);
            const title = title_result(output);
            end(title, title ? null : 'nothing usable came back');
        });
        child.stdin.on('error', () => {});
        child.stdin.end(title_stdin(prompt));
    });
}
