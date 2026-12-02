// Pure tests for lib/work-pipeline.ts, Rules table E (Esteira): a record on
// each side of every boundary the table names, the wording of every column,
// the reference instant ages and the 14 days are measured against, and the
// sample day of scripts/fixtures/snapshot-full.json read through the app's own
// reader and summary. Loads the TypeScript modules via transpile-then-vm,
// without a build or a server.
// Run with: node scripts/test-work-pipeline.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);

function makeLoader(external) {
  const moduleCache = new Map();
  function load(name) {
    if (moduleCache.has(name)) return moduleCache.get(name);
    const exports = {};
    moduleCache.set(name, exports);
    const source = fs.readFileSync(new URL(`../lib/${name}.ts`, import.meta.url), "utf8");
    const code = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    const wrapper = vm.runInThisContext(`(function (exports, require) {\n${code}\n})`, { filename: `lib/${name}.ts` });
    wrapper(exports, (id) => (id.startsWith("./") ? load(id.slice(2)) : external(id)));
    return exports;
  }
  return load;
}

const load = makeLoader((id) => require(id));
const {
  buildPipelineView,
  formatPipelineAge,
  isRecentFailure,
  pipelineHomeCounts,
  pipelineReference,
  wordAnnotatedList,
  wordPipelineAnomalies,
  wordPipelineAuthor,
  wordPipelineBudget,
  wordPipelineGate,
  PIPELINE_FAILURE_WINDOW_MS,
} = load("work-pipeline");
const { readSnapshotDocument } = load("snapshot-format");
const { summarizeSnapshot } = load("work-summary");

const DASH = "—";
const GENERATED = "2026-11-19T12:00:00Z";
const AT = Date.parse(GENERATED);
const SECOND = 1000;
const HOUR = 60 * 60 * SECOND;
const DAY = 24 * HOUR;
const iso = (ms) => new Date(ms).toISOString();
const ago = (ms) => iso(AT - ms);

function run(id, overrides = {}) {
  return {
    kind: "run",
    key: `run:org/repo-a:${id}`,
    id,
    repo: "org/repo-a",
    created_at: ago(DAY),
    status: "completed",
    conclusion: "success",
    head: `release/v0.0.${id}`,
    existing_prs: [],
    link: `https://github.com/org/repo-a/actions/runs/${id}`,
    ...overrides,
  };
}

function pr(number, overrides = {}) {
  return {
    kind: "pr",
    key: `pr:org/repo-a:${number}`,
    number,
    repo: "org/repo-a",
    base: "main",
    head: `release/v0.1.${number}`,
    anomalies: ["stale_release"],
    author: "bot",
    created_at: ago(DAY),
    link: `https://github.com/org/repo-a/pull/${number}`,
    ...overrides,
  };
}

function source(records, overrides = {}) {
  return {
    status: "ok",
    complete: true,
    last_attempt_at: "2026-11-19T11:59:00Z",
    last_success_at: "2026-11-19T11:59:30Z",
    error: null,
    dropped: 0,
    records,
    ...overrides,
  };
}

const keys = (rows) => rows.map((row) => row.key);
const partialSource = (records) => source(records, { status: "partial", complete: false });

// --- Runs em waiting: status exactly `waiting` ---
{
  const view = buildPipelineView(
    source([
      run(1, { status: "waiting", conclusion: null }),
      run(2, { status: "queued", conclusion: null }),
      run(3, { status: "Waiting", conclusion: null }),
      run(4, { status: "waiting ", conclusion: null }),
    ]),
    GENERATED,
  );
  assert.deepEqual(keys(view.waiting), ["run:org/repo-a:1"], "waiting is listed; queued, Waiting and 'waiting ' are not");
}

// --- Runs em waiting: oldest first by creation, then by key ---
{
  const view = buildPipelineView(
    source([
      run(11, { status: "waiting", conclusion: null, created_at: ago(2 * DAY) }),
      run(12, { status: "waiting", conclusion: null, created_at: ago(5 * DAY) }),
      run(14, { status: "waiting", conclusion: null, created_at: ago(3 * DAY), key: "run:b" }),
      run(13, { status: "waiting", conclusion: null, created_at: ago(3 * DAY), key: "run:a" }),
      run(15, { status: "waiting", conclusion: null, created_at: "not a date", key: "run:0" }),
    ]),
    GENERATED,
  );
  assert.deepEqual(
    keys(view.waiting),
    ["run:org/repo-a:12", "run:a", "run:b", "run:org/repo-a:11", "run:0"],
    "oldest first, equal creations by key, an unreadable creation last",
  );
}

