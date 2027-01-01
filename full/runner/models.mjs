// The models a chat can be set to, as Claude Code itself lists them: nothing to keep up to date here.

/** A list this fresh is given again. Claude Code's settings may change, and so may the models. */
const FRESH_MS = 60_000;
const MAX_MS = 20_000;

/** Claude Code's list as the page needs it. `own`: by model, the effort Claude Code's settings give it. Every chat runs in auto mode, so a model without it is left out. */
export function read_models(rows, usual_id, own = {}) {
    const models = rows
        .filter(r => r.value !== 'default' && r.supportsAutoMode)
        .map(r => ({ id: r.value, is: r.resolvedModel ?? r.value, name: r.displayName, about: r.description, efforts: r.supportedEffortLevels ?? [], effort: own[r.value] ?? null, older: r.overflow === true }));
    // The settings' model may have no row but "default"
    const row = rows.find(r => (r.resolvedModel ?? r.value) === usual_id);
    const { name, efforts, effort } = models.find(m => m.is === usual_id) ?? { name: usual_id, efforts: row?.supportedEffortLevels ?? [], effort: own[row?.value] ?? null };
    return { models, usual: { id: usual_id, name, efforts, effort } };
}

/**
 * `ask(read, more)`: what `read` gets from a session of its own, started with `more` options. Nothing is said in it, so it costs no tokens.
 * `query`: the Agent SDK's. `options`: how to start Claude, with the settings and folder of a chat.
 */
export function asker({ query, options = {}, max_ms = MAX_MS }) {
    return async function ask(read, more = {}) {
        const abortController = new AbortController();
        const session = query({
            prompt: (async function* () {
                await new Promise(done => abortController.signal.addEventListener('abort', done, { once: true }));
            })(),
            options: { ...options, ...more, abortController, tools: [], strictMcpConfig: true, persistSession: false, settings: { disableAllHooks: true }, settingsDelivery: 'initialize' }
        });
        let timer;
        const late = new Promise((_, fail) => (timer = setTimeout(() => fail(new Error('took too long')), max_ms)));
        try {
            return await Promise.race([read(session), late]);
        } finally {
            clearTimeout(timer);
            session.close();
            abortController.abort();
        }
    };
}

/** As `asker`. */
export function model_list({ query, options, fresh_ms = FRESH_MS, max_ms }) {
    let asked = null;
    let at = 0;
    const ask = asker({ query, options, max_ms });
    /** The effort the settings give the session's model. Not in the SDK's types: without it, Default is the model's own effort. */
    const effort_now = async session => (await session.getSettings?.())?.applied?.effort ?? null;
    async function read_all(session) {
        // The list's own "default" row is the account's, whatever the settings say
        const [rows, usage] = await Promise.all([session.supportedModels(), session.getContextUsage({ detail: 'summary' })]);
        const own = {};
        // Not the older ones: Claude Code asks its server about each, up to two seconds
        for (const { value } of rows.filter(r => r.supportsAutoMode && !r.overflow)) {
            await session.setModel(value);
            own[value] = await effort_now(session);
        }
        return read_models(rows, usage.model, own);
    }
    return {
        /** `{ models, usual }`. `usual`: the model of Claude Code's settings. */
        list() {
            if (asked && Date.now() - at < fresh_ms) return asked;
            at = Date.now();
            const mine = (asked = ask(read_all).catch(e => {
                if (asked === mine) asked = null;
                console.error(`models: ${e.message}`);
                throw new Error('Claude Code didn’t say which models there are. Try again.');
            }));
            return mine;
        },
        /** The effort Claude Code's settings give a model, for one whose effort the list leaves out. */
        effort_of: model => ask(effort_now, { model })
    };
}
