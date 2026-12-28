// The replay suite's rules (#86, #104): which past issues become replay cases, a varied pick of
// them, their `eval_cases` rows, and how two labels' (configurations') results compare. Pure: the
// runner, the scoring and the page pass the rows in; nothing here reads GitHub or InvokeDB.

import { parse_db_date } from "./dates.mjs";
import { is_decided } from "./escapes.mjs";
import { current_results } from "./eval-stats.mjs";
import { CELL_MAX, JUDGES } from "./judges.mjs";
import { duration } from "./durations.mjs";
import { median } from "./stats.mjs";
import { is_retired_slug, SANDBOX_REPO } from "./projects.mjs";

/** The dataset version in every case id: `replay-v1:<repo>#<issue>`. */
export const DATASET_VERSION = "replay-v1";

/** The project replayed first. */
export const DEFAULT_PROJECT = "agent-console";

/** Kinds, from the issue's labels. */
export const KINDS = ["bug", "feature", "docs"];

/** Sizes, from the PR's changed lines (additions + deletions): up to `max` lines. */
export const SIZES = [
  { size: "s", max: 50 },
  { size: "m", max: 300 },
  { size: "l", max: Infinity },
];

/**
 * @typedef {object} Candidate
 * @property {string} project
 * @property {string} repo `owner/name`
 * @property {number} issue
 * @property {string} title
 * @property {string} body
 * @property {number} pr the reference PR (the one that merged)
 * @property {string | null} base_sha the PR's base commit, or null if not known
 * @property {string | null} merged_at
 * @property {number | null} lines_changed
 * @property {{ kind: string, size: string | null }} tags
 */

/** An issue's kind from its labels: `bug`, `docs` (`documentation` or `docs`), else `feature`. */
export function kind_of(labels = []) {
  const names = labels.map((l) => String(l).toLowerCase());
  if (names.includes("bug")) return "bug";
  if (names.includes("documentation") || names.includes("docs")) return "docs";
  return "feature";
}

/** A PR's size from its changed lines, or null when they aren't known. */
export function size_of(lines_changed) {
  if (
    lines_changed === null ||
    lines_changed === undefined ||
    lines_changed === ""
  )
    return null;
  const n = Number(lines_changed);
  if (!Number.isFinite(n)) return null;
  return SIZES.find((s) => n <= s.max).size;
}

const by_number = (list) => {
  if (list instanceof Map) return list;
  return new Map((list || []).map((x) => [Number(x.number), x]));
};

/**
 * The past issues that qualify as replay cases, newest merge first: `work_items` rows of the
 * project whose agent PR merged, didn't escape (`escaped` decided and 0, and not in `escapes`),
 * and passed all three judges at their current versions.
 *
 * `work_items` hold no issue text, labels or base commit, so the caller passes them: `issues`
 * (`{ number, title, body, labels: string[] }`, by issue number) and `prs`
 * (`{ number, base_sha }`, by PR number), arrays or Maps. An item whose issue isn't in `issues`
 * is left out (a case needs its issue's text); a PR missing from `prs` has `base_sha` null.
 *
 * @param {Array<Record<string, any>>} work_items `work_items` rows
 * @param {Array<Record<string, any>>} eval_results `eval_results` rows (any project or version)
 * @param {Array<number | { pr: number, project?: string }>} escapes escaped PRs (numbers, or rows
 *   such as `escape_rate().escapes`; one naming another project is ignored)
 * @param {{ project?: string, repo: string, issues?: any, prs?: any, judges?: Array<Record<string, any>> }} opts
 * @returns {Candidate[]}
 */
export function replay_candidates(work_items, eval_results, escapes, opts) {
  const { project = DEFAULT_PROJECT, repo, judges = JUDGES } = opts;
  const issues = by_number(opts.issues);
  const prs = by_number(opts.prs);

  const escaped = new Set(
    (escapes || [])
      .filter(
        (e) => typeof e === "number" || !e.project || e.project === project,
      )
      .map((e) => Number(typeof e === "number" ? e : e.pr)),
  );

  // PR → judges it passed at their current version
  const passed = new Map();
  for (const r of current_results(
    eval_results.filter((r) => r.project === project),
    judges,
  )) {
    if (r.passed !== 1) continue;
    const pr = Number(r.pr);
    if (!passed.has(pr)) passed.set(pr, new Set());
    passed.get(pr).add(r.judge);
  }

  return work_items
    .filter((item) => item.project === project && item.outcome === "merged")
    .filter((item) => is_decided(item.escaped) && Number(item.escaped) === 0)
    .filter((item) => !escaped.has(Number(item.pr)))
    .filter((item) =>
      judges.every((j) => passed.get(Number(item.pr))?.has(j.judge)),
    )
    .filter((item) => is_decided(item.issue) && issues.has(Number(item.issue)))
    .map((item) => {
      const issue = issues.get(Number(item.issue));
      const pr = prs.get(Number(item.pr));
      return {
        project,
        repo,
        issue: Number(item.issue),
        title: issue.title ?? "",
        body: issue.body ?? "",
        pr: Number(item.pr),
        base_sha: pr?.base_sha ?? null,
        merged_at: item.merged_at ?? null,
        lines_changed: is_decided(item.lines_changed)
          ? Number(item.lines_changed)
          : null,
        tags: {
          kind: kind_of(issue.labels),
          size: size_of(item.lines_changed),
        },
      };
    })
    .sort(newest_first);
}

function newest_first(a, b) {
  const at = (x) => parse_db_date(x.merged_at);
  const ma = at(a);
  const mb = at(b);
  const fa = Number.isFinite(ma);
  const fb = Number.isFinite(mb);
  if (fa && fb && ma !== mb) return mb - ma;
  if (fa !== fb) return fa ? -1 : 1;
  return b.pr - a.pr;
}

// The groups in an order where every run of three covers each kind and each size once, so even a
// short pick is spread over both
const GROUP_ORDER = [0, 1, 2].flatMap((shift) =>
  KINDS.map((kind, k) => `${kind}/${SIZES[(k + shift) % SIZES.length].size}`),
);

/**
 * A varied set of `n` candidates: grouped by kind and size, newest first within a group, then
 * taken one per group in turn (`GROUP_ORDER`, then unknown sizes), so the set spreads across
 * kinds and sizes before it takes a second from any group. Deterministic: the same candidates
 * (in any order) give the same cases, in the same order.
 *
 * @param {Candidate[]} candidates
 * @param {number} [n]
 * @returns {Candidate[]}
 */