// --- Runs em waiting: the columns ---
{
  const view = buildPipelineView(
    source([
      run(21, {
        status: "waiting",
        conclusion: null,
        created_at: ago(3 * DAY + 5 * HOUR),
        changes: ["CHG00000001", "CHG00000002"],
        scheduled_for: ["20/11/2026 09:00"],
        annotations_complete: true,
      }),
    ]),
    GENERATED,
  );
  assert.deepEqual(view.waiting[0], {
    key: "run:org/repo-a:21",
    repo: "org/repo-a",
    head: "release/v0.0.21",
    age: "3 d",
    changes: "CHG00000001 · CHG00000002",
    schedule: "20/11/2026 09:00",
    run: { text: "Run 21", href: "https://github.com/org/repo-a/actions/runs/21" },
  }, "Repositório, Release / branch, Idade, CHGs, Agendamento, Run");
  const noHead = buildPipelineView(source([run(22, { status: "waiting", conclusion: null, head: null, link: null })]), GENERATED);
  assert.equal(noHead.waiting[0].head, DASH, "a null head is a dash");
  assert.deepEqual(noHead.waiting[0].run, { text: "Run 22", href: null }, "a refused run link stays null");
}

// --- CHGs and Agendamento: an empty list worded by annotations_complete ---
{
  assert.equal(wordAnnotatedList([], true), DASH, "empty, annotations complete: a dash");
  assert.equal(wordAnnotatedList([], false), "Não confirmados", "empty, annotations incomplete");
  assert.equal(wordAnnotatedList([], undefined), "Não confirmados", "empty, annotations_complete absent");
  assert.equal(wordAnnotatedList(undefined, true), DASH, "absent, annotations complete: a dash");
  assert.equal(wordAnnotatedList(undefined, false), "Não confirmados", "absent, annotations incomplete");
  assert.equal(wordAnnotatedList(["CHG00000001"], false), "CHG00000001", "a list is shown whatever the annotations");
  const view = buildPipelineView(
    source([
      run(31, { status: "waiting", conclusion: null, changes: [], scheduled_for: [], annotations_complete: true }),
      run(32, { status: "waiting", conclusion: null, changes: [], scheduled_for: [], annotations_complete: false }),
    ]),
    GENERATED,
  );
  const byKey = Object.fromEntries(view.waiting.map((row) => [row.key, row]));
  assert.deepEqual(
    [byKey["run:org/repo-a:31"].changes, byKey["run:org/repo-a:31"].schedule],
    [DASH, DASH],
    "CHGs and Agendamento of a run whose annotations were read in full",
  );
  assert.deepEqual(
    [byKey["run:org/repo-a:32"].changes, byKey["run:org/repo-a:32"].schedule],
    ["Não confirmados", "Não confirmados"],
    "CHGs and Agendamento of a run whose annotations were not",
  );
}

// --- Idade: days, hours, under an hour, future and unreadable ---
{
  const ref = GENERATED;
  assert.equal(formatPipelineAge(ago(DAY), ref), "1 d", "exactly one day");
  assert.equal(formatPipelineAge(ago(DAY - SECOND), ref), "23 h", "a second short of a day");
  assert.equal(formatPipelineAge(ago(28 * DAY + 23 * HOUR), ref), "28 d", "whole days, rounded down");
  assert.equal(formatPipelineAge(ago(HOUR), ref), "1 h", "exactly one hour");
  assert.equal(formatPipelineAge(ago(HOUR - SECOND), ref), "< 1 h", "a second short of an hour");
  assert.equal(formatPipelineAge(ago(0), ref), "< 1 h", "created at the reference");
  assert.equal(formatPipelineAge(iso(AT + SECOND), ref), DASH, "a creation a second in the future");
  assert.equal(formatPipelineAge("19/11/2026 09:00", ref), DASH, "an unreadable creation");
  assert.equal(formatPipelineAge(undefined, ref), DASH, "no creation");
  assert.equal(formatPipelineAge(ago(DAY), null), DASH, "no reference");
}

