// The PreToolUse hook on WebFetch (#331), run by Claude Code with the hosts the owner linked as
// its arguments and the call on stdin. Exit 2 refuses the call; exit 0 leaves it to the
// permission rules. The rule is bridge/lib.mjs's (`fetch_refusal`; `hook_settings` runs this).

import { fetch_refusal } from './lib.mjs';

let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;
const why = fetch_refusal(input, process.argv.slice(2));
if (why) {
    console.error(why);
    process.exitCode = 2;
}
