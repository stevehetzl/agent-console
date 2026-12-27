// Pure rules for the New project workflow (#333, .github/workflows/new-project.yml): what
// agent-pipeline's bootstrap reports (`new-project.mjs --summary`) as the run's summary.

const LINKS = [
    ['repo', 'Repo'],
    ['board', 'Board'],
    ['first_issue', 'First issue'],
    ['production', 'Live']
];

// The steps are Markdown, but a `<n>` outside code would be read as a tag and vanish
const shown = step =>
    String(step)
        .split(/(`[^`]*`)/)
        .map((part, i) => (i % 2 ? part : part.replaceAll('<', '&lt;')))
        .join('');

function state_note(report) {
    if (report.dry_run) {
        const failed = report.ok ? '' : ' It failed: see the log.';
        return `Dry run: nothing was created. The plan is in the log of the "Run the bootstrap" step.${failed}`;
    }
    if (report.ok) return 'The bootstrap finished.';
    return "The bootstrap failed part way: below is what it got to. Start the run again with the same name; it skips what's done.";
}

/**
 * The run's summary, as Markdown.
 * @param {{ ok?: boolean, dry_run?: boolean, repo?: string | null, board?: string | null,
 *   first_issue?: string | null, production?: string | null, manual_steps?: string[] } | null} report
 *   the bootstrap's `--summary` JSON; null when it wrote none
 * @param {string} name the project's name
 */
export function summary_markdown(report, name) {
    const lines = [`## New project \`${name}\``, ''];
    if (!report) {
        lines.push('The bootstrap stopped without a report: see the log of the "Run the bootstrap" step.');
        return lines.join('\n');
    }
    lines.push(state_note(report), '');
    for (const [key, label] of LINKS) lines.push(`- ${label}: ${report[key] || '–'}`);
    const steps = report.manual_steps || [];
    if (steps.length) {
        lines.push('', '### Steps only a person can do', '');
        steps.forEach((step, i) => lines.push(`${i + 1}. ${shown(step)}`));
    }
    return lines.join('\n');
}