// --- The reference: generated_at, else the source's last success, else none ---
{
  const success = "2026-11-10T12:00:00Z";
  assert.equal(pipelineReference(GENERATED, { last_success_at: success }), GENERATED, "generated_at first");
  assert.equal(pipelineReference(null, { last_success_at: success }), success, "the source's last success without generated_at");
  assert.equal(pipelineReference(undefined, { last_success_at: success }), success, "an absent generated_at");
  assert.equal(pipelineReference("garbage", { last_success_at: success }), success, "an unreadable generated_at");
  assert.equal(pipelineReference(null, { last_success_at: null }), null, "neither");
  assert.equal(pipelineReference(null, null), null, "no source");

  const records = [
    run(41, { status: "waiting", conclusion: null, created_at: "2026-11-08T12:00:00Z" }),
    run(42, { conclusion: "failure", created_at: "2026-10-01T12:00:00Z" }),
    run(43, { conclusion: "failure", created_at: "2026-11-01T12:00:00Z" }),
  ];
  const fallback = buildPipelineView(source(records, { last_success_at: success }), null);
  assert.equal(fallback.reference, success, "the view says which instant it used");
  assert.equal(fallback.waiting[0].age, "2 d", "ages measured against last_success_at without generated_at");
  assert.deepEqual(keys(fallback.failures), ["run:org/repo-a:43"], "the 14 days measured against last_success_at");
  const generated = buildPipelineView(source(records, { last_success_at: success }), GENERATED);
  assert.equal(generated.waiting[0].age, "11 d", "generated_at wins over last_success_at");
  const neither = buildPipelineView(source(records, { last_success_at: null }), null);
  assert.equal(neither.reference, null, "no reference");
  assert.equal(neither.waiting[0].age, DASH, "with neither, an age is a dash");
  assert.deepEqual(keys(neither.failures), ["run:org/repo-a:43", "run:org/repo-a:42"], "with neither, every failed run is listed");
}

// --- Falhas recentes: the conclusions and the 14 days ---
{
  assert.equal(PIPELINE_FAILURE_WINDOW_MS, 14 * DAY, "the window is 14 days");
  assert.equal(isRecentFailure(ago(14 * DAY), GENERATED), true, "14 days old is recent");
  assert.equal(isRecentFailure(ago(14 * DAY + SECOND), GENERATED), false, "14 days and a second is not");
  assert.equal(isRecentFailure("garbage", GENERATED), false, "an unreadable creation is not recent when there is a reference");
  assert.equal(isRecentFailure("garbage", null), true, "with no reference every failure counts");
  const view = buildPipelineView(
    source([
      run(51, { conclusion: "failure", created_at: ago(14 * DAY) }),
      run(52, { conclusion: "failure", created_at: ago(14 * DAY + SECOND) }),
      run(53, { conclusion: "timed_out", created_at: ago(2 * DAY) }),
      run(54, { conclusion: "startup_failure", created_at: ago(3 * DAY) }),
      run(55, { conclusion: "cancelled", created_at: ago(DAY) }),
      run(56, { conclusion: "success", created_at: ago(DAY) }),
      run(57, { conclusion: null, status: "in_progress", created_at: ago(DAY) }),
      run(58, { conclusion: "Failure", created_at: ago(DAY) }),
    ]),
    GENERATED,
  );
  assert.deepEqual(
    keys(view.failures),
    ["run:org/repo-a:53", "run:org/repo-a:54", "run:org/repo-a:51"],
    "failure, timed_out and startup_failure within 14 days, newest first; 14 days and a second, cancelled, success, none and Failure are not",
  );
}

