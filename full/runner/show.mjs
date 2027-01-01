// The images Claude shows in the chat (full/README.md): its tool copies each into the files' store, and the page is told
// of the copies. Without the Agent SDK, which server.mjs adds. Tested in test/full-show.test.mjs.

import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/** The tool as Claude Code names it: server.mjs makes it. */
export const SERVER = 'console';
export const TOOL = 'show_images';
export const SHOW = `mcp__${SERVER}__${TOOL}`;
export const MAX_SHOWN = 12;
export const MAX_IMAGE = 20 * 1024 * 1024;
export const MAX_CAPTION = 200;
export const ABOUT =
    'Shows the owner images from this Mac, in the chat they are reading: designs to choose from, a screenshot of a change. ' +
    'They appear under what you said, and a click opens them large beside the chat. Use it whenever they should see a picture: ' +
    'they can’t see what you open with Read. PNG, JPEG, GIF or WebP: take a screenshot of anything else, such as an HTML mockup or an SVG. ' +
    'What is shown is a copy, so show a changed file again. Call it yourself, not from a subagent: its images aren’t shown.';

/** What the bytes are, whatever the file is called: an image's ending, or null. */
export function image_type(bytes) {
    const at = (from, to) => bytes.subarray(from, to).toString('latin1');
    if (at(0, 8) === '\x89PNG\r\n\x1a\n') return 'png';
    if (at(0, 3) === '\xff\xd8\xff') return 'jpg';
    if (at(0, 6) === 'GIF87a' || at(0, 6) === 'GIF89a') return 'gif';
    return at(0, 4) === 'RIFF' && at(8, 12) === 'WEBP' ? 'webp' : null;
}

function read_image(where) {
    const name = path.basename(where);
    if (!path.isAbsolute(where)) throw new Error(`${where}: give the whole path`);
    const found = statSync(where, { throwIfNoEntry: false });
    if (!found?.isFile()) throw new Error(`${where}: no such file`);
    if (found.size > MAX_IMAGE) throw new Error(`${name} is over ${MAX_IMAGE / 1024 / 1024} MB`);
    const bytes = readFileSync(where);
    const type = image_type(bytes);
    if (!type) throw new Error(`${name} isn’t a PNG, JPEG, GIF or WebP`);
    return { name: `${path.parse(name).name}.${type}`, bytes };
}

const LEAD = 'Shown to the owner:\n';

/** Keeps a copy of each, all or none, and returns what Claude is told, which `read_shown` reads. `images`: each `{ path, caption }`. */
export function show_images(images, save) {
    if (!images.length || images.length > MAX_SHOWN) throw new Error(`from 1 to ${MAX_SHOWN} images at a time`);
    const read = images.map(i => ({ ...read_image(i.path), caption: String(i.caption ?? '').trim().slice(0, MAX_CAPTION) }));
    return LEAD + JSON.stringify(read.map(({ name, bytes, caption }) => ({ ...save(name, bytes), caption })));
}

/**
 * The images a tool's result says were shown, each `{ id, name, caption }`, or null. Any tool's output could look like this: the
 * page takes it only from `SHOW` (page/log.js).
 */
export function read_shown(said) {
    if (!said.startsWith(LEAD)) return null;
    try {
        const shown = JSON.parse(said.slice(LEAD.length));
        return shown.map(({ id, name, caption }) => ({ id: String(id), name: String(name), caption: String(caption) }));
    } catch {
        return null;
    }
}
