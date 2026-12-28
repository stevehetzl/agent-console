// The PreToolUse hook on Bash (#347), run by Claude Code with the call on stdin. Exit 2 refuses
// the call; exit 0 leaves it to the permission rules. The rule is bridge/lib.mjs's
// (`bash_refusal`; `hook_settings` runs this).

import { bash_refusal } from './lib.mjs';

let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;
const why = bash_refusal(input);
if (why) {
    console.error(why);
    process.exitCode = 2;
}