// --- Falhas recentes: newest first, then key; Criado em and Gate ---
{
  const view = buildPipelineView(
    source([
      run(61, { conclusion: "failure", created_at: ago(2 * DAY), key: "run:b" }),
      run(62, { conclusion: "failure", created_at: ago(2 * DAY), key: "run:a" }),
      run(63, { conclusion: "failure", created_at: ago(DAY), gates: ["gate-a", "gate-b"], annotations_complete: false, known_warning: true }),
      run(64, { conclusion: "failure", created_at: ago(3 * DAY), gates: [], annotations_complete: true, known_warning: false }),
      run(65, { conclusion: "failure", created_at: ago(4 * DAY), annotations_complete: false }),
    ]),
    GENERATED,
  );
  assert.deepEqual(keys(view.failures), ["run:org/repo-a:63", "run:a", "run:b", "run:org/repo-a:64", "run:org/repo-a:65"], "newest first, then key");
  assert.deepEqual(view.failures[0], {
    key: "run:org/repo-a:63",
    repo: "org/repo-a",
    head: "release/v0.0.63",
    createdAt: ago(DAY),
    gate: "gate-a · gate-b",
    gateNote: "Aviso conhecido, não bloqueante",
    run: { text: "Run 63", href: "https://github.com/org/repo-a/actions/runs/63" },
  }, "Repositório, Release / branch, Criado em, Gate with the known warning, Run");
  assert.equal(view.failures[3].gate, "Sem código nas annotations", "no gate, annotations complete");
  assert.equal(view.failures[3].gateNote, null, "no known warning, no line");
  assert.equal(view.failures[4].gate, "Não confirmados", "no gate, annotations incomplete");
  assert.equal(wordPipelineGate(undefined, undefined), "Não confirmados", "no gate, annotations_complete absent");
  assert.equal(wordPipelineGate(undefined, true), "Sem código nas annotations", "absent gates, annotations complete");
}

// --- Anomalias de gitflow: base exactly main, anomalies not empty ---
{
  const view = buildPipelineView(
    source([
      pr(71),
      pr(72, { anomalies: [] }),
      pr(73, { base: "develop" }),
      pr(74, { base: "Main" }),
      pr(75, { base: "main " }),
      pr(76, { base: "master" }),
    ]),
    GENERATED,
  );
  assert.deepEqual(keys(view.anomalies), ["pr:org/repo-a:71"], "an empty anomaly list, develop, Main, 'main ' and master are not listed");
}

// --- Anomalias de gitflow: newest first, then key; the columns ---
{
  const view = buildPipelineView(
    source([
      pr(81, { created_at: ago(5 * DAY) }),
      pr(82, { created_at: ago(DAY), key: "pr:b" }),
      pr(83, { created_at: ago(DAY), key: "pr:a" }),
      pr(84, { created_at: undefined }),
      pr(85, {
        created_at: ago(HOUR),
        head: "dependabot/pip/example-9.0.3",
        author: "dependabot",
        anomalies: ["stale_release", "dependabot_main", "multiple_main"],
      }),
    ]),
    GENERATED,
  );
  assert.deepEqual(
    keys(view.anomalies),
    ["pr:org/repo-a:85", "pr:a", "pr:b", "pr:org/repo-a:81", "pr:org/repo-a:84"],
    "newest first, equal creations by key, no creation last",
  );
  assert.deepEqual(view.anomalies[0], {
    key: "pr:org/repo-a:85",
    repo: "org/repo-a",
    pr: { text: "PR #85", href: "https://github.com/org/repo-a/pull/85" },
    route: "dependabot/pip/example-9.0.3 → main",
    author: "Dependabot",
    openedAt: ago(HOUR),
    reason: "Mais de um PR para main · Dependabot para main · Release aberta há mais do que o limite",
  }, "Repositório, PR, Origem → destino, Autor, Aberto em, Motivo in table E's order");
  assert.equal(view.anomalies[4].openedAt, null, "no creation: Aberto em is a dash on the screen");
}

// --- Motivo and Autor wordings ---
{
  assert.equal(wordPipelineAnomalies(["multiple_main"]), "Mais de um PR para main", "multiple_main");
  assert.equal(wordPipelineAnomalies(["dependabot_main"]), "Dependabot para main", "dependabot_main");
  assert.equal(wordPipelineAnomalies(["stale_release"]), "Release aberta há mais do que o limite", "stale_release");
  assert.equal(
    wordPipelineAnomalies(["stale_release", "multiple_main"]),
    "Mais de um PR para main · Release aberta há mais do que o limite",
    "the table's order, not the record's",
  );
  assert.equal(wordPipelineAnomalies(["new_code", "stale_release"]), "Release aberta há mais do que o limite · new_code", "an unworded code is shown as exported, after the worded ones");
  assert.equal(wordPipelineAnomalies([]), DASH, "an empty list");
  assert.equal(wordPipelineAuthor("bot"), "Bot", "bot");
  assert.equal(wordPipelineAuthor("dependabot"), "Dependabot", "dependabot");
  assert.equal(wordPipelineAuthor("human"), "Pessoa", "human");
  assert.equal(wordPipelineAuthor("unknown"), DASH, "unknown");
  assert.equal(wordPipelineAuthor(undefined), DASH, "absent");
  assert.equal(wordPipelineAuthor("constructor"), DASH, "a name the table does not hold");
}

