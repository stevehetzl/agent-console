// Files attached to a chat message from the owner's computer (#359): PDFs and text files, beside
// the screenshots (#99, lib/agent-chat.mjs). Which are taken, their limits and how one is read.
// The bridge checks them again (bridge/lib.mjs `plan_files`), with the same limits. Pure: tested
// in test/attachments.test.mjs.

export const PDF_TYPE = 'application/pdf';
export const TEXT_TYPE = 'text/plain';
/** At most this many files a message, besides its images. */
export const MAX_ATTACHMENTS = 8;
export const MAX_PDF_BYTES = 10 * 1024 * 1024;
/** A text file, and all of a message's together: about 50,000 and 100,000 of Claude's tokens. */
export const MAX_TEXT_BYTES = 200 * 1024;
export const MAX_MESSAGE_TEXT_BYTES = 400 * 1024;
/** Images and files together. */
export const MAX_MESSAGE_BYTES = 20 * 1024 * 1024;
export const MAX_NAME = 255;
/** The bridge's (bridge/lib.mjs SECRET_NAMES): names that may hold secrets, `*` at one end. */
export const SECRET_NAMES = ['.env*', '*.pem', '*.key'];

/**
 * @typedef {{ name: string, media_type: string, data: string }} Attachment base64 data
 */

/** Whether a file's name says it may hold secrets (any case, as the bridge reads it). */
export function is_secret_name(name) {
    const n = String(name).trim().toLowerCase();
    return SECRET_NAMES.some(p =>
        p.startsWith('*') ? n.endsWith(p.slice(1)) : p.endsWith('*') ? n.startsWith(p.slice(0, -1)) : n === p
    );
}

/** A file's name as it's shown and sent: one line, without control characters or `/`. */
export function attached_name(name) {
    return String(name ?? '').replace(/\p{Cc}/gu, '').replaceAll('/', ':').trim() || 'file';
}

/**
 * Which of the files chosen (images apart) are worth reading: by name and size alone, so a
 * secret file or a huge video is never read. `errors` says why the others were left out.
 * @template {{ name: string, size: number }} F
 * @param {F[]} files
 * @returns {{ take: F[], errors: string[] }}
 */
export function check_files(files) {
    const take = [];
    const errors = [];
    for (const f of files) {
        const name = attached_name(f.name);
        if (is_secret_name(name)) errors.push(`${name} may hold secrets, so it isn’t attached.`);
        else if (name.length > MAX_NAME) errors.push(`${name.slice(0, 40)}… has too long a name.`);
        else if (!f.size) errors.push(`${name} is empty or can’t be read.`);
        else if (f.size > MAX_PDF_BYTES) errors.push(`${name} is over ${MAX_PDF_BYTES / 1024 / 1024} MB.`);
        else take.push(f);
    }
    return { take, errors };
}

/** A file's bytes as base64. */
export function bytes_base64(bytes) {
    let binary = '';
    // In pieces: a whole file as arguments would overflow the stack
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
}

/** How many bytes a (padded) base64 string holds. */
export function data_bytes(data) {
    const pad = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
    return (data.length / 4) * 3 - pad;
}

/** Text by content, not by name: valid UTF-8 without a NUL byte. */
function is_text(bytes) {
    if (bytes.includes(0)) return false;
    try {
        new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        return true;
    } catch {
        return false;
    }
}

/**
 * A file that passed `check_files`, its bytes read, as the attachment to send, or why it isn't
 * taken: a PDF (by how it starts) or a text file within its size.
 * @param {string} name
 * @param {Uint8Array} bytes
 * @returns {{ file: Attachment } | { error: string }}
 */
export function read_attachment(name, bytes) {
    const shown = attached_name(name);
    const pdf = String.fromCharCode(...bytes.subarray(0, 5)) === '%PDF-';
    if (!pdf && !is_text(bytes)) {
        return { error: `${shown} can’t be attached: only PNG, JPEG, GIF and WebP images, PDFs and text files.` };
    }
    if (!pdf && bytes.length > MAX_TEXT_BYTES) {
        return { error: `${shown} is over ${MAX_TEXT_BYTES / 1024} KB, the limit for a text file.` };
    }
    if (pdf && bytes.length > MAX_PDF_BYTES) {
        return { error: `${shown} is over ${MAX_PDF_BYTES / 1024 / 1024} MB.` };
    }
    return { file: { name: shown, media_type: pdf ? PDF_TYPE : TEXT_TYPE, data: bytes_base64(bytes) } };
}

/** A size for a file's chip: '12 B', '4.2 KB', '1.3 MB'. */
export function file_size(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    const kb = bytes / 1024;
    if (kb < 1023.95) return `${Number(kb.toFixed(1))} KB`;
    return `${Number((kb / 1024).toFixed(1))} MB`;
}