export function pick_cases(candidates, n = 10) {
  const groups = new Map();
  for (const c of [...candidates].sort(newest_first)) {
    const key = `${c.tags.kind}/${c.tags.size ?? "?"}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  const order = [
    ...GROUP_ORDER.filter((k) => groups.has(k)),
    ...[...groups.keys()].filter((k) => !GROUP_ORDER.includes(k)).sort(),
  ];
  const queues = order.map((k) => [...groups.get(k)]);

  const picked = [];
  while (picked.length < n && queues.some((q) => q.length)) {
    for (const q of queues) {
      if (picked.length >= n) break;
      const next = q.shift();
      if (next) picked.push(next);
    }
  }
  return picked;
}

/** A case's id: `replay-v1:<repo>#<issue>`. */
export function case_id(candidate) {
  return `${DATASET_VERSION}:${candidate.repo}#${candidate.issue}`;
}

/** The marker that ends a body cut to fit a cell. */
export const cut_marker = (omitted) =>
  `\n\n[… body cut: ${omitted} characters omitted]`;

/**
 * The `eval_cases` row for a candidate. `input` (JSON: repo, issue, title, body, base_sha) is
 * what the replay starts from; `expected` (JSON: repo, pr, base_sha) is the reference PR;
 * `tags` is `kind:<kind>,size:<size>`. A body too long for InvokeDB's 2,000-character cell is
 * cut, ending with `cut_marker`, so `input` stays within `CELL_MAX`.
 *
 * @param {Candidate} candidate
 * @param {string} dataset
 * @param {number} [max] the cell limit
 */
export function case_row(candidate, dataset, max = CELL_MAX) {
  const input_of = (body) =>
    JSON.stringify({
      repo: candidate.repo,
      issue: candidate.issue,
      title: candidate.title,
      body,
      base_sha: candidate.base_sha,
    });
  const body = candidate.body ?? "";
  let input = input_of(body);
  if (input.length > max) {
    // JSON escapes some characters, so find the longest prefix whose row fits
    let lo = 0;
    let hi = body.length;
    const fits = (len) =>
      input_of(body.slice(0, len) + cut_marker(body.length - len)).length <=
      max;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (fits(mid)) lo = mid;
      else hi = mid - 1;
    }
    input = input_of(body.slice(0, lo) + cut_marker(body.length - lo));
  }
  return {
    case_id: case_id(candidate),
    dataset,
    input,
    expected: JSON.stringify({
      repo: candidate.repo,
      pr: candidate.pr,
      base_sha: candidate.base_sha,
    }),
    tags: `kind:${candidate.tags.kind},size:${candidate.tags.size ?? "unknown"}`,
    project: candidate.project,
  };
}

/**
 * @typedef {object} ReplayOutcome One case replayed under one label
 * @property {string} case_id
 * @property {Record<string, 0 | 1 | null>} [judges] each judge's `passed` (null: no score)
 * @property {0 | 1 | null} [checks] lint, typecheck, tests and build passed (1) or not (0)
 * @property {number | null} [cost_usd]
 * @property {number | null} [duration_ms]
 * @property {number | null} [num_turns]
 */

const is_set = (v) => v === 0 || v === 1;

const rate = (values) => {
  const set = values.filter(is_set);
  return set.length ? set.filter((v) => v === 1).length / set.length : null;
};

function summary(results, judges) {
  return {
    cases: results.length,
    judges: Object.fromEntries(
      judges.map((j) => [
        j.judge,
        rate(results.map((r) => r.judges?.[j.judge])),
      ]),
    ),
    checks: rate(results.map((r) => r.checks)),
    median_cost_usd: median(results.map((r) => r.cost_usd)),
    median_duration_ms: median(results.map((r) => r.duration_ms)),
    median_turns: median(results.map((r) => r.num_turns)),
  };
}

/**
 * Compares two labels' replay outcomes (A the baseline, B the candidate): for each, every
 * judge's pass rate, the checks' pass rate and the median cost, duration and turns (rates and
 * medians over the outcomes that have them; null when none do); and per case (every case id in
 * either, sorted), the two outcomes side by side (`a` or `b` null when that label lacks the
 * case), with `worse: true` where B lost a pass A had (a judge, or the checks) and `lost` naming
 * them. A case missing from B isn't counted as worse: there's nothing to compare.
 *
 * @param {ReplayOutcome[]} results_a
 * @param {ReplayOutcome[]} results_b
 * @param {{ judges?: Array<Record<string, any>> }} [opts]
 */
export function compare_labels(results_a, results_b, { judges = JUDGES } = {}) {
  const a_by = new Map(results_a.map((r) => [r.case_id, r]));
  const b_by = new Map(results_b.map((r) => [r.case_id, r]));
  const ids = [...new Set([...a_by.keys(), ...b_by.keys()])].sort();

  const cases = ids.map((id) => {
    const a = a_by.get(id) ?? null;
    const b = b_by.get(id) ?? null;
    const lost = [];
    if (a && b) {
      for (const j of judges) {
        if (a.judges?.[j.judge] === 1 && b.judges?.[j.judge] === 0)
          lost.push(j.judge);
      }
      if (a.checks === 1 && b.checks === 0) lost.push("checks");
    }
    return { case_id: id, a, b, worse: lost.length > 0, lost };
  });

  return {
    a: summary(results_a, judges),
    b: summary(results_b, judges),
    cases,
    worse: cases.filter((c) => c.worse).length,
  };
}

// ---- The runner's rules (#105): `scripts/replay.mjs` replays each case in the sandbox ----

/** Where cases are replayed (defined with the projects' rules, lib/projects.mjs, #209). */
export { SANDBOX_REPO };

/** The reusable workflows' repo, whose ref a replay tries. */
export const PIPELINE_REPO = "stevehetzl/agent-pipeline";

export const REPLAY_USAGE = `usage: npm run replay -- --dataset <name> --label <name> --ref <agent-pipeline ref>
                       [--model <id>] [--case <case id>] [--timeout <minutes>] [--dry-run]

  --dataset  the eval_cases dataset, e.g. ${DATASET_VERSION}
  --label    names this configuration: branches replay/<label>/<case>, the issues' marker
  --ref      the agent-pipeline ref the sandbox's callers use instead of @v1
  --model    the model input, set where the reusable workflow at --ref takes one
  --case     one case only (its case_id)
  --timeout  minutes to wait per case for implement and review (default 60)
  --dry-run  print every step and do nothing`;

const LABEL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:[\]-]{0,99}$/;

/** Why a ref isn't a branch, tag or commit name a replay accepts, or null when it is. */
export function ref_error(ref) {
  if (typeof ref !== "string" || !ref)
    return "--ref needs an agent-pipeline ref";
  if (
    !/^[A-Za-z0-9._/-]+$/.test(ref) ||
    ref.includes("..") ||
    ref.includes("//") ||
    ref.startsWith("/") ||
    ref.startsWith("-") ||
    ref.endsWith("/") ||
    ref.endsWith(".lock")
  )
    return `--ref ${JSON.stringify(ref)} isn't a branch, tag or commit name`;
  return null;
}

/**
 * The runner's options from its arguments, or the same with `error`.
 * @param {string[]} argv
 */
export function parse_replay_args(argv) {
  const o = {
    dataset: /** @type {string | null} */ (null),
    label: /** @type {string | null} */ (null),
    ref: /** @type {string | null} */ (null),
    model: /** @type {string | null} */ (null),
    case: /** @type {string | null} */ (null),
    timeout_min: 60,
    dry_run: false,
    help: false,
  };
  /** @type {Record<string, string>} */
  const takes = {
    "--dataset": "dataset",
    "--label": "label",
    "--ref": "ref",
    "--model": "model",
    "--case": "case",
    "--timeout": "timeout",
  };
  const fail = (/** @type {string} */ msg) => ({
    ...o,
    error: `${msg}\n${REPLAY_USAGE}`,
  });
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") o.dry_run = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else {
      const eq = a.indexOf("=");
      const name = eq > 0 ? a.slice(0, eq) : a;
      const key = takes[name];
      if (!key) return fail(`unknown option ${a}`);
      const v = eq > 0 ? a.slice(eq + 1) : argv[++i];
      if (v === undefined || v === "" || (eq < 0 && v.startsWith("--")))
        return fail(`${name} needs a value`);
      if (key === "timeout") {
        const n = Number(v);
        if (!(n > 0 && n <= 24 * 60))
          return fail("--timeout takes minutes, 1 to 1440");
        o.timeout_min = n;
      } else /** @type {Record<string, any>} */ (o)[key] = v;
    }
  }
  if (o.help) return o;
  if (!o.dataset) return fail("--dataset is required");
  if (!o.label) return fail("--label is required");
  if (!LABEL_RE.test(o.label))
    return fail("--label takes letters, digits, '.', '_' and '-', up to 40");
  const bad_ref = ref_error(o.ref);
  if (bad_ref) return fail(bad_ref);
  if (o.model !== null && !MODEL_RE.test(o.model))
    return fail(`--model ${JSON.stringify(o.model)} isn't a model id`);
  return o;
}

/**
 * A case id as a branch segment: the dataset prefix dropped, and anything but letters, digits,
 * '.', '_' and '-' made '-': `replay-v1:stevehetzl/agent-console#45` →
 * `stevehetzl-agent-console-45`.
 * @param {string} id
 */
export function case_slug(id) {
  return String(id)
    .replace(/^[^:]*:/, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/^[-.]+|[-.]+$/g, "")
    .replace(/\.lock$/, "-lock");
}

/**
 * The sandbox branch a case is replayed on: `replay/<label>/<case slug>`.
 * @param {string} label
 * @param {string} id
 */
export function replay_branch(label, id) {
  return `replay/${label}/${case_slug(id)}`;
}

/**
 * The marker line on a replayed case's issue: `replay:<label>:<case id>`.
 * @param {string} label
 * @param {string} id
 */
export function replay_marker(label, id) {
  return `replay:${label}:${id}`;
}

