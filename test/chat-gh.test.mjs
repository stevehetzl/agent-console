// Chat's only shell commands (#347): the rule for a `gh issue list` or `gh issue view`
// (bridge/lib.mjs) and the hook that checks each Bash call (bridge/bash-guard.mjs).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { bash_refusal, claude_args, gh_allowed, hook_settings, settings, shell_words } from '../bridge/lib.mjs';

const ALLOWED = [
    'gh issue list --repo stevehetzl/invoke-db',
    'gh issue list --repo stevehetzl/invoke-db --state open --limit 100',
    'gh issue list -R stevehetzl/invoke-db -s all -L 20',
    'gh issue list --repo=stevehetzl/invoke-db --search "is:open label:bug sign in"',
    "gh issue list --repo stevehetzl/invoke-db --search='cost $5 (a|b); `x`'",
    'gh issue list --repo stevehetzl/invoke-db -S sign-in -l "good first issue" -A someone -a @me',
    'gh issue list --repo stevehetzl/invoke-db --milestone v1 --mention someone --json number,title,labels',
    'gh issue view 347 --repo stevehetzl/agent-console',
    'gh issue view --repo stevehetzl/agent-console 347 --comments',
    'gh issue view 347 -R stevehetzl/agent-console -c --json title,body',
    "  gh  issue view 347 --repo 'stevehetzl/agent-console'  "
];

const REFUSED = [
    // Another host, by --repo, -R or an address
    'gh issue list --repo nohost.invalid/o/r',
    'gh issue list --repo=nohost.invalid/o/r --search secret',
    'gh issue list -R nohost.invalid/o/r',
    'gh issue list -Rnohost.invalid/o/r',
    'gh issue list -R=nohost.invalid/o/r',
    'gh issue list --repo https://nohost.invalid/o/r',
    'gh issue list --repo git@nohost.invalid:o/r',
    'gh issue list --repo o/r --repo nohost.invalid/o/r',
    'gh issue list --repo nohost.invalid/o/r --repo o/r',
    'gh issue list --repo o/r -R nohost.invalid/o/r',
    'gh issue view https://nohost.invalid/o/r/issues/1',
    'gh issue view https://nohost.invalid/o/r/issues/1 --repo o/r',
    'gh issue view --repo o/r https://github.com/o/r/issues/1',
    // Hidden by quoting, escapes or expansion
    "gh issue list --repo 'nohost.invalid/o/r'",
    'gh issue list --repo nohost".invalid"/o/r',
    'gh issue list "--repo=nohost.invalid/o/r"',
    'gh issue list --re\\po nohost.invalid/o/r',
    'gh issue list --repo o/r --search "$HOME"',
    'gh issue list --repo o/r --search $HOME',
    'gh issue list --repo o/r --search "`env`"',
    'gh issue list --repo o/r --search "$(env)"',
    "gh issue list --repo o/r $'-Rnohost.invalid/o/r'",
    'gh issue list --repo o/r {-R,nohost.invalid/o/r}',
    'gh issue list --repo o/r --search *',
    'gh issue list --repo o/r --search ~',
    'gh issue list --repo o/r --search =ls',
    'gh issue list --repo o/r --search "a\\"b"',
    'gh issue list --repo o/r --search "open',
    // A no-break space doesn't split words in a shell
    `gh issue list --repo o/r${String.fromCharCode(160)}--web`,
    // More than one command, or a redirect
    'gh issue list --repo o/r; curl nohost.invalid',
    'gh issue list --repo o/r && env',
    'gh issue list --repo o/r | cat',
    'gh issue list --repo o/r & env',
    'gh issue list --repo o/r > out',
    'gh issue list --repo o/r < in',
    'gh issue list --repo o/r\nenv',
    'gh issue list --repo o/r # note',
    'cd /tmp && gh issue list --repo o/r',
    'GH_HOST=nohost.invalid gh issue list --repo o/r',
    'env gh issue list --repo o/r',
    // Flags that read the environment or open things, and unknown ones
    'gh issue list --repo o/r --json title --jq env',
    "gh issue list --repo o/r --json title -q '$ENV'",
    'gh issue list --repo o/r --jq=env',
    'gh issue list --repo o/r --template x',
    'gh issue list --repo o/r --web',
    'gh issue view 1 --repo o/r -w',
    'gh issue view 1 --repo o/r --comments=true',
    'gh issue view 1 --repo o/r --search x',
    'gh issue list --repo o/r --comments',
    'gh issue list --repo o/r --hostname nohost.invalid',
    'gh issue list --repo o/r -- -R',
    'gh issue list --repo o/r --search -R nohost.invalid/o/r',
    // No repo, no value, the wrong words
    'gh issue list',
    'gh issue view 1',
    'gh issue list --repo',
    'gh issue list --repo o/r --search',
    'gh issue list --repo o',
    'gh issue list --repo o/r extra',
    'gh issue list 1 --repo o/r',
    'gh issue view --repo o/r',
    'gh issue view 1 2 --repo o/r',
    'gh issue view #1 --repo o/r',
    'gh issue create --repo o/r',
    'gh issue constructor --repo o/r',
    'gh api repos/o/r',
    'gh pr list --repo o/r',
    'cat /etc/hosts',
    'ls',
    '',
    '   '
];

