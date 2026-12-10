import { test } from "node:test";
import assert from "node:assert/strict";
import { JUDGES, replay_result_id } from "../lib/judges.mjs";
import {
  lost_word,
  parse_report_args,
  replay_report,
  report_markdown,
  SANDBOX_REPO,
} from "../lib/replay.mjs";

// The replay project's rows for a case under a label: its PR's work item and a result per judge
const item = (pr, label, id, extra = {}) => ({
  project: "replay",
  pr,
  pr_opened_at: `2026-12-0${pr < 10 ? 1 : 5}T00:00:00.000Z`,
  replay_label: label,
  case_id: id,
  checks: 1,
  cost_usd: 1,
  num_turns: 20,
  duration_ms: 600_000,
  ...extra,
});
const results = (label, id, passed = {}) =>
  JUDGES.map((j) => ({
    result_id: replay_result_id(label, id, j),
    replay_label: label,
    case_id: id,
    judge: j.judge,
    judge_version: j.version,
    passed: passed[j.judge] ?? 1,
  }));
const C1 = "replay-v1:stevehetzl/agent-console#10";
const C2 = "replay-v1:stevehetzl/agent-console#11";
const C3 = "replay-v1:stevehetzl/agent-console#12";
const eval_case = (id, issue, pr, title) => ({
  case_id: id,
  dataset: "replay-v1",
  input: JSON.stringify({ repo: "stevehetzl/agent-console", issue, title }),
  expected: JSON.stringify({ repo: "stevehetzl/agent-console", pr }),
});
const CASES = [
  eval_case(C1, 10, 110, "Add a thing"),
  eval_case(C2, 11, 111, "Fix a | pipe"),
  eval_case(C3, 12, 112, "Third"),
  { ...eval_case("replay-v2:x/y#1", 1, 2, "Other dataset"), dataset: "replay-v2" },
];