const MARKER_RE =
  /^\s*`?replay:([A-Za-z0-9][A-Za-z0-9._-]{0,39}):([^\s`]+)`?\s*$/;

/**
 * The label and case id of a replayed case's issue, from its marker line (`replay_marker`, in a
 * code span or bare); the last one wins. Null when the body has none.
 * @param {string | null | undefined} body
 * @returns {{ label: string, case_id: string } | null}
 */
export function parse_marker(body) {
  let found = null;
  for (const line of String(body ?? "").split(/\r?\n/)) {
    const m = line.match(MARKER_RE);
    if (m) found = { label: m[1], case_id: m[2] };
  }
  return found;
}

/**
 * An issue's body without its marker lines, as the case's issue read before the replay: what
 * the judges see.
 * @param {string | null | undefined} body
 */
export function strip_marker(body) {
  return String(body ?? "")
    .split(/\r?\n/)
    .filter((line) => !MARKER_RE.test(line))
    .join("\n")
    .trimEnd();
}

/**
 * The replay columns of a sandbox `runs` or `work_items` row: its issue's marker as
 * `{ replay_label, case_id }`, or `{}` when the issue (or the PR's issue) has no marker.
 * @param {{ issue?: number | null, pr?: number | null }} row
 * @param {Map<number, { label: string, case_id: string }>} markers issue number → marker
 * @param {Map<number, number>} [issue_by_pr] for a row that names only its PR
 */
export function replay_fields(row, markers, issue_by_pr = new Map()) {
  const issue =
    row.issue ?? (row.pr ? issue_by_pr.get(Number(row.pr)) : null) ?? null;
  const m = issue ? markers.get(Number(issue)) : null;
  return m ? { replay_label: m.label, case_id: m.case_id } : {};
}

/**
 * Whether a replay PR's checks passed: the first CI run on its branch after it opened that
 * finished with a verdict (`success` → 1; `failure`, `timed_out` or `startup_failure` → 0;
 * a cancelled or skipped run is passed over). Null before there's one.
 * @param {Array<{ status?: string, conclusion?: string | null, created_at: string }>} ci_runs
 * @param {string} opened_at
 * @returns {0 | 1 | null}
 */
export function checks_passed(ci_runs, opened_at) {
  const opened = Date.parse(opened_at) - 60_000; // clock skew, as lib/signal.mjs
  const verdict = { success: 1, failure: 0, timed_out: 0, startup_failure: 0 };
  const done = (ci_runs || [])
    .filter(
      (r) =>
        r.status === "completed" &&
        Date.parse(r.created_at) >= opened &&
        r.conclusion in verdict,
    )
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  return done.length
    ? /** @type {0 | 1} */ (
        verdict[/** @type {keyof typeof verdict} */ (done[0].conclusion)]
      )
    : null;
}

/**
 * A case's totals over its runs: turns and duration summed over the runs that have them (null
 * when none do).
 * @param {Array<{ num_turns?: any, duration_ms?: any }>} runs
 */
export function case_totals(runs) {
  const sum = (/** @type {string} */ key) => {
    const values = runs
      .map((r) => /** @type {any} */ (r)[key])
      .filter((v) => v !== null && v !== undefined && v !== "")
      .map(Number)
      .filter(Number.isFinite);
    return values.length ? values.reduce((s, v) => s + v, 0) : null;
  };
  return { num_turns: sum("num_turns"), duration_ms: sum("duration_ms") };
}

/**
 * Each replayed case's outcome under each label, for `compare_labels`: the replay project's
 * `work_items` (one per case's PR, with `replay_label`, `case_id`, `checks`, `cost_usd`,
 * `num_turns`, `duration_ms`) and its `eval_results` at the judges' current versions. A case
 * replayed twice under one label (it shouldn't be) keeps its newest PR.
 * @param {Array<Record<string, any>>} work_items
 * @param {Array<Record<string, any>>} eval_results
 * @param {{ judges?: Array<Record<string, any>> }} [opts]
 * @returns {Record<string, ReplayOutcome[]>} label → outcomes
 */
export function case_outcomes(work_items, eval_results, { judges = JUDGES } = {}) {
  const key = (/** @type {any} */ label, /** @type {any} */ id) =>
    `${label}\n${id}`;
  const verdicts = new Map();
  for (const r of current_results(eval_results, judges)) {
    if (!r.replay_label || !r.case_id) continue;
    const k = key(r.replay_label, r.case_id);
    if (!verdicts.has(k)) verdicts.set(k, {});
    verdicts.get(k)[r.judge] = is_set(r.passed) ? r.passed : null;
  }
  const num = (/** @type {any} */ v) =>
    v === null || v === undefined || v === "" || !Number.isFinite(Number(v))
      ? null
      : Number(v);
  const newest = new Map();
  for (const w of work_items) {
    if (!w.replay_label || !w.case_id) continue;
    const k = key(w.replay_label, w.case_id);
    const had = newest.get(k);
    if (!had || Number(w.pr) > Number(had.pr)) newest.set(k, w);
  }
  /** @type {Record<string, ReplayOutcome[]>} */
  const out = {};
  for (const [k, w] of [...newest].sort(([a], [b]) => (a < b ? -1 : 1))) {
    (out[w.replay_label] ??= []).push({
      case_id: w.case_id,
      judges: Object.fromEntries(
        judges.map((j) => [j.judge, verdicts.get(k)?.[j.judge] ?? null]),
      ),
      checks: is_set(num(w.checks)) ? /** @type {0 | 1} */ (num(w.checks)) : null,
      cost_usd: num(w.cost_usd),
      duration_ms: num(w.duration_ms),
      num_turns: num(w.num_turns),
    });
  }
  return out;
}

// ---- The comparison page's rules (#107): `/evals/replay` ----

/**
 * Whether a label's name makes it a baseline: a replay of the pipeline as released, named `v1`
 * or starting `v1` and a separator (`v1-2026-12-01`, `v1.2`). A label under any other name is a
 * baseline once marked (`baseline_marks`, #289).
 * @param {string} label
 */
export function is_baseline(label) {
  return /^v1(?:[._-]|$)/i.test(String(label ?? ""));
}

/**
 * @typedef {object} ReplayLabel
 * @property {string} label
 * @property {number} cases
 * @property {boolean} baseline named `v1…` (`is_baseline`) or marked (`baseline_marks`)
 * @property {number} [at] when it was replayed (ms); only when there are marks
 * @property {number} [since] when it became a baseline (ms): when marked, else when replayed;
 *   only when there are marks
 */

/**
 * The labels replayed, newest first: by the newest PR any of its cases opened (`pr_opened_at`,
 * then the PR number), each with how many cases it has. From the replay project's `work_items`.
 * @param {Array<Record<string, any>>} work_items
 * @param {Map<string, number>} [marks] the labels marked as baselines (`baseline_marks`)
 * @returns {ReplayLabel[]}
 */
export function replay_labels(work_items, marks = new Map()) {
  /** @type {Map<string, { cases: Set<string>, at: number, pr: number }>} */
  const by = new Map();
  for (const w of work_items) {
    if (!w.replay_label || !w.case_id) continue;
    const had = by.get(w.replay_label) ?? { cases: new Set(), at: -Infinity, pr: 0 };
    had.cases.add(w.case_id);
    const at = parse_db_date(w.pr_opened_at);
    if (Number.isFinite(at) && at > had.at) had.at = at;
    if (Number(w.pr) > had.pr) had.pr = Number(w.pr);
    by.set(w.replay_label, had);
  }
  return [...by]
    .sort(
      ([la, a], [lb, b]) =>
        (a.at === b.at ? 0 : b.at > a.at ? 1 : -1) ||
        b.pr - a.pr ||
        (la < lb ? -1 : la > lb ? 1 : 0),
    )
    .map(([label, x]) => {
      const marked_at = marks.get(label);
      return {
        label,
        cases: x.cases.size,
        baseline: is_baseline(label) || marks.has(label),
        // without marks the list's order says all of this
        ...(marks.size
          ? { at: x.at, since: Number.isFinite(marked_at) ? marked_at : x.at }
          : {}),
      };
    });
}

/**
 * The newest baseline replayed before a label (#212): after it in the newest-first list. A
 * marked label (#289) counts as newest from when it was marked, so the next replay compares with
 * it even if a `v1…` label was replayed after it; a label replayed before that mark still takes
 * a baseline there was then, when there is one. Null for an unknown label or one with no
 * baseline before it.
 * @param {Array<{ label: string, baseline: boolean, at?: number, since?: number }>} labels newest
 *   first (`replay_labels`)
 * @param {string | null | undefined} label
 * @returns {string | null}
 */
export function baseline_before(labels, label) {
  const i = labels.findIndex((x) => x.label === label);
  if (i < 0) return null;
  const older = labels.slice(i + 1).filter((x) => x.baseline);
  const at = labels[i].at ?? Infinity;
  const then = older.filter((x) => !((x.since ?? -Infinity) > at));
  // without `since` (no marks) the first stays: the list is newest first
  const newest = (then.length ? then : older).reduce(
    (best, x) => (!best || (x.since ?? 0) > (best.since ?? 0) ? x : best),
    /** @type {(typeof older)[number] | null} */ (null),
  );
  return newest?.label ?? null;
}

/**
 * The two labels the page compares: `a` the baseline, `b` the candidate. Asked-for labels that
 * exist win; otherwise `b` is the newest label (other than an asked-for `a`) and `a` the newest
 * baseline before it (`baseline_before`, #212), else the next label older than `b`, else the
 * newest other label. Null where there's none (one label: `a` null).
 * @param {Array<{ label: string, baseline: boolean }>} labels newest first (`replay_labels`)
 * @param {{ a?: string | null, b?: string | null }} [asked]
 * @returns {{ a: string | null, b: string | null }}
 */
export function default_labels(labels, asked = {}) {
  const known = (/** @type {any} */ l) =>
    typeof l === "string" && labels.some((x) => x.label === l) ? l : null;
  const ka = known(asked.a);
  const b = known(asked.b) ?? labels.find((x) => x.label !== ka)?.label ?? null;
  const at = labels.findIndex((x) => x.label === b);
  const a =
    ka ??
    baseline_before(labels, b) ??
    (at >= 0 ? labels[at + 1]?.label : undefined) ??
    labels.find((x) => x.label !== b)?.label ??
    null;
  return { a, b };
}

/**
 * A label's "against" link on a project's Replays tab (#212): the label against the newest
 * baseline before it (`baseline_before`). A label with none: a baseline gets no link (the
 * oldest baseline has nothing to be compared against), any other label opens alone (`a` null).
 * @param {Array<{ label: string, baseline: boolean }>} labels newest first (`replay_labels`)
 * @param {string} label
 * @returns {{ a: string | null, b: string } | null}
 */
export function against_pair(labels, label) {
  const own = labels.find((x) => x.label === label);
  if (!own) return null;
  const a = baseline_before(labels, label);
  if (!a && own.baseline) return null;
  return { a, b: label };
}

/**
 * Each case's reference PR and title, from its `eval_cases` row (the JSON `expected` and
 * `input` `case_row` writes): case id → `{ repo, pr, title, issue }` (null where unreadable).
 * @param {Array<Record<string, any>>} rows
 * @returns {Map<string, { repo: string | null, pr: number | null, issue: number | null, title: string | null }>}
 */
export function case_refs(rows) {
  const json = (/** @type {any} */ s) => {
    try {
      const v = JSON.parse(s);
      return v && typeof v === "object" ? v : {};
    } catch {
      return {};
    }
  };
  const out = new Map();
  for (const row of rows) {
    if (!row.case_id) continue;
    const expected = json(row.expected);
    const input = json(row.input);
    const pr = Number(expected.pr);
    const issue = Number(input.issue);
    const repo = String(expected.repo ?? input.repo ?? "");
    out.set(String(row.case_id), {
      repo: /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ? repo : null,
      pr: Number.isInteger(pr) && pr > 0 ? pr : null,
      issue: Number.isInteger(issue) && issue > 0 ? issue : null,
      title: typeof input.title === "string" && input.title ? input.title : null,
    });
  }
  return out;
}

/**
 * Each label's replay PR per case (in `SANDBOX_REPO`): label → case id → PR number, the newest
 * where a case was replayed twice, as `case_outcomes` keeps.
 * @param {Array<Record<string, any>>} work_items
 * @returns {Map<string, Map<string, number>>}
 */
export function replay_prs(work_items) {
  const out = new Map();
  for (const w of work_items) {
    const pr = Number(w.pr);
    if (!w.replay_label || !w.case_id || !(pr > 0)) continue;
    if (!out.has(w.replay_label)) out.set(w.replay_label, new Map());
    const m = out.get(w.replay_label);
    if ((m.get(w.case_id) ?? 0) < pr) m.set(w.case_id, pr);
  }
  return out;
}

// ---- A project's Replays tab (#206): `/evals/<project>/replays` ----

/**
 * The source repo of a case: its `eval_cases` row's repo (`case_refs`), else the one in its id
 * (`replay-v1:<repo>#<issue>`), else null.
 * @param {string} id
 * @param {Map<string, { repo: string | null }>} refs
 */