test('gh_allowed: a plain gh issue list or view of an owner/name repo', () => {
    for (const command of ALLOWED) assert.equal(gh_allowed(command), true, command);
});

test('gh_allowed refuses another host, and anything it doesn’t understand', () => {
    for (const command of REFUSED) assert.equal(gh_allowed(command), false, JSON.stringify(command));
    for (const command of [undefined, null, 7, ['gh']]) assert.equal(gh_allowed(command), false);
});

test('shell_words: the words the shell would pass on', () => {
    assert.deepEqual(shell_words(`a\t 'b c' "d 'e'" f="g h"i ''`), ['a', 'b c', "d 'e'", 'f=g hi', '']);
    assert.equal(shell_words('a;b'), null);
});

/** Runs the hook's command as Claude Code does, in a shell with the call on stdin. */
const [{ matcher, hooks }] = hook_settings().hooks.PreToolUse;
const run_hook = (input, command = hooks[0].command) => spawnSync('sh', ['-c', command], { input, encoding: 'utf8' });
const call = command => JSON.stringify({ tool_name: 'Bash', tool_input: { command } });

test('the hook leaves an allowed call to the permission rules and refuses the rest', () => {
    assert.equal(matcher, 'Bash');
    const done = run_hook(call('gh issue view 1 --repo o/r'));
    assert.equal(done.status, 0, done.stderr);
    assert.equal(done.stdout, '');
    const refused = run_hook(call('gh issue list --repo nohost.invalid/o/r'));
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, /--repo owner\/name/);
    for (const input of ['', 'not json', '{}', JSON.stringify({ tool_input: { command: 7 } })]) {
        assert.ok(bash_refusal(input), input);
        assert.equal(run_hook(input).status, 2, input);
    }
});

test('the hook refuses when its script can’t run', () => {
    const broken = hooks[0].command.replace('bash-guard.mjs', 'no-such-guard.mjs');
    assert.equal(run_hook(call('gh issue view 1 --repo o/r'), broken).status, 2);
});

test('claude_args: every planning turn has the Bash hook, linked sites or not', () => {
    const s = settings({ BRIDGE_OWNER: 'owner@example.com', BRIDGE_REPOS: 'me/app=/tmp/app' });
    for (const hosts of [[], ['example.com']]) {
        const args = claude_args({ session_id: null, hosts }, s, 'P');
        const passed = JSON.parse(args[args.indexOf('--settings') + 1]);
        assert.deepEqual(passed, hook_settings(hosts));
        assert.equal(passed.hooks.PreToolUse.filter(h => h.matcher === 'Bash').length, 1);
    }
});
