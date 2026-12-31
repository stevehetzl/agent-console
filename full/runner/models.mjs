// The models a chat can be set to, as Claude Code itself lists them: nothing to keep up to date here.

/** A list this fresh is given again. Claude Code's settings may change, and so may the models. */
const FRESH_MS = 60_000;
const MAX_MS = 20_000;

/** Claude Code's list as the page needs it. Every chat runs in auto mode, so a model without it is left out. */
export function read_models(rows, usual_id) {
    const models = rows
        .filter(r => r.value !== 'default' && r.supportsAutoMode)
        .map(r => ({ id: r.value, is: r.resolvedModel ?? r.value, name: r.displayName, about: r.description, efforts: r.supportedEffortLevels ?? [], older: r.overflow === true }));
    const { name, efforts } = models.find(m => m.is === usual_id) ?? { name: usual_id, efforts: [] };
    return { models, usual: { id: usual_id, name, efforts } };
}

/**
 * `query`: the Agent SDK's. `options`: how to start Claude, with the settings and folder of a chat. Returns a function that gives
 * `{ models, usual }`. `usual`: the model of Claude Code's settings. It takes a session, but nothing is said in it, so it costs no tokens.
 */
export function model_list({ query, options = {}, fresh_ms = FRESH_MS, max_ms = MAX_MS }) {
    let asked = null;
    let at = 0;
    async function ask() {
        const abortController = new AbortController();
        const session = query({
            prompt: (async function* () {
                await new Promise(done => abortController.signal.addEventListener('abort', done, { once: true }));
            })(),
            options: { ...options, abortController, tools: [], strictMcpConfig: true, persistSession: false, settings: { disableAllHooks: true }, settingsDelivery: 'initialize' }
        });
        let timer;
        const late = new Promise((_, fail) => (timer = setTimeout(() => fail(new Error('took too long')), max_ms)));
        try {
            // The list's own "default" row is the account's, whatever the settings say
            const [rows, usage] = await Promise.race([Promise.all([session.supportedModels(), session.getContextUsage({ detail: 'summary' })]), late]);
            return read_models(rows, usage.model);
        } finally {
            clearTimeout(timer);
            session.close();
            abortController.abort();
        }
    }
    return () => {
        if (asked && Date.now() - at < fresh_ms) return asked;
        at = Date.now();
        const mine = (asked = ask().catch(e => {
            if (asked === mine) asked = null;
            console.error(`models: ${e.message}`);
            throw new Error('Claude Code didn’t say which models there are. Try again.');
        }));
        return mine;
    };
}