function case_repo(id, refs) {
  const repo = refs.get(id)?.repo;
  if (repo) return repo;
  const m = /^[^:]+:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#\d+$/.exec(String(id ?? ""));
  return m ? m[1] : null;
}

/**
 * Whether a case comes from a repo: a test of case ids (`case_repo`, repos compared without case;
 * no repo: none does).
 * @param {Array<Record<string, any>>} cases every `eval_cases` row
 * @param {string | null | undefined} repo
 * @returns {(id: any) => boolean}
 */
function from_repo(cases, repo) {
  const want = String(repo ?? "").toLowerCase();
  const refs = case_refs(cases);
  // (#375) A removed project's cases aren't those of a new repo of the same name
  const retired = new Set(
    cases.filter((c) => is_retired_slug(c.project)).map((c) => String(c.case_id)),
  );
  return (id) =>
    !!want &&
    !retired.has(String(id ?? "")) &&
    (case_repo(String(id ?? ""), refs) ?? "").toLowerCase() === want;
}

/**
 * The rows (the replay project's `work_items` or `eval_results`) of the cases whose source is a
 * repo, so the comparison under a project counts only its cases (#212), as its Replays tab does.
 * @template {Record<string, any>} T
 * @param {T[]} rows
 * @param {Array<Record<string, any>>} cases every `eval_cases` row
 * @param {string} repo the project's repo
 * @returns {T[]}
 */
export function rows_of_repo(rows, cases, repo) {
  const mine = from_repo(cases, repo);
  return rows.filter((r) => r.case_id && mine(r.case_id));
}

/**
 * The replays of one project's cases: the cases whose source is its repo (from every
 * `eval_cases` row; repos compared without case), each dataset with how many of them it has,
 * and the labels (newest first, as `replay_labels`) that replayed at least one, with how many
 * of the project's cases each has beside all its cases. `compare` is the pair the comparison
 * page should open on, picked among these labels as `default_labels` does (null: none).
 * @param {Array<Record<string, any>>} work_items the replay project's
 * @param {Array<Record<string, any>>} cases every `eval_cases` row
 * @param {string} repo the project's repo
 * @param {Map<string, number>} [marks] the labels marked as baselines (`baseline_marks`)
 * @returns {{
 *   cases: number,
 *   datasets: Array<{ dataset: string, cases: number }>,
 *   labels: Array<ReplayLabel & { total: number }>,
 *   compare: { a: string | null, b: string | null } | null
 * }}
 */
export function project_replays(work_items, cases, repo, marks = new Map()) {
  const mine = from_repo(cases, repo);

  /** @type {Map<string, Set<string>>} */
  const by_dataset = new Map();
  for (const row of cases) {
    if (!row.case_id || !mine(row.case_id)) continue;
    const ds = String(row.dataset || "") || "(none)";
    if (!by_dataset.has(ds)) by_dataset.set(ds, new Set());
    by_dataset.get(ds)?.add(String(row.case_id));
  }
  const datasets = [...by_dataset]
    .map(([dataset, ids]) => ({ dataset, cases: ids.size }))
    .sort((x, y) => (x.dataset < y.dataset ? -1 : x.dataset > y.dataset ? 1 : 0));

  /** @type {Map<string, Set<string>>} */
  const own = new Map();
  for (const w of work_items) {
    if (!w.replay_label || !w.case_id || !mine(w.case_id)) continue;
    if (!own.has(w.replay_label)) own.set(w.replay_label, new Set());
    own.get(w.replay_label)?.add(String(w.case_id));
  }
  const labels = replay_labels(work_items, marks)
    .filter((l) => own.has(l.label))
    .map((l) => ({
      ...l,
      cases: own.get(l.label)?.size ?? 0,
      total: l.cases,
    }));
  return {
    cases: datasets.reduce((n, d) => n + d.cases, 0),
    datasets,
    labels,
    compare: labels.length ? default_labels(labels) : null,
  };
}

