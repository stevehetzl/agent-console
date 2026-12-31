/**
 * A filter dropdown's button (Work, #269; Runs, #271): "All projects" (statuses, agents) with none or every one
 * chosen, else the chosen names, or their count when the names don't fit. Pure, tested in test/work-boards.test.mjs.
 * @param {string[]} names the chosen ones' names
 * @param {number} total how many there are to choose
 * @param {boolean} fits whether all the names fit the button
 * @param {string} [one] what's counted: one of them
 * @param {string} [many] and several
 */
export function filter_label(names, total, fits, one = 'project', many = `${one}s`) {
    if (!names.length || names.length >= total) return `All ${many}`;
    if (fits) return names.join(', ');
    return `${names.length} ${names.length === 1 ? one : many}`;
}
