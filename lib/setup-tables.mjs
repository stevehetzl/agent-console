// What scripts/setup-tables.mjs does with the InvokeDB account: it makes the missing tables of
// lib/schema.mjs, each in its folder, and adds missing columns. It never moves, drops or changes
// what exists. The MCP calls come in as `call_tool`, so the tests use a stand-in.

import { TABLES } from './schema.mjs';

/** @typedef {(name: string, args?: object) => Promise<any>} CallTool */

/**
 * `list_tables` says each table's folder (a name, or null at the top level) but lists no folders,
 * so one with no table in it can't be seen. `create_folder` is then refused (the name is in use):
 * `create_table`, which needs the folder to exist, settles whether it does.
 *
 * @param {CallTool} call_tool
 * @param {{ tables?: import('./schema.mjs').Table[], dry_run?: boolean,
 *     log?: (line: string) => void, warn?: (line: string) => void }} [options]
 * @returns {Promise<{ changes: number, mismatches: number }>} tables and column sets added (or
 *     that would be), and columns with another type than the schema's
 */
export async function setup_tables(
    call_tool,
    { tables = TABLES, dry_run = false, log = console.log, warn = console.warn } = {}
) {
    const { tables: existing } = await call_tool('list_tables');
    const folders = new Set(existing.map(t => t.folder).filter(Boolean));
    let changes = 0;
    let mismatches = 0;

    /** Makes the folder if no table shows it exists; returns the error if that was refused. */
    async function make_folder(folder) {
        if (folders.has(folder)) return null;
        folders.add(folder);
        if (dry_run) {
            log(`create folder ${folder} (unless it exists with no table in it)`);
            return null;
        }
        try {
            await call_tool('create_folder', { name: folder });
        } catch (error) {
            return error;
        }
        log(`created folder ${folder}`);
        return null;
    }

    for (const table of tables) {
        const { name, folder, columns } = table;
        const same_name = existing.filter(t => t.name === name);
        const found = same_name.find(t => t.folder === folder) ?? same_name[0];
        if (!found) {
            const refused = await make_folder(folder);
            log(`create ${name} in ${folder} (${columns.length} columns)`);
            if (!dry_run) {
                try {
                    await call_tool('create_table', { name, folder, columns });
                } catch (error) {
                    if (!refused) throw error;
                    throw new Error(`${refused.message}; then ${error.message}`, { cause: error });
                }
            }
            changes++;
            continue;
        }
        if (found.folder !== folder) {
            const where = found.folder ? `in the folder ${found.folder}` : 'at the top level';
            warn(`  ${name} is ${where}, the schema says ${folder}; move it in the app.`);
        }
        const have = new Map(found.columns.map(c => [c.name, c.type]));
        const missing = columns.filter(c => !have.has(c.name));
        for (const c of columns) {
            if (have.has(c.name) && have.get(c.name) !== c.type) {
                warn(`  ${name}.${c.name} is ${have.get(c.name)}, the schema says ${c.type}`);
                mismatches++;
            }
        }
        if (missing.length) {
            log(`add to ${name}: ${missing.map(c => c.name).join(', ')}`);
            if (!dry_run) await call_tool('add_columns', { table: name, columns: missing });
            changes++;
        } else {
            log(`ok ${name}`);
        }
    }

    return { changes, mismatches };
}