// --- Já existe PR aberto: success with existing_prs; each number a link ---
{
  const view = buildPipelineView(
    source([
      run(91, {
        conclusion: "success",
        created_at: ago(3 * DAY),
        existing_prs: [
          { number: 201, link: "https://github.com/org/repo-a/pull/201" },
          { number: 202, link: null },
        ],
      }),
      run(92, { conclusion: "success", existing_prs: [] }),
      run(93, { conclusion: "failure", existing_prs: [{ number: 203, link: "https://github.com/org/repo-a/pull/203" }] }),
      run(94, { conclusion: null, status: "waiting", existing_prs: [{ number: 204, link: "https://github.com/org/repo-a/pull/204" }] }),
      run(95, { conclusion: "success", created_at: ago(DAY), key: "run:z", existing_prs: [{ number: 205, link: null }] }),
      run(96, { conclusion: "success", created_at: ago(DAY), key: "run:y", existing_prs: [{ number: 206, link: null }] }),
    ]),
    GENERATED,
  );
  assert.deepEqual(keys(view.existingPrs), ["run:y", "run:z", "run:org/repo-a:91"], "success with existing_prs only, newest first, then key");
  assert.deepEqual(view.existingPrs[2], {
    key: "run:org/repo-a:91",
    repo: "org/repo-a",
    head: "release/v0.0.91",
    prs: [
      { text: "#201", href: "https://github.com/org/repo-a/pull/201" },
      { text: "#202", href: null },
    ],
    run: { text: "Run 91", href: "https://github.com/org/repo-a/actions/runs/91" },
  }, "Repositório, Release / branch, PRs with each number's link, Run");
}

// --- Leituras não confirmadas: only while partial; the budget is the line ---
{
  const issues = [
    { kind: "issue", key: "issue:org/repo-b:pulls", repo: "org/repo-b", part: "pulls", run_id: null, error: "Synthetic read failure" },
    { kind: "issue", key: "issue:budget", part: "budget", limit: 180, used: 150 },
    { kind: "issue", key: "issue:org/repo-a:annotations:7", repo: "org/repo-a", part: "annotations", run_id: 7, error: "Synthetic timeout" },
    { kind: "issue", key: "issue:org/repo-c:runs", repo: "org/repo-c", part: "runs", error: "Synthetic budget exhausted" },
  ];
  const complete = buildPipelineView(source(issues), GENERATED);
  assert.equal(complete.readings, null, "a complete source has no Leituras não confirmadas panel");
  assert.equal(complete.budgetLine, null, "and no budget line");

  const partial = buildPipelineView(partialSource(issues), GENERATED);
  assert.deepEqual(
    partial.readings,
    [
      { key: "issue:org/repo-b:pulls", repo: "org/repo-b", reading: "pulls", reason: "Synthetic read failure" },
      { key: "issue:org/repo-a:annotations:7", repo: "org/repo-a", reading: "annotations · Run 7", reason: "Synthetic timeout" },
      { key: "issue:org/repo-c:runs", repo: "org/repo-c", reading: "runs", reason: "Synthetic budget exhausted" },
    ],
    "snapshot order, the budget issue not a row, run_id with the part when there is one",
  );
  assert.equal(partial.budgetLine, "orçamento de chamadas: 150 de 180 usadas nesta coleta", "N is used, M the limit");

  const okIncomplete = buildPipelineView(source(issues, { complete: false }), GENERATED);
  assert.notEqual(okIncomplete.readings, null, "ok and not complete is partial");
  const firstAttempt = buildPipelineView(source(issues, { status: "partial", complete: false, last_success_at: null }), GENERATED);
  assert.notEqual(firstAttempt.readings, null, "a first-attempt partial is partial");
  const dropped = buildPipelineView(source(issues, { dropped: 1 }), GENERATED);
  assert.notEqual(dropped.readings, null, "a source with a dropped record is partial");
  for (const status of ["error", "auth_expired", "not_collected"]) {
    const view = buildPipelineView(source(issues, { status, complete: false }), GENERATED);
    assert.equal(view.readings, null, `${status} has no Leituras não confirmadas panel`);
  }

  const noUsed = buildPipelineView(partialSource([{ kind: "issue", key: "issue:budget", part: "budget", limit: 120 }]), GENERATED);
  assert.equal(noUsed.budgetLine, "orçamento de chamadas: 120 de 120 usadas nesta coleta", "without used, N is the limit");
  assert.deepEqual(noUsed.readings, [], "the panel exists with no row when only the budget issue is there");
  assert.equal(wordPipelineBudget(180, 0), "orçamento de chamadas: 0 de 180 usadas nesta coleta", "zero used is a number");
  const noBudget = buildPipelineView(partialSource(issues.filter((issue) => issue.part !== "budget")), GENERATED);
  assert.equal(noBudget.budgetLine, null, "no budget issue, no line");
}

