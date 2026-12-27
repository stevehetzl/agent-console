import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { summary_markdown } from '../lib/new-project.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const workflow = readFileSync(join(root, '.github/workflows/new-project.yml'), 'utf8');
const code = workflow.replace(/^\s*#.*$/gm, '');
const [before_create, create] = code.split(/^ {2}create:$/m);

/** Each `run:` script of the workflow, with the name of its step (or ''). */
function run_scripts(text) {
    const lines = text.split('\n');
    const out = [];
    let name = '';
    for (let i = 0; i < lines.length; i++) {
        const step = lines[i].match(/^\s*- (?:name: (.*))?/);
        if (step) name = step[1] || '';
        const run = lines[i].match(/^(\s*(?:- )?)run: (.*)$/);
        if (!run) continue;
        if (run[2] !== '|') {
            out.push({ name, script: run[2] });
            continue;
        }
        const block = [];
        while (i + 1 < lines.length && (!lines[i + 1].trim() || lines[i + 1].search(/\S/) > run[1].length)) {
            block.push(lines[++i].slice(run[1].length + 2));
        }
        out.push({ name, script: block.join('\n') });
    }
    return out;
}

const script_of = name => run_scripts(workflow).find(s => s.name === name).script;

/** Runs a step's script as Actions does, with only `env`. */
const bash = (script, env, path = process.env.PATH) =>
    spawnSync('bash', ['-e', '-c', script], { env: { PATH: path, ...env }, encoding: 'utf8' });

const SECRETS = {
    GITHUB_REF: 'refs/heads/main',
    VERCEL: 'true',
    FACTORY_GITHUB_TOKEN: 'a',
    FACTORY_VERCEL_TOKEN: 'b',
    CLAUDE_CODE_OAUTH_TOKEN: 'c',
    INVOKEDB_API_KEY: 'd',
    CLAUDE_INSTALLATION_ID: '1',
    VERCEL_INSTALLATION_ID: '2'
};

test('the workflow starts only by hand, reads only, one at a time', () => {
    assert.match(code, /^on:\n {2}workflow_dispatch:\n/m);
    assert.equal(code.match(/^ {2}(push|pull_request\w*|schedule|workflow_run|workflow_call):/m), null);
    assert.match(code, /^permissions:\n {2}contents: read\n\n/m);
    assert.equal(code.match(/permissions:/g).length, 1);
    assert.match(code, /^concurrency:\n {2}group: new-project\n {2}cancel-in-progress: false$/m);
    // Not an agent run: nothing for Runs or Evals to count
    assert.doesNotMatch(code, /claude-code-action/);
});

test('only the create job reads secrets and has an environment', () => {
    assert.doesNotMatch(before_create, /secrets\.|vars\.|environment:/);
    assert.match(create, /^ {4}environment: factory$/m);
});

test('no expression is put into a shell script', () => {
    const scripts = run_scripts(workflow);
    assert.ok(scripts.length >= 8);
    for (const { name, script } of scripts) assert.ok(!script.includes('${{'), name);
});

test('the name is checked before anything runs', () => {
    const script = script_of('Check the name');
    for (const name of ['a', 'my-app', '2048', 'a'.repeat(40)]) {
        assert.equal(bash(script, { NAME: name }).status, 0, name);
    }
    for (const name of ['', '-a', 'My-App', 'a b', 'a_b', 'a.b', 'a\nb', '$(id)', 'a'.repeat(41)]) {
        assert.equal(bash(script, { NAME: name }).status, 1, name);
    }
});

test('a missing secret stops the run, named', () => {
    const script = script_of('Check the branch and secrets');
    assert.equal(bash(script, SECRETS).status, 0);
    for (const key of Object.keys(SECRETS).filter(k => k !== 'GITHUB_REF' && k !== 'VERCEL')) {
        const r = bash(script, { ...SECRETS, [key]: '' });
        assert.equal(r.status, 1, key);
        assert.match(r.stdout, new RegExp(`Missing: ${key}\\.`));
    }
    // The Vercel token only with Vercel
    assert.equal(bash(script, { ...SECRETS, VERCEL: 'false', FACTORY_VERCEL_TOKEN: '' }).status, 0);
    assert.equal(bash(script, { ...SECRETS, GITHUB_REF: 'refs/heads/other' }).status, 1);
});

test('the bootstrap gets the inputs as arguments, and --dry-run and --vercel when chosen', () => {
    const dir = mkdtempSync(join(tmpdir(), 'new-project-test-'));
    try {
        // A `node` that prints its arguments instead of running the bootstrap
        writeFileSync(join(dir, 'node'), '#!/bin/sh\nfor a in "$@"; do printf \'%s\\n\' "$a"; done\n');
        chmodSync(join(dir, 'node'), 0o755);
        const args = env => {
            const r = bash(
                script_of('Run the bootstrap'),
                {
                    NAME: 'my-app',
                    DESCRIPTION: 'It\'s "$(id)"',
                    RUNNER_TEMP: '/tmp/r',
                    GITHUB_WORKSPACE: '/w',
                    CLAUDE_INSTALLATION_ID: '1',
                    VERCEL_INSTALLATION_ID: '2',
                    VERCEL: 'false',
                    DRY_RUN: 'false',
                    ...env
                },
                `${dir}${delimiter}${process.env.PATH}`
            );
            assert.equal(r.status, 0, r.stderr);
            return r.stdout.trim().split('\n');
        };
        const plain = args({});
        assert.deepEqual(plain.slice(0, 4), [
            'agent-pipeline/bin/new-project.mjs',
            'my-app',
            '--description',
            'It\'s "$(id)"'
        ]);
        assert.ok(plain.includes('claude=1') && plain.includes('vercel=2'));
        assert.ok(!plain.includes('--dry-run') && !plain.includes('--vercel'));
        assert.equal(args({ DRY_RUN: 'true' }).at(-1), '--dry-run');
        assert.deepEqual(args({ VERCEL: 'true' }).slice(-3), ['--vercel', '--vercel-team', 'steve-cfd0']);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

const REPORT = {
    ok: true,
    dry_run: false,
    repo: 'https://github.com/o/my-app',
    board: 'https://github.com/users/o/projects/3',
    first_issue: 'https://github.com/o/my-app/issues/1',
    production: 'https://my-app.vercel.app',
    manual_steps: ['Filter `is:issue <x>` at https://github.com/users/o/projects/<n>/workflows']
};

test('the summary lists what was made and the steps left', () => {
    const md = summary_markdown(REPORT, 'my-app');
    assert.match(md, /^## New project `my-app`\n\nThe bootstrap finished\./);
    for (const url of [REPORT.repo, REPORT.board, REPORT.first_issue, REPORT.production]) {
        assert.ok(md.includes(url), url);
    }
    // `<n>` shows as text; code spans stay as they are
    assert.match(md, /1\. Filter `is:issue <x>` at \S+\/projects\/&lt;n>\/workflows$/);
});

test('the summary says when the run failed part way, was dry or said nothing', () => {
    const failed = summary_markdown({ ...REPORT, ok: false, production: null }, 'my-app');
    assert.match(failed, /failed part way/);
    assert.match(failed, /- Live: –/);
    const dry = summary_markdown({ ok: true, dry_run: true, manual_steps: [] }, 'my-app');
    assert.match(dry, /Dry run: nothing was created/);
    assert.doesNotMatch(dry, /Steps only a person/);
    assert.match(summary_markdown(null, 'my-app'), /stopped without a report/);
});

test('the summary script reads the file, and copes without one', () => {
    const script = join(root, 'scripts/new-project-summary.mjs');
    const out = execFileSync(process.execPath, [script, '/nonexistent/report.json', 'my-app'], {
        encoding: 'utf8'
    });
    assert.match(out, /stopped without a report/);
});
