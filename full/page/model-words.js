// What the model picker says and allows (model.js). Pure, tested in test/full-page.test.mjs.
// `list`: the runner's `{ models, usual }`, or null before it has come. `pick`: `{ model, effort }`, null in either for Claude Code's own setting.

export const EFFORTS = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' };
const effort_words = effort => EFFORTS[effort] ?? effort;

/** The model picked: one the list no longer has goes by its id. */
export function chosen_model(list, model) {
    if (model === null) return list?.usual ?? { name: 'Default model', efforts: [] };
    return list?.models.find(m => m.id === model) ?? { name: model, efforts: [] };
}
/** The button's words. */
export function pick_words(list, { model, effort }) {
    const { name } = chosen_model(list, model);
    return effort ? `${name} · ${effort_words(effort)}` : name;
}
/** The efforts to choose from: the model's own, after the default. */
export const effort_choices = (list, model) => {
    const { efforts, effort } = chosen_model(list, model);
    return [{ value: null, words: effort ? `Default (${effort_words(effort).toLowerCase()})` : 'Default' }, ...efforts.map(value => ({ value, words: effort_words(value) }))];
};
/** Another model keeps the effort, if it has it. */
export const with_model = (list, { effort }, model) => ({ model, effort: chosen_model(list, model).efforts.includes(effort) ? effort : null });