test("replay_report: a case that got worse, with what it lost and its PRs", () => {
  const items = [
    item(1, "v1-2026-12-01", C1),
    item(2, "v1-2026-12-01", C2),
    item(3, "v1-2026-12-01", C3),
    item(11, "try", C1),
    item(12, "try", C2, { checks: 0 }),
    item(13, "try", C3),
  ];
  const res = [
    ...results("v1-2026-12-01", C1),
    ...results("v1-2026-12-01", C2),
    ...results("v1-2026-12-01", C3),
    ...results("try", C1),
    ...results("try", C2, { done_when: 0 }),
    ...results("try", C3),
  ];
  const r = replay_report(items, res, CASES);
  assert.equal(r.a, "v1-2026-12-01");
  assert.equal(r.b, "try");
  assert.equal(r.compared, true);
  assert.equal(r.worse_count, 1);
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.worse, [
    {
      case_id: C2,
      title: "Fix a | pipe",
      reference: {
        repo: "stevehetzl/agent-console",
        pr: 111,
        url: "https://github.com/stevehetzl/agent-console/pull/111",
      },
      lost: ["done_when", "checks"],
      a_pr: { pr: 2, url: `https://github.com/${SANDBOX_REPO}/pull/2` },
      b_pr: { pr: 12, url: `https://github.com/${SANDBOX_REPO}/pull/12` },
    },
  ]);

  const md = report_markdown(r);
  assert.match(md, /^# Replay: v1-2026-12-01 vs try$/m);
  assert.match(md, /\(3 cases\) against \*\*try\*\* \(3 cases\): \*\*1 case got worse\*\*/);
  assert.match(md, /^\| Measure \| v1-2026-12-01 \| try \|$/m);
  assert.match(md, /^\| Done when pass rate \| 100% \| 67% \|$/m);
  assert.match(md, /^\| Checks passed \| 100% \| 67% \|$/m);
  assert.match(md, /^\| Median cost \| \$1\.00 \| \$1\.00 \|$/m);
  assert.match(md, /^\| Median duration \| 10 min 0 s \| 10 min 0 s \|$/m);
  assert.match(md, /^\| Median turns \| 20 \| 20 \|$/m);
  assert.ok(
    md.includes(
      `- \`${C2}\` Fix a \\| pipe: lost Done when, checks. Reference ` +
        "[stevehetzl/agent-console#111](https://github.com/stevehetzl/agent-console/pull/111), " +
        `v1-2026-12-01 [#2](https://github.com/${SANDBOX_REPO}/pull/2), try [#12](https://github.com/${SANDBOX_REPO}/pull/12)`,
    ),
  );
  assert.doesNotMatch(md, /## Missing/);
});

test("replay_report: cases missing from a label are listed, from the dataset too", () => {
  const items = [
    item(1, "v1", C1),
    item(2, "v1", C2),
    item(11, "try", C1),
  ];
  const res = [...results("v1", C1), ...results("v1", C2), ...results("try", C1)];
  const r = replay_report(items, res, CASES);
  assert.equal(r.worse_count, 0);
  assert.deepEqual(
    r.missing.map((m) => [m.case_id, m.from]),
    [
      [C2, ["b"]],
      [C3, ["a", "b"]],
    ],
  );
  const md = report_markdown(r);
  assert.match(md, /no case got worse\./);
  assert.match(md, /^## Missing$/m);
  assert.match(md, new RegExp(`^- \`${C2.replace(/[.#]/g, "\\$&")}\` Fix a \\\\\\| pipe: missing from try$`, "m"));
  assert.match(md, /Third: missing from v1 and try$/m);
  assert.doesNotMatch(md, /Other dataset/);
});

test("replay_report: no regressions says so", () => {
  const items = [item(1, "v1", C1), item(11, "try", C1)];
  const res = [...results("v1", C1), ...results("try", C1, { scope: 0 })];
  // A passed scope and B failed it: worse; both passing everything: none
  const worse = replay_report(items, res, []);
  assert.equal(worse.worse_count, 1);
  const same = replay_report(items, [...results("v1", C1), ...results("try", C1)], []);
  assert.equal(same.worse_count, 0);
  const md = report_markdown(same);
  assert.match(md, /^## Got worse\n\nNone: no case lost a pass under try\.$/m);
  assert.doesNotMatch(md, /## Missing/);
});

test("replay_report: one label has nothing to compare, but prints its numbers", () => {
  const r = replay_report([item(1, "v1", C1)], results("v1", C1), CASES);
  assert.equal(r.compared, false);
  assert.equal(r.a, null);
  assert.equal(r.b, "v1");
  const md = report_markdown(r);
  assert.match(md, /^# Replay: v1$/m);
  assert.match(md, /Only one label so far \(\*\*v1\*\*, 1 case\): nothing to compare yet/);
  assert.match(md, /^\| Measure \| v1 \|$/m);
  assert.match(md, /^\| Scope pass rate \| 100% \|$/m);
  assert.doesNotMatch(md, /## Got worse/);
  // the dataset's other cases weren't replayed under it
  assert.deepEqual(r.missing.map((m) => [m.case_id, m.from]), [
    [C2, ["b"]],
    [C3, ["b"]],
  ]);
});

test("replay_report: --a/--b pick labels; an unknown one is named", () => {
  const items = [item(1, "v1", C1), item(2, "x", C1), item(11, "try", C1)];
  const res = [...results("v1", C1), ...results("x", C1), ...results("try", C1)];
  const r = replay_report(items, res, [], { a: "x", b: "v1" });
  assert.deepEqual([r.a, r.b], ["x", "v1"]);
  const u = replay_report(items, res, [], { a: "nope" });
  assert.deepEqual(u.unknown, [{ side: "a", label: "nope" }]);
  assert.match(report_markdown(u), /^> No label `nope` \(--a\); using the default instead\.$/m);
});

test("replay_report: no replays yet", () => {
  const r = replay_report([], [], []);
  assert.equal(r.compared, false);
  assert.match(report_markdown(r), /No replay results yet: nothing to compare\./);
});

test("parse_report_args and lost_word", () => {
  assert.deepEqual(parse_report_args([]), { a: null, b: null, json: false, help: false });
  assert.deepEqual(parse_report_args(["--a", "v1", "--b", "try", "--json"]), {
    a: "v1",
    b: "try",
    json: true,
    help: false,
  });
  assert.match(parse_report_args(["--a"]).error, /--a needs a label/);
  assert.match(parse_report_args(["--a", "--json"]).error, /--a needs a label/);
  assert.match(parse_report_args(["--x"]).error, /unknown argument/);
  assert.equal(lost_word("checks"), "checks");
  assert.equal(lost_word("quality"), "Code quality");
  assert.equal(lost_word("other"), "other");
});
