// The runner's side of the socket the gate talks to. Only the owner's account can open the socket
// (its folder is closed to others), and it does no checks of its own: those are the gate's.

import http from 'node:http';

/** `finder`: find.mjs's. `old`: old.mjs's, whose chats can only be read. `listed`: tracked.mjs's. */
export function runner_server(runner, finder, old, listed = folders => [...folders.keys()]) {
    const routes = {
        'GET /chats': (_, query) => ({ chats: [...runner.list(query.get('looking')), ...old.list()].sort((a, b) => b.at - a.at), folders: listed(runner.folders()), places: runner.places().places, pick: runner.picked() }),
        'GET /places': () => runner.places(),
        'POST /places': ({ places }) => runner.set_places(places),
        'GET /models': () => runner.models(),
        'POST /model': async ({ chat, model, effort }) => ({ pick: await runner.pick_model(chat ?? null, model ?? null, effort ?? null) }),
        'GET /find': async (_, query) => ({ found: await finder.find(query.get('sign'), query.get('words') ?? '', query.get('folder'), query.getAll('project')) }),
        'GET /about': (_, query) => finder.about({ ticket: query.get('ticket'), doc: query.get('doc'), repo: query.get('repo') }),
        'POST /send': async ({ chat, text, files, projects, at_once }) => ({ chat: await runner.send(chat ?? null, text, files, projects, at_once === true) }),
        'POST /send-now': async ({ chat, message }) => {
            await runner.send_now(chat, message);
            return { ok: true };
        },
        'POST /answer': ({ chat, id, allow, answers }) => ({ ok: runner.answer(chat, id, { allow, answers }) }),
        'POST /stop': async ({ chat }) => {
            await runner.stop(chat);
            return { ok: true };
        },
        'POST /stop-task': async ({ chat, task }) => {
            await runner.stop_task(chat, task);
            return { ok: true };
        },
        'POST /end': ({ chat }) => {
            runner.end(chat);
            return { ok: true };
        },
        'POST /stop-all': () => ({ stopped: runner.stop_all('Stopped by the lock.') })
    };
    return http.createServer(async (req, res) => {
        const send = (status, value) => {
            res.writeHead(status, { 'content-type': 'application/json' });
            res.end(JSON.stringify(value));
        };
        try {
            const url = new URL(req.url, 'http://runner');
            if (req.method === 'GET' && url.pathname === '/watch') return await watch(url.searchParams.get('chat'), res);
            const name = `${req.method} ${url.pathname}`;
            if (!Object.hasOwn(routes, name)) return send(404, { error: 'not found' });
            const parts = [];
            for await (const part of req) parts.push(part);
            return send(200, await routes[name](parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {}, url.searchParams));
        } catch (e) {
            if (res.headersSent) return res.end();
            return send(400, { error: e.message });
        }
    });

    /** One JSON item a line, until the other side hangs up. An empty line now and then shows it's alive. */
    async function watch(chat, res) {
        const early = [];
        let write = item => early.push(item);
        const past = old.items(chat);
        past?.forEach(item => write(item));
        if (past) write({ kind: 'state', working: false });
        const stop = past ? () => {} : await runner.watch(chat, item => write(item));
        write = item => res.write(JSON.stringify(item) + '\n');
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        early.forEach(item => write(item));
        const beat = setInterval(() => res.write('\n'), 15_000);
        res.on('close', () => {
            clearInterval(beat);
            stop();
        });
    }
}