/**
 * The comparison page's URL for a pair of labels, each left out when null: under a project
 * (#212) `/evals/<project>/replays/compare?a=…&b=…`, so the page keeps the project it was
 * opened from; without one `/evals/replay?a=…&b=…`.
 * @param {{ a?: string | null, b?: string | null }} [pair]
 * @param {string | null} [project] the project's slug
 */
export function replay_href(pair = {}, project = null) {
  const q = [];
  if (pair.a) q.push(`a=${encodeURIComponent(pair.a)}`);
  if (pair.b) q.push(`b=${encodeURIComponent(pair.b)}`);
  const path = project
    ? `/evals/${encodeURIComponent(project)}/replays/compare`
    : "/evals/replay";
  return q.length ? `${path}?${q.join("&")}` : path;
}

// ---- Baseline marks (#289): the `replays` table, one row per label ----

/** A commit in a label's `commits` for cases run before commits were recorded. */
export const UNKNOWN_COMMIT = "unknown";

/** In a label's `models` for cases run without `--model`. */
export const NO_MODEL = "none";

const words = (/** @type {any} */ s) => String(s ?? "").split(/\s+/).filter(Boolean);

/**
 * What the `replays` rows say of one label (one row; should there be two, they're read as one):
 * the agent-pipeline commits its cases ran under (`UNKNOWN_COMMIT` for some before they were
 * recorded; none: an older replay), the `--model` values they ran with (`NO_MODEL` without one),
 * its datasets, and the row to write to.
 * @param {Array<Record<string, any>>} rows
 * @param {string} label
 */
export function replay_record(rows, label) {
  const mine = rows.filter((r) => r.label === label);
  return {
    row: mine[0] ?? null,
    commits: [...new Set(mine.flatMap((r) => words(r.commits)))],
    models: [...new Set(mine.flatMap((r) => words(r.models)))],
    datasets: [...new Set(mine.flatMap((r) => words(r.dataset)))],
  };
}

/**
 * The labels marked as baselines (`baseline` 1) with when each was marked (ms; NaN unknown).
 * A mark is taken back by setting its row's `baseline` to 0.
 * @param {Array<Record<string, any>>} rows the `replays` table's
 * @returns {Map<string, number>}
 */
export function baseline_marks(rows) {
  const out = new Map();
  for (const r of rows) {
    if (!r.label || Number(r.baseline) !== 1) continue;
    const at = parse_db_date(r.marked_at);
    const had = out.get(r.label);
    if (had === undefined || !(had >= at)) out.set(r.label, at);
  }
  return out;
}

/**
 * The write that records the commit and `--model` a label's case is running under: a new row, or
 * the label's row with them added to those it had. `earlier`: the label already had case branches
 * when this run started, so with no commit recorded, those ran under an unknown one.
 * @param {Array<Record<string, any>>} rows the `replays` table's
 * @param {{ label: string, dataset: string, ref: string, commit: string, model?: string | null,
 *   earlier?: boolean }} run
 * @returns {{ insert: Record<string, any> } | { update: Record<string, any> }}
 */
export function commit_record(
  rows,
  { label, dataset, ref, commit, model = null, earlier = false },
) {
  const had = replay_record(rows, label);
  const commits = new Set(had.commits);
  if (!commits.size && earlier) commits.add(UNKNOWN_COMMIT);
  commits.add(commit);
  const fields = {
    ref,
    commits: [...commits].join(" "),
    models: [...new Set([...had.models, model ?? NO_MODEL])].join(" "),
    dataset: [...new Set([...had.datasets, dataset])].join(" "),
  };
  return had.row
    ? { update: { _id: had.row._id, ...fields } }
    : { insert: { label, ...fields } };
}

/**
 * What to say when no write of what a replay ran under got through, or null when the label's row
 * lists its commit and `--model` already. A row with others is incomplete, and `check_mark` can't
 * tell, so the label mustn't be marked.
 * @param {string} label
 * @param {string} commit
 * @param {{ commits: string[], models: string[] } | null} listed the row's, when last read; null:
 *   never read
 * @param {string | null} [model] the run's `--model`
 */
export function unrecorded_warning(label, commit, listed, model = null) {
  if (listed?.commits.includes(commit) && listed.models.includes(model ?? NO_MODEL))
    return null;
  const with_model = model ? ` with --model ${model}` : "";
  const failed = `${label}'s run under ${commit}${with_model} isn't recorded`;
  // with no row, nothing can check the model
  const unchecked = model
    ? ", which can't check the model: don't mark it unless v1 runs that model"
    : "";
  if (listed === null)
    return `${failed}: if replays already has a row for it, that record is incomplete, so don't mark it; else replay:baseline will need --without-commit${unchecked}`;
  if (listed.commits.length)
    return `${failed}, so its record in replays is incomplete: don't mark it as a baseline`;
  return `${failed}, so replay:baseline will need --without-commit${unchecked}`;
}

export const BASELINE_USAGE = `usage: npm run replay:baseline -- --label <label> [--without-commit] [--allow-model]
                                [--dry-run]

Marks a replay label as a baseline, as a label named v1… is one. It needs a finished PR for
every case of its dataset, the agent-pipeline commit it ran under to be the one v1 points to, and
no --model.

  --label           the replay label
  --without-commit  mark a label with no recorded commit (an older replay) anyway
  --allow-model     mark a label replayed with --model (the repos' callers set that model now)
  --dry-run         run the checks and write nothing`;

/**
 * `replay:baseline`'s arguments, or the same with `error`.
 * @param {string[]} argv
 */
export function parse_baseline_args(argv) {
  const o = {
    label: /** @type {string | null} */ (null),
    without_commit: false,
    allow_model: false,
    dry_run: false,
    help: false,
  };
  const fail = (/** @type {string} */ msg) => ({
    ...o,
    error: `${msg}\n${BASELINE_USAGE}`,
  });
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") o.dry_run = true;
    else if (a === "--without-commit") o.without_commit = true;
    else if (a === "--allow-model") o.allow_model = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else if (a === "--label" || a.startsWith("--label=")) {
      const v = a === "--label" ? argv[++i] : a.slice("--label=".length);
      if (!v || v.startsWith("--")) return fail("--label needs a value");
      o.label = v;
    } else return fail(`unknown option ${a}`);
  }
  if (!o.help && !o.label) return fail("--label is required");
  return o;
}

/**
 * Whether a label may be marked as a baseline, and why not: it must be a replayed label with a
 * finished PR for every case of its datasets, run wholly under the commit `v1` points to and
 * without `--model`. `without_commit` allows cases with no recorded commit, never a recorded one
 * that differs; `allow_model` a `--model`, never more than one value.
 * @param {object} input
 * @param {string} input.label
 * @param {Array<Record<string, any>>} input.work_items the replay project's
 * @param {Array<Record<string, any>>} input.cases every `eval_cases` row
 * @param {Array<Record<string, any>>} input.records the `replays` table's rows
 * @param {string | null} input.v1 the commit `v1` points to, null if it can't be read
 * @param {boolean} [input.without_commit]
 * @param {boolean} [input.allow_model]
 * @returns {{ error: string } |
 *   { cases: number, datasets: string[], commit: string | null, model: string | null }}
 */
