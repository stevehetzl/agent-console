// What the page's `#`, `@` and `/` find, and what "Chat about this" in the console names (full/README.md).
// Only the projects a chat can run in. Tested in test/full-find.test.mjs.

import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fitting } from './commands.mjs';

const SHOWN = 8;
const TICKETS_MS = 60_000;
const FILES_MS = 15_000;
const COMMANDS_MS = 60_000;

const run_it = (program, args, cwd) =>
    new Promise((resolve, reject) =>
        execFile(program, args, { cwd, timeout: 20_000, maxBuffer: 64 * 1024 * 1024 }, (e, out) => (e ? reject(Object.assign(e, { out })) : resolve(out)))
    );

/** `owner/name` of a repo's GitHub, or null. */
export function repo_of(folder) {
    try {
        const config = readFileSync(path.join(folder, '.git/config'), 'utf8');
        const origin = /\[remote "origin"\]([^[]*)/.exec(config)?.[1] ?? '';
        return /^\s*url\s*=.*\bgithub\.com[:/]([\w-]+\/[\w.-]+?)(?:\.git)?\/?\s*$/m.exec(origin)?.[1] ?? null;
    } catch {
        return null;
    }
}

const PARTS = '... on Issue { number title closed repository { nameWithOwner } } ... on PullRequest { number title closed repository { nameWithOwner } }';
const SEARCH = `query($words: String!) { found: search(type: ISSUE, first: 20, query: $words) { nodes { ${PARTS} } } }`;
const QUERY = `query($open: String!, $done: String!) {
    open: search(type: ISSUE, first: 100, query: $open) { nodes { ${PARTS} } }
    done: search(type: ISSUE, first: 100, query: $done) { nodes { ${PARTS} } }
}`;

const NUMBER = /^[1-9]\d{0,8}$/;
const as_ticket = t => ({ repo: t.repository.nameWithOwner, number: t.number, title: t.title, is_open: !t.closed });

/** `folders()`: as the runner's. `run(program, args, cwd)`: what the program prints. `commands(cwd)`: those of Claude Code there, as commands.mjs reads them. */
export function finder({ folders, commands = async () => [], run = run_it, now = Date.now }) {
    const kept = new Map();
    /** An answer is used again for `ms`; one that failed is asked again. */
    function keep(key, ms, ask) {
        const has = kept.get(key);
        if (has && now() - has.at < ms) return has.value;
        const value = ask();
        kept.set(key, { at: now(), value });
        value.catch(() => kept.get(key)?.value === value && kept.delete(key));
        return value;
    }
    const folder_path = name => {
        const found = folders().get(name);
        if (!found) throw new Error('no such project');
        return found;
    };
    /** `[repo, folder's name]` of every project on GitHub. */
    const repos = () => [...folders()].map(([name, where]) => [repo_of(where), name]).filter(([repo]) => repo);

    /** Of the repos `names`. Open ones first, the latest change first. */
    function tickets(names) {
        if (!names.length) return Promise.resolve([]);
        return keep(`tickets ${names}`, TICKETS_MS, async () => {
            const all = `${names.map(r => `repo:${r}`).join(' ')} sort:updated-desc`;
            const args = ['api', 'graphql', '-f', `query=${QUERY}`, '-f', `open=is:open ${all}`, '-f', `done=is:closed ${all}`];
            const out = await run('gh', args).catch(() => {
                throw new Error('GitHub didn’t give the tickets.');
            });
            const { open, done } = JSON.parse(out).data;
            return [...open.nodes, ...done.nodes].map(as_ticket);
        });
    }
    /** Those with this number, or these words, that changed too long ago to be among `tickets`. */
    function older(words, names) {
        if (!names.length) return Promise.resolve([]);
        return keep(`older ${names}`, TICKETS_MS, async () => new Map()).then(asked => {
            if (!asked.has(words)) asked.set(words, ask_older(words, names).catch(() => (asked.delete(words), [])));
            return asked.get(words);
        });
    }
    async function ask_older(words, names) {
        if (!NUMBER.test(words)) {
            const query = `"${words.replace(/["\\]/g, ' ')}" in:title ${names.map(r => `repo:${r}`).join(' ')}`;
            const out = await run('gh', ['api', 'graphql', '-f', `query=${SEARCH}`, '-f', `words=${query}`]);
            return JSON.parse(out).data.found.nodes.map(as_ticket);
        }
        const each = names.map((repo, i) => {
            const [owner, name] = repo.split('/');
            return `r${i}: repository(owner: "${owner}", name: "${name}") { it: issueOrPullRequest(number: ${words}) { ${PARTS} } }`;
        });
        // A project without that number makes `gh` fail, with the others' in what it printed
        const out = await run('gh', ['api', 'graphql', '-f', `query={ ${each.join(' ')} }`]).catch(e => e.out);
        return Object.values(JSON.parse(out).data).flatMap(r => (r?.it ? [as_ticket(r.it)] : []));
    }
    const files = name =>
        keep(`files ${name}`, FILES_MS, async () => {
            const out = await run('git', ['ls-files', '-co', '--exclude-standard', '-z'], folder_path(name)).catch(() => '');
            return [...new Set(out.split('\0').filter(Boolean))];
        });

    async function find_tickets(words, folder, projects) {
        const [usual] = folders().keys();
        const names = repos().flatMap(([repo, name]) => (!projects.length || name === usual || projects.includes(name) ? [repo] : []));
        const mine = repo_of(folder_path(folder))?.toLowerCase();
        const wanted = words.toLowerCase();
        const rank = t => (String(t.number) === words ? 0 : 2) + (t.repo.toLowerCase() === mine ? 0 : 1);
        const fits = t => (/^\d+$/.test(words) ? String(t.number).startsWith(words) : `${t.repo} ${t.title}`.toLowerCase().includes(wanted));
        const recent = (await tickets(names)).filter(fits);
        const has_it = recent.some(t => rank(t) === 0);
        const ask = NUMBER.test(words) ? !has_it : words.length > 2 && recent.length < SHOWN;
        const all = ask ? [...recent, ...(await older(words, names))] : recent;
        return [...new Map(all.map(t => [`${t.repo}#${t.number}`, t])).values()]
            .sort((a, b) => rank(a) - rank(b))
            .slice(0, SHOWN)
            .map(t => ({ put: `${t.repo}#${t.number}`, label: `#${t.number} ${t.title}`, about: t.repo.split('/')[1] + (t.is_open ? '' : ' · closed') }));
    }
    async function find_files(words, folder, projects) {
        folder_path(folder);
        const slash = words.indexOf('/');
        const names = [...folders().keys()];
        // `@project/…`: that one's files
        const other = names.find(n => n === words.slice(0, Math.max(slash, 0)));
        const wanted = (other ? words.slice(slash + 1) : words).toLowerCase();
        const score = file => {
            const at = file.toLowerCase();
            const name = path.posix.basename(at);
            return name.startsWith(wanted) ? 0 : name.includes(wanted) ? 1 : at.includes(wanted) ? 2 : null;
        };
        const where = other ? [other] : [...new Set([names[0], folder, ...projects])];
        const found = (await Promise.all(where.map(async name => (await files(name)).map(file => ({ name, file, score: score(file) })))))
            .flat()
            .filter(f => f.score !== null)
            .sort((a, b) => a.score - b.score || a.file.split('/').length - b.file.split('/').length || a.file.localeCompare(b.file))
            .map(({ name, file }) => ({ put: as_word(name === folder ? file : `../${name}/${file}`), label: `${name}/${file}` }));
        const others = words && slash < 0 ? names.filter(n => n.toLowerCase().startsWith(wanted)).slice(0, 3) : [];
        return [...others.map(n => ({ put: `@${n}/`, label: `${n}/`, about: 'project', more: true })), ...found].slice(0, SHOWN);
    }
    async function find_commands(words, folder) {
        const where = folder_path(folder);
        const all = await keep(`commands ${folder}`, COMMANDS_MS, async () => commands(where)).catch(e => {
            console.error(`commands: ${e.message}`);
            throw new Error('Claude Code didn’t say which commands there are.');
        });
        // All of them: the list is also there to look through
        return fitting(all, words);
    }

    return {
        /**
         * What fits the words after a `#`, an `@` or a `/`, in a chat that runs in `folder`: from the `projects` ticked for
         * it, or with none the tickets of all. The files of the usual folder and its own always count.
         */
        async find(sign, words, folder, projects = []) {
            projects.forEach(folder_path);
            if (sign === '#') return find_tickets(words, folder, projects);
            if (sign === '@') return find_files(words, folder, projects);
            if (sign === '/') return find_commands(words, folder);
            throw new Error('nothing to find');
        },
        /**
         * What a new chat about a ticket (`owner/name#12`) or a document (`doc`, a path in the repo named `repo`)
         * starts with, and where it runs. The console names it, and isn't trusted: only the owner's projects count.
         */
        async about({ ticket, doc, repo }) {
            const [, name, number] = /^([\w-]+\/[\w.-]+)#([1-9]\d{0,9})$/.exec(ticket ?? '') ?? [];
            if (name) {
                const [full, folder] = repos().find(([r]) => r.toLowerCase() === name.toLowerCase()) ?? [];
                if (folder) return { text: `${full}#${number}`, folder };
            } else if (doc) {
                const [, folder] = repos().find(([r]) => r.split('/')[1].toLowerCase() === (repo || 'workspace').toLowerCase()) ?? [];
                if (folder && (await files(folder)).includes(doc)) return { text: as_word(doc), folder };
            }
            throw new Error('The console named something that isn’t in a project on this Mac.');
        }
    };
}

const as_word = file => (/\s/.test(file) ? `"${file}"` : file);
