#!/usr/bin/env node
// Starts the gate (full/gate.mjs) with the settings in full/.env. Always starts it when loaded: pm2
// loads this file from a wrapper of its own, so a check for "run directly" would never be true.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { create_gate } from './gate.mjs';
import { settings } from './lib.mjs';

const env = fileURLToPath(new URL('.env', import.meta.url));
if (existsSync(env)) process.loadEnvFile(env);
const s = settings();
const notify = text => {
    if (!s.notify) return;
    execFile(s.notify, [text], { timeout: 15_000 }, e => e && console.error(`notify: ${e.message}`));
};
create_gate(s, { notify }).listen(s.port, '127.0.0.1', () => {
    console.log(`gate on http://127.0.0.1:${s.port} for ${s.origin}; devices: ${[...s.devices.values()].join(', ')}`);
});