export function check_mark({
  label,
  work_items,
  cases,
  records,
  v1,
  without_commit = false,
  allow_model = false,
}) {
  const record = replay_record(records, label);
  /** @type {Map<string, Record<string, any>>} case id → its newest PR's row, as `case_outcomes` */
  const newest = new Map();
  for (const w of work_items) {
    if (w.replay_label !== label || !w.case_id) continue;
    const had = newest.get(w.case_id);
    if (!had || Number(w.pr) > Number(had.pr)) newest.set(w.case_id, w);
  }
  if (!newest.size) {
    if (record.row)
      return { error: `${label} has no collected results yet: run the collect, then mark it` };
    const known = replay_labels(work_items).map((l) => l.label);
    return {
      error: `no replay labelled ${label}${known.length ? ` (there are: ${known.join(", ")})` : ""}`,
    };
  }

  const datasets = [
    ...new Set([
      ...record.datasets,
      ...cases.filter((c) => newest.has(String(c.case_id))).map((c) => String(c.dataset)),
    ]),
  ].sort();
  const expected = [
    ...new Set(
      cases
        .filter((c) => c.case_id && datasets.includes(String(c.dataset)))
        .map((c) => String(c.case_id)),
    ),
  ];
  if (!expected.length)
    return { error: `can't tell ${label}'s dataset: none of its cases are in eval_cases` };
  const missing = expected.filter((id) => !newest.has(id)).sort();
  if (missing.length)
    return {
      error: `${label} is missing ${missing.length} case(s) of ${datasets.join(", ")}: ${missing.join(", ")}`,
    };
  const open = [...newest]
    .filter(([, w]) => w.outcome === "open")
    .map(([id]) => id)
    .sort();
  if (open.length)
    return {
      error: `${label} isn't finished, ${open.length} case(s) still have an open PR: ${open.join(", ")}`,
    };

  const commits = record.commits.filter((c) => c !== UNKNOWN_COMMIT);
  const unknown = !commits.length || commits.length < record.commits.length;
  const short = (/** @type {string} */ c) => c.slice(0, 12);
  if (commits.length > 1)
    return {
      error: `${label} ran under more than one agent-pipeline commit (${commits.map(short).join(", ")})`,
    };
  if (commits.length) {
    if (!v1) return { error: "can't read the commit v1 points to" };
    if (commits[0] !== v1)
      return {
        error: `${label} ran under agent-pipeline ${short(commits[0])}, but v1 is ${short(v1)}`,
      };
  }
  if (record.models.length > 1)
    return {
      error: `${label} ran with more than one --model (${record.models.join(", ")})`,
    };
  const model = record.models.find((m) => m !== NO_MODEL) ?? null;
  if (model && !allow_model)
    return {
      error: `${label} ran with --model ${model}, which v1 may not run; if the repos' callers set that model now, add --allow-model`,
    };
  if (unknown && !without_commit)
    return {
      error: `${label} has ${commits.length ? "cases with " : ""}no recorded commit, so it can't be checked against v1; if you know it ran what v1 is, add --without-commit`,
    };
  return { cases: newest.size, datasets, commit: commits[0] ?? null, model };
}

/**
 * The write that marks a label: its row (or a new one) with `baseline` 1 and when.
 * @param {Array<Record<string, any>>} rows the `replays` table's
 * @param {{ label: string, datasets: string[], marked_at: string }} mark
 * @returns {{ insert: Record<string, any> } | { update: Record<string, any> }}
 */
export function mark_record(rows, { label, datasets, marked_at }) {
  const had = replay_record(rows, label);
  return had.row
    ? { update: { _id: had.row._id, baseline: 1, marked_at } }
    : { insert: { label, dataset: datasets.join(" "), baseline: 1, marked_at } };
}

/**
 * @typedef {object} ReplayCase
 * @property {string} case_id
 * @property {string} repo the source repo
 * @property {number} issue the source issue
 * @property {string} title
 * @property {string} body
 * @property {string} base_sha
 */

/**
 * A case's replay input from its `eval_cases` row (the JSON `input` `case_row` writes), or
 * `{ case_id, error }` when it can't be replayed.
 * @param {Record<string, any>} row
 * @returns {ReplayCase | { case_id: string, error: string }}
 */
export function read_case(row) {
  const case_id = String(row.case_id ?? "");
  let input;
  try {
    input = JSON.parse(row.input);
  } catch {
    return { case_id, error: "its input isn't JSON" };
  }
  const repo = String(input?.repo ?? "");
  const issue = Number(input?.issue);
  const base_sha = String(input?.base_sha ?? "");
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo))
    return { case_id, error: "no source repo" };
  if (repo.toLowerCase() === SANDBOX_REPO)
    return { case_id, error: "its source is the sandbox" };
  if (!Number.isInteger(issue) || issue < 1)
    return { case_id, error: "no issue number" };
  // the full sha: GitHub fetches a commit by its whole id only
  if (!/^[0-9a-f]{40}$/i.test(base_sha))
    return { case_id, error: "no base commit" };
  return {
    case_id,
    repo,
    issue,
    title: String(input.title ?? ""),
    body: String(input.body ?? ""),
    base_sha,
  };
}

/**
 * The issue a case opens in the sandbox: its title, and its body ending with the marker line.
 * The marker is a code span, so the case id's `owner/name#N` doesn't link to (and leave a
 * mention on) the source issue.
 * @param {ReplayCase} c
 * @param {string} label
 */
export function replay_issue(c, label) {
  const body = c.body.trimEnd();
  return {
    title: c.title || `Replay ${c.case_id}`,
    body: `${body}${body ? "\n\n" : ""}\`${replay_marker(label, c.case_id)}\``,
  };
}

/**
 * The fresh commit's message; no `owner/name#N`, so it doesn't mention the source issue.
 * @param {ReplayCase} c
 * @param {string} label
 */
export function replay_commit_message(c, label) {
  return (
    `Replay ${label}: ${c.repo} issue ${c.issue} at ${c.base_sha.slice(0, 12)}\n\n` +
    "The source tree at its base commit, without its workflows and .env files, with the " +
    "sandbox's workflows (their agent-pipeline callers on the candidate ref). No history."
  );
}

/**
 * The source tree's paths a replay leaves out: its workflows (the sandbox's own run instead)
 * and every `.env*` file.
 * @param {string[]} paths
 */
export function dropped_paths(paths) {
  return paths.filter((p) => {
    const base = p.split("/").pop() ?? "";
    return p.startsWith(".github/workflows/") || base.startsWith(".env");
  });
}

const indent_of = (/** @type {string} */ line) =>
  (line.match(/^ */) ?? [""])[0].length;
