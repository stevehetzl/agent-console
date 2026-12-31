import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TABLES } from '../lib/schema.mjs';
import { setup_tables } from '../lib/setup-tables.mjs';

const column = name => ({ name, type: 'string' });
const table = (name, folder) => ({ name, folder, columns: [column('id')] });

/** A stand-in for the MCP server: the account's tables and folders, and the calls that write. */
function account({ tables = [], folders = [] } = {}) {
    const has = new Set([...folders, ...tables.map(t => t.folder).filter(Boolean)]);
    const writes = [];
    async function call_tool(name, args) {
        if (name === 'list_tables') return { tables };
        writes.push([name, args]);
        if (name === 'create_folder') {
            if (has.has(args.name)) throw new Error('create_folder: Name in use');
            has.add(args.name);
        } else if (name === 'create_table' && !has.has(args.folder)) {
            throw new Error('create_table: unknown folder');
        }
        return {};
    }
    return { call_tool, writes };
}

async function run(stand_in, tables, options = {}) {
    const lines = [];
    const warnings = [];
    const result = await setup_tables(stand_in.call_tool, {
        tables,
        log: line => lines.push(line),
        warn: line => warnings.push(line),
        ...options
    });
    return { ...result, lines, warnings };
}

test('every table has its folder: scorecards in switchboard, the rest in agent-console', () => {
    for (const t of TABLES) {
        const expected = ['scorecards', 'scorecard_misses'].includes(t.name)
            ? 'switchboard'
            : 'agent-console';
        assert.equal(t.folder, expected, t.name);
    }
});

test('a missing table is created in its folder', async () => {
    const stand_in = account({ tables: [table('runs', 'agent-console')] });
    const { changes, warnings } = await run(stand_in, [
        table('runs', 'agent-console'),
        table('spans', 'agent-console')
    ]);
    assert.deepEqual(stand_in.writes, [
        ['create_table', { name: 'spans', folder: 'agent-console', columns: [column('id')] }]
    ]);
    assert.equal(changes, 1);
    assert.deepEqual(warnings, []);
});

test('a missing folder is made once, before its first table', async () => {
    const stand_in = account();
    const { changes, lines } = await run(stand_in, [
        table('scorecards', 'switchboard'),
        table('scorecard_misses', 'switchboard')
    ]);
    assert.deepEqual(
        stand_in.writes.map(([tool, args]) => [tool, args.name]),
        [
            ['create_folder', 'switchboard'],
            ['create_table', 'scorecards'],
            ['create_table', 'scorecard_misses']
        ]
    );
    assert.equal(changes, 2);
    assert.equal(lines[0], 'created folder switchboard');
});

test('a folder with no table in it is used as it is', async () => {
    const stand_in = account({ folders: ['switchboard'] });
    const { changes, lines } = await run(stand_in, [table('scorecards', 'switchboard')]);
    assert.deepEqual(
        stand_in.writes.map(([tool]) => tool),
        ['create_folder', 'create_table']
    );
    assert.equal(changes, 1);
    assert.deepEqual(lines, ['create scorecards in switchboard (1 columns)']);
});

test('when the folder cannot be made, the error says why', async () => {
    async function call_tool(name) {
        if (name === 'list_tables') return { tables: [] };
        throw new Error(`${name}: refused`);
    }
    await assert.rejects(run({ call_tool }, [table('runs', 'agent-console')]), {
        message: 'create_folder: refused; then create_table: refused'
    });
});

test('a table in another folder or at the top level is only reported', async () => {
    const stand_in = account({ tables: [table('runs', 'switchboard'), table('spans', null)] });
    const { changes, warnings } = await run(stand_in, [
        table('runs', 'agent-console'),
        table('spans', 'agent-console')
    ]);
    assert.deepEqual(stand_in.writes, []);
    assert.equal(changes, 0);
    assert.deepEqual(warnings, [
        '  runs is in the folder switchboard, the schema says agent-console; move it in the app.',
        '  spans is at the top level, the schema says agent-console; move it in the app.'
    ]);
});

test('a table elsewhere still gets its missing columns, without being moved', async () => {
    const stand_in = account({ tables: [table('runs', null)] });
    await run(stand_in, [
        { name: 'runs', folder: 'agent-console', columns: [column('id'), column('url')] }
    ]);
    assert.deepEqual(stand_in.writes, [
        ['add_columns', { table: 'runs', columns: [column('url')] }]
    ]);
});

test('--dry-run says which folder, and changes nothing', async () => {
    const stand_in = account();
    const { changes, lines } = await run(
        stand_in,
        [table('scorecards', 'switchboard'), table('scorecard_misses', 'switchboard')],
        { dry_run: true }
    );
    assert.deepEqual(stand_in.writes, []);
    assert.equal(changes, 2);
    assert.deepEqual(lines, [
        'create folder switchboard (unless it exists with no table in it)',
        'create scorecards in switchboard (1 columns)',
        'create scorecard_misses in switchboard (1 columns)'
    ]);
});