// --- An empty source, a missing one, and Início's counts ---
{
  const empty = buildPipelineView(source([]), GENERATED);
  assert.deepEqual(
    [empty.waiting, empty.anomalies, empty.failures, empty.existingPrs],
    [[], [], [], []],
    "an empty source has four empty panels",
  );
  const missing = buildPipelineView(null, null);
  assert.deepEqual([missing.waiting, missing.readings, missing.reference], [[], null, null], "no source");
  const view = buildPipelineView(
    source([
      run(101, { status: "waiting", conclusion: null }),
      run(102, { status: "waiting", conclusion: null }),
      pr(103),
      run(104, { conclusion: "failure" }),
      run(105, { conclusion: "failure" }),
      run(106, { conclusion: "failure" }),
    ]),
    GENERATED,
  );
  assert.deepEqual(pipelineHomeCounts(view), { waiting: 2, anomalies: 1, failures: 3 }, "Início's counts are the first three panels' rows");
}

// --- The sample day, through the app's reader and summary ---
{
  const SETTINGS = { serviceNowHost: "example.com", githubOrgs: ["org"] };
  const sample = JSON.parse(fs.readFileSync(new URL("./fixtures/snapshot-full.json", import.meta.url), "utf8"));
  const read = (doc) => {
    const parsed = readSnapshotDocument(doc);
    assert.ok(parsed.ok, `the day parses: ${parsed.reason}`);
    return summarizeSnapshot(parsed.snapshot, SETTINGS);
  };
  const summary = read(sample);
  const view = buildPipelineView(summary.sources.pipeline, summary.generatedAt);
  assert.equal(view.reference, "2026-11-19T09:11:00-03:00", "the sample day has a generated_at");
  assert.deepEqual(view.waiting, [{
    key: "run:org/repo-a:101",
    repo: "org/repo-a",
    head: "release/example-a",
    age: "1 h",
    changes: "CHG00000001",
    schedule: "20/11/2026 09:00",
    run: { text: "Run 101", href: "https://github.com/org/repo-a/actions/runs/101" },
  }], "the waiting run of the sample day, with its link built on the server");
  assert.deepEqual(keys(view.anomalies), ["pr:org/repo-a:201"], "the sample day's anomaly");
  assert.equal(view.anomalies[0].author, "Pessoa", "a human author");
  assert.deepEqual(view.failures, [], "no failure in the sample day");
  assert.deepEqual(view.existingPrs, [], "the waiting run with existing_prs did not succeed");
  assert.equal(view.readings, null, "the sample day's pipeline is complete");

  // A repository outside the configured owners gets no link from the server.
  const foreign = structuredClone(sample);
  foreign.sources.pipeline.records[0].repo = "evil/repo-x";
  foreign.sources.pipeline.records[0].key = "run:evil/repo-x:101";
  const foreignView = buildPipelineView(read(foreign).sources.pipeline, null);
  assert.deepEqual(foreignView.waiting[0].run, { text: "Run 101", href: null }, "a run outside the configured owners has no link");
}

console.log("PASS work-pipeline: table E's five panels, every boundary, ordering, column wordings, reference instant, budget line and the sample day");