const is_blank = (/** @type {string} */ line) => /^\s*(#.*)?$/.test(line);
const INPUTS_RE = /^\s*inputs:\s*(#.*)?$/;

/**
 * Whether a reusable workflow's `on: workflow_call: inputs:` declares `name` (read line by line,
 * enough for a workflow's block style).
 * @param {string} text
 * @param {string} name
 */
export function declares_input(text, name) {
  const lines = String(text).split("\n");
  const at = lines.findIndex((l) => /^\s*workflow_call:\s*(#.*)?$/.test(l));
  if (at < 0) return false;
  const call_indent = indent_of(lines[at]);
  let inputs_indent = -1;
  let key_indent = -1;
  for (let i = at + 1; i < lines.length; i++) {
    const line = lines[i];
    if (is_blank(line)) continue;
    const ind = indent_of(line);
    if (ind <= call_indent) return false;
    if (inputs_indent >= 0 && ind <= inputs_indent) {
      inputs_indent = -1;
      key_indent = -1;
    }
    if (inputs_indent < 0) {
      if (INPUTS_RE.test(line)) inputs_indent = ind;
      continue;
    }
    if (key_indent < 0) key_indent = ind;
    if (ind === key_indent) {
      const m = line.match(/^\s*["']?([A-Za-z0-9_-]+)["']?\s*:/);
      if (m && m[1] === name) return true;
    }
  }
  return false;
}

const USES_RE =
  /^(\s*)(-\s+)?uses:\s*(["']?)stevehetzl\/agent-pipeline\/([^@\s"']+)@([^\s"'#]+)\3(\s+#.*)?\s*$/;

/**
 * @typedef {object} CallerChange
 * @property {string} path the reusable workflow (or action) in agent-pipeline
 * @property {string} from its ref before
 * @property {string} to the candidate ref
 * @property {'replaced' | 'added' | 'not taken' | 'unchanged' | null} model what happened to the
 *   job's `model:` input (null: no `--model`, or a step's action)
 */

/**
 * A caller workflow with every `stevehetzl/agent-pipeline/...@<ref>` on the candidate `ref`
 * and, given a `model`, each calling job's `model:` input set (replaced, or added under its
 * `with:`) where `takes_model(path)` says that reusable workflow declares one. Line by line:
 * the rest of the file is kept as it was.
 *
 * @param {string} text
 * @param {{ ref: string, model?: string | null, takes_model?: (path: string) => boolean }} opts
 * @returns {{ text: string, callers: CallerChange[] }}
 */
export function rewrite_callers(
  text,
  { ref, model = null, takes_model = () => false },
) {
  const lines = String(text).split("\n");
  /** @type {string[]} */
  const out = [];
  /** @type {CallerChange[]} */
  const callers = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(USES_RE);
    if (!m) {
      out.push(lines[i]);
      continue;
    }
    const [, ind, dash = "", q, path, from, comment = ""] = m;
    out.push(
      `${ind}${dash}uses: ${q}${PIPELINE_REPO}/${path}@${ref}${q}${comment}`,
    );
    /** @type {CallerChange} */
    const caller = { path, from, to: ref, model: null };
    callers.push(caller);
    if (model === null || dash) continue; // a step's action takes no job inputs
    if (!takes_model(path)) {
      caller.model = "not taken";
      continue;
    }
    const job = set_job_input(lines, i, ind, "model", `'${model}'`);
    out.push(...job.body);
    caller.model = job.how;
    i = job.end - 1;
  }
  return { text: out.join("\n"), callers };
}

/**
 * The job whose `uses:` is line `i` (at indent `ind`) with its input `name` set to `value`:
 * replaced, or added under its `with:` (made if it has none); an inline `with: {...}` is left
 * alone. Returns the job's lines after `uses:`, the index of the line after the job, and how.
 *
 * @param {string[]} lines
 * @param {number} i
 * @param {string} ind
 * @param {string} name an input name ([A-Za-z0-9_-])
 * @param {string} value as written in YAML
 * @returns {{ body: string[], end: number, how: 'replaced' | 'added' | 'unchanged' }}
 */
function set_job_input(lines, i, ind, name, value) {
  // The job's other keys sit at the indent of `uses:`: find where it ends and its `with:`
  const k = ind.length;
  let end = i + 1;
  let with_at = -1;
  for (; end < lines.length; end++) {
    if (is_blank(lines[end])) continue;
    const li = indent_of(lines[end]);
    if (li < k) break;
    if (li === k && /^\s*with:/.test(lines[end])) with_at = end;
  }
  while (end > i + 1 && is_blank(lines[end - 1])) end--;
  if (with_at < 0)
    return {
      body: [...lines.slice(i + 1, end), `${ind}with:`, `${ind}  ${name}: ${value}`],
      end,
      how: "added",
    };
  if (!/^\s*with:\s*(#.*)?$/.test(lines[with_at]))
    return { body: lines.slice(i + 1, end), end, how: "unchanged" };
  const key = new RegExp(`^\\s*${name}\\s*:`);
  let child = -1;
  let at = -1;
  for (let j = with_at + 1; j < end; j++) {
    if (is_blank(lines[j])) continue;
    const li = indent_of(lines[j]);
    if (li <= k) break;
    if (child < 0) child = li;
    if (li === child && key.test(lines[j])) at = j;
  }
  const line = `${" ".repeat(child < 0 ? k + 2 : child)}${name}: ${value}`;
  if (at < 0)
    return {
      body: [...lines.slice(i + 1, with_at + 1), line, ...lines.slice(with_at + 1, end)],
      end,
      how: "added",
    };
  return {
    body: [...lines.slice(i + 1, at), line, ...lines.slice(at + 1, end)],
    end,
    how: "replaced",
  };
}

/**
 * A caller workflow with each agent-pipeline calling job's input `name` set to `value` where
 * `takes(path)` says that reusable workflow declares it (steps' actions are left alone). The
 * runner sets `default_branch` to the case's branch, since implement checks out
 * `default_branch` and opens its PR against it (#198).
 *
 * @param {string} text
 * @param {string} name
 * @param {string} value as written in YAML
 * @param {(path: string) => boolean} [takes]
 */
export function set_caller_input(text, name, value, takes = () => true) {
  const lines = String(text).split("\n");
  /** @type {string[]} */
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i]);
    const m = lines[i].match(USES_RE);
    if (!m || m[2] || !takes(m[4])) continue;
    const job = set_job_input(lines, i, m[1], name, value);
    out.push(...job.body);
    i = job.end - 1;
  }
  return out.join("\n");
}

/**
 * A caller workflow with the one-line input `name` taken out of each agent-pipeline calling
 * job's `with:` (and `with:` itself if that left it empty). The runner removes `model:` when a
 * replay has no `--model`, since the sandbox's `main` keeps what the last replay wrote (#200).
 *
 * @param {string} text
 * @param {string} name an input name ([A-Za-z0-9_-])
 */
export function remove_caller_input(text, name) {
  const lines = String(text).split("\n");
  const key = new RegExp(`^\\s*${name}\\s*:\\s*[^\\s|>]`);
  /** @type {string[]} */
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i]);
    const m = lines[i].match(USES_RE);
    if (!m || m[2]) continue;
    const k = m[1].length;
    let end = i + 1;
    let with_at = -1;
    for (; end < lines.length; end++) {
      if (is_blank(lines[end])) continue;
      const li = indent_of(lines[end]);
      if (li < k) break;
      if (li === k && /^\s*with:\s*(#.*)?$/.test(lines[end])) with_at = end;
    }
    if (with_at < 0) continue;
    let child = -1;
    let at = -1;
    let kids = 0;
    for (let j = with_at + 1; j < end; j++) {
      if (is_blank(lines[j])) continue;
      const li = indent_of(lines[j]);
      if (li <= k) break;
      if (child < 0) child = li;
      if (li === child) {
        kids++;
        if (key.test(lines[j])) at = j;
      }
    }
    if (at < 0) continue;
    const drop = kids === 1 ? [with_at, at] : [at];
    for (let j = i + 1; j < end; j++) if (!drop.includes(j)) out.push(lines[j]);
    i = end - 1;
  }
  return out.join("\n");
}

/**
 * The PR an implement run opened for a sandbox issue: the newest whose body closes it.
 * @param {Array<{ number: number, body?: string | null }>} prs
 * @param {number} issue
 */
export function pr_for_issue(prs, issue) {
  const re = new RegExp(
    `\\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\\s+#${Number(issue)}(?!\\d)`,
    "i",
  );
  return (
    [...prs]
      .sort((a, b) => b.number - a.number)
      .find((p) => re.test(p.body ?? "")) ?? null
  );
}

/**
 * The review's verdict from a PR's labels: `review-changes`, `review-ok`, or null.
 * @param {Array<string | { name: string }>} [labels]
 */
export function review_verdict(labels = []) {
  const names = labels.map((l) => (typeof l === "string" ? l : l?.name));
  if (names.includes("review-changes")) return "review-changes";
  if (names.includes("review-ok")) return "review-ok";
  return null;
}

/**
 * The line a replayed case prints.
 * @param {{ case_id: string, issue?: number | null, implement?: string | null, pr?: number | null, review?: string | null, minutes?: number | null, error?: string | null, skipped?: string | null }} r
 */
export function case_line(r) {
  if (r.error) return `${r.case_id}  failed: ${r.error}`;
  if (r.skipped) return `${r.case_id}  skipped: ${r.skipped}`;
  const parts = [r.case_id];
  if (r.issue) parts.push(`issue #${r.issue}`);
  parts.push(`implement ${r.implement ?? "?"}`);
  parts.push(r.pr ? `PR #${r.pr}` : "no PR");
  if (r.pr) parts.push(`review ${r.review ?? "?"}`);
  if (typeof r.minutes === "number" && Number.isFinite(r.minutes))
    parts.push(`${Math.round(r.minutes)} min`);
  return parts.join("  ");
}

// ---- The report (#203): `npm run replay:report` prints two labels' comparison as Markdown ----

/**
 * The word for what a case lost (`compare_labels`' `lost`): a judge's label, or `checks`.
 * @param {string} key
 * @param {Array<Record<string, any>>} [judges]
 */
export function lost_word(key, judges = JUDGES) {
  if (key === "checks") return "checks";
  return judges.find((j) => j.judge === key)?.label ?? key;
}

export const REPORT_USAGE = `usage: npm run replay:report -- [--a <label>] [--b <label>] [--json]

Compares two replay labels (by default the newest against the newest baseline before it: a
label named v1… or marked with replay:baseline) and prints the comparison as Markdown, or as
JSON with --json.`;

/**
 * The report's arguments: `--a`, `--b`, `--json`, `--help`.
 * @param {string[]} argv
 * @returns {{ a: string | null, b: string | null, json: boolean, help: boolean, error?: string }}
 */
export function parse_report_args(argv) {
  /** @type {{ a: string | null, b: string | null, json: boolean, help: boolean }} */
  const out = { a: null, b: null, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") out.json = true;
    else if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--a" || arg === "--b") {
      const v = argv[i + 1];
      if (!v || v.startsWith("--"))
        return { ...out, error: `${arg} needs a label` };
      out[arg === "--a" ? "a" : "b"] = v;
      i++;
    } else return { ...out, error: `unknown argument: ${arg}` };
  }
  return out;
}

/** @typedef {"a" | "b"} Side */

/**
 * The comparison the report prints, as plain data (`--json` prints it as is): the labels
 * (`replay_labels`) and the two picked (`default_labels`; an asked-for label that doesn't exist
 * is named in `unknown`), each one's summary (`compare_labels`), the cases that got worse with
 * what they lost and their PRs (reference: `case_refs`; A's and B's in `SANDBOX_REPO`:
 * `replay_prs`), and the cases missing from either label: every case of the datasets the two
 * labels replayed (from `eval_cases`) that a label lacks, so a half-finished replay isn't read
 * as a pass. `compared` is false with fewer than two labels.
 * @param {Array<Record<string, any>>} work_items the replay project's
 * @param {Array<Record<string, any>>} eval_results the replay project's
 * @param {Array<Record<string, any>>} cases every `eval_cases` row
 * @param {{ a?: string | null, b?: string | null }} [asked]
 * @param {{ judges?: Array<Record<string, any>>, marks?: Map<string, number> }} [opts] `marks`:
 *   the labels marked as baselines (`baseline_marks`)
 */
export function replay_report(
  work_items,
  eval_results,
  cases,
  asked = {},
  { judges = JUDGES, marks = new Map() } = {},
) {
  /** @type {Side[]} */
  const sides = ["a", "b"];
  const labels = replay_labels(work_items, marks);
  const pick = default_labels(labels, asked);
  const unknown = sides
    .filter((k) => asked[k] && !labels.some((l) => l.label === asked[k]))
    .map((k) => ({ side: k, label: String(asked[k]) }));
  const outcomes = case_outcomes(work_items, eval_results, { judges });
  const of = (/** @type {Side} */ k) => outcomes[pick[k] ?? ""] ?? [];
  const cmp = compare_labels(of("a"), of("b"), { judges });
  const refs = case_refs(cases);
  const prs = replay_prs(work_items);
  const ref_of = (/** @type {string} */ id) => {
    const r = refs.get(id);
    return {
      title: r?.title ?? null,
      reference:
        r?.repo && r.pr
          ? {
              repo: r.repo,
              pr: r.pr,
              url: `https://github.com/${r.repo}/pull/${r.pr}`,
            }
          : null,
    };
  };
  const sandbox_pr = (/** @type {Side} */ k, /** @type {string} */ id) => {
    const label = pick[k];
    const pr = label ? prs.get(label)?.get(id) : undefined;
    return pr
      ? { pr, url: `https://github.com/${SANDBOX_REPO}/pull/${pr}` }
      : null;
  };

  const worse = cmp.cases
    .filter((c) => c.worse)
    .map((c) => ({
      case_id: c.case_id,
      ...ref_of(c.case_id),
      lost: c.lost,
      a_pr: sandbox_pr("a", c.case_id),
      b_pr: sandbox_pr("b", c.case_id),
    }));

  // Every case of the datasets either label replayed: those a label lacks are missing from it
  const has = {
    a: new Set(of("a").map((o) => o.case_id)),
    b: new Set(of("b").map((o) => o.case_id)),
  };
  const replayed = new Set([...has.a, ...has.b]);
  const datasets = new Set(
    cases
      .filter((c) => replayed.has(String(c.case_id)))
      .map((c) => String(c.dataset)),
  );
  const expected = new Set([
    ...replayed,
    ...cases
      .filter((c) => c.case_id && datasets.has(String(c.dataset)))
      .map((c) => String(c.case_id)),
  ]);
  const missing = [...expected]
    .sort()
    .map((id) => ({
      case_id: id,
      title: ref_of(id).title,
      from: sides.filter((k) => pick[k] && !has[k].has(id)),
    }))
    .filter((m) => m.from.length);

  return {
    labels,
    a: pick.a,
    b: pick.b,
    unknown,
    compared: Boolean(pick.a && pick.b),
    summary: { a: pick.a ? cmp.a : null, b: pick.b ? cmp.b : null },
    worse_count: cmp.worse,
    worse,
    missing,
  };
}

const pct = (/** @type {number | null | undefined} */ n) =>
  n === null || n === undefined || !Number.isFinite(n)
    ? "–"
    : `${Math.round(n * 100)}%`;
const usd = (/** @type {number | null} */ n) =>
  n === null || !Number.isFinite(n) ? "–" : `$${n.toFixed(2)}`;
/** A label or title in Markdown text: no table pipes or line breaks. */
const md = (/** @type {any} */ s) =>
  String(s ?? "")
    .replace(/\|/g, "\\|")
    .replace(/\s*\n\s*/g, " ");

/**
 * The report as Markdown (`replay_report`'s data): a header (A vs B, each one's cases, how many
 * got worse), the measures table (each judge's pass rate, checks passed, median cost, duration
 * and turns), each case that got worse with what it lost and links to its reference PR and A's
 * and B's sandbox PRs, and the cases missing from either label. With one label it says there's
 * nothing to compare yet and prints that label's numbers.
 * @param {ReturnType<typeof replay_report>} r
 * @param {{ judges?: Array<Record<string, any>> }} [opts]
 */
export function report_markdown(r, { judges = JUDGES } = {}) {
  const out = [];
  for (const u of r.unknown)
    out.push(
      `> No label \`${md(u.label)}\` (--${u.side}); using the default instead.`,
      "",
    );
  if (!r.labels.length) {
    out.push(
      "# Replay comparison",
      "",
      "No replay results yet: nothing to compare.",
    );
    return out.join("\n") + "\n";
  }

  /** @type {Side[]} */
  const cols = /** @type {Side[]} */ (["a", "b"]).filter(
    (k) => r[k] && r.summary[k],
  );
  const summary = (/** @type {Side} */ k) =>
    /** @type {NonNullable<typeof r.summary.a>} */ (r.summary[k]);

  const cases = (/** @type {number} */ n) => `${n} ${n === 1 ? "case" : "cases"}`;
  if (r.compared) {
    const n = r.worse_count;
    out.push(
      `# Replay: ${md(r.a)} vs ${md(r.b)}`,
      "",
      `Baseline **${md(r.a)}** (${cases(summary("a").cases)}) against **${md(r.b)}** (${cases(summary("b").cases)}): ` +
        (n ? `**${cases(n)} got worse**.` : "no case got worse."),
    );
  } else {
    const only = cols[0];
    out.push(
      `# Replay: ${md(r[only])}`,
      "",
      `Only one label so far (**${md(r[only])}**, ${cases(summary(only).cases)}): nothing to compare yet. Its numbers:`,
    );
  }

  const row = (
    /** @type {string} */ name,
    /** @type {(s: NonNullable<typeof r.summary.a>) => string} */ f,
  ) => `| ${name} | ${cols.map((k) => f(summary(k))).join(" | ")} |`;
  out.push(
    "",
    `| Measure | ${cols.map((k) => md(r[k])).join(" | ")} |`,
    `| --- | ${cols.map(() => "---:").join(" | ")} |`,
    row("Cases", (s) => String(s.cases)),
    ...judges.map((j) =>
      row(`${j.label} pass rate`, (s) => pct(s.judges[j.judge])),
    ),
    row("Checks passed", (s) => pct(s.checks)),
    row("Median cost", (s) => usd(s.median_cost_usd)),
    row("Median duration", (s) => duration(s.median_duration_ms)),
    row("Median turns", (s) =>
      s.median_turns === null ? "–" : String(Math.round(s.median_turns)),
    ),
  );

  if (r.compared) {
    out.push("", "## Got worse", "");
    if (!r.worse.length)
      out.push(`None: no case lost a pass under ${md(r.b)}.`);
    const link = (/** @type {{ pr: number, url: string } | null} */ p) =>
      p ? `[#${p.pr}](${p.url})` : "no PR";
    for (const w of r.worse)
      out.push(
        `- \`${w.case_id}\`${w.title ? ` ${md(w.title)}` : ""}: lost ${w.lost.map((k) => lost_word(k, judges)).join(", ")}. ` +
          `Reference ${w.reference ? `[${w.reference.repo}#${w.reference.pr}](${w.reference.url})` : "–"}, ` +
          `${md(r.a)} ${link(w.a_pr)}, ${md(r.b)} ${link(w.b_pr)}`,
      );
  }

  if (r.missing.length) {
    out.push(
      "",
      "## Missing",
      "",
      "Not replayed under a label, or not collected yet: these aren't passes.",
      "",
    );
    for (const m of r.missing)
      out.push(
        `- \`${m.case_id}\`${m.title ? ` ${md(m.title)}` : ""}: missing from ${m.from.map((k) => md(r[k])).join(" and ")}`,
      );
  }
  return out.join("\n") + "\n";
}
