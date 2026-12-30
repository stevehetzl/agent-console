#!/usr/bin/env node
// Prints a code that lets one passkey be added at /unlock in the next 10 minutes. Being able to run
// this on the mini is what proves that the new passkey is the owner's.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { new_code, settings } from './lib.mjs';

const env = fileURLToPath(new URL('.env', import.meta.url));
if (existsSync(env)) process.loadEnvFile(env);
const s = settings();
const { code, stored } = new_code();
mkdirSync(s.data, { recursive: true, mode: 0o700 });
writeFileSync(path.join(s.data, 'code.json'), JSON.stringify(stored), { mode: 0o600 });
console.log(`${code.match(/.{4}/g).join('-')}\n\nEnter it at ${s.origin}/unlock within 10 minutes. It adds one passkey.`);
