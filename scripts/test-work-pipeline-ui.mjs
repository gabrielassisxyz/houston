// Browser test for /work/pipeline, Esteira, in real Chromium. The snapshot
// summary is built by the app's own reader and summary (lib/snapshot-format.ts,
// lib/work-summary.ts, loaded without a build) from the sample day of
// scripts/fixtures/snapshot-full.json and from days derived from it here:
// extended, partial (the partial fixture), first-attempt partial, without
// generated_at, with no instant at all, and not collected. Route interception
// serves each one; the rest of the API is answered by
// scripts/lib/api-responders.mjs and an unplanned request fails by name.
//
// Covers: the header, one status line with no source link, no filter box and
// no left-the-scope sentence; the five panels of table E in order, each with
// its columns, rows, order, count line and empty wording; links built on the
// server for github.com and a refused or hostile one shown as text; ages
// against generated_at, then last_success_at, then a dash; the 14 days of
// "Falhas recentes"; "Leituras não confirmadas" only while partial, the budget
// line in its heading and never a row; historical rows in the secondary
// colour; the snapshot turning unreadable; the frame entry; sideways scroll
// inside each table and never the document.
//
// SCOTTY_TEST_TMP=/tmp/sct-i scripts/with-server.sh 3237 node scripts/test-work-pipeline-ui.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";
import { chromium } from "playwright";
import { answerShared, failUnknown } from "./lib/api-responders.mjs";

const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, "Set SCOTTY_TEST_URL to an isolated server started from the current build");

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
const { readSnapshotDocument } = load("snapshot-format");
const { summarizeSnapshot } = load("work-summary");
const SETTINGS = { serviceNowHost: "example.com", githubOrgs: ["org"] };

// --- The days, all derived from the sample day ---
const SAMPLE = JSON.parse(fs.readFileSync(new URL("./fixtures/snapshot-full.json", import.meta.url), "utf8"));
const EARLIER = "2026-11-18T09:10:30-03:00";
const DASH = "—";

function run(id, fields) {
  return { key: `run:${fields.repo ?? "org/repo-a"}:${id}`, kind: "run", repo: "org/repo-a", id, status: "completed", conclusion: "success", head: `release/v0.0.${id}`, ...fields };
}

function pr(number, fields) {
  return { key: `pr:${fields.repo ?? "org/repo-a"}:${number}`, kind: "pr", repo: "org/repo-a", number, base: "main", head: `release/v0.1.${number}`, anomalies: ["stale_release"], author: "bot", ...fields };
}

// Records around every boundary of table E, against the sample's generated_at
// (2026-11-19T09:11:00-03:00).
const EXTRA = [
  run(1001, { status: "waiting", conclusion: null, created_at: "2026-10-22T09:00:00-03:00", changes: ["CHG00000011"], annotations_complete: true }),
  run(1005, { repo: "org/repo-b", status: "waiting", conclusion: null, created_at: "2026-10-31T08:00:00-03:00", changes: [], scheduled_for: [], annotations_complete: false }),
  run(1006, { status: "queued", conclusion: null, created_at: "2026-10-01T08:00:00-03:00" }),
  pr(116, { head: "release/v0.1.3", created_at: "2026-11-09T11:38:00-03:00", anomalies: ["stale_release", "multiple_main"] }),
  pr(28, { head: "dependabot/pip/example-9.0.3", author: "dependabot", created_at: "2026-10-01T01:47:00-03:00", anomalies: ["dependabot_main", "multiple_main"] }),
  pr(29, { repo: "evil/repo-x", author: "unknown", created_at: "2026-10-02T01:47:00-03:00" }),
  pr(30, { base: "develop", created_at: "2026-11-10T01:47:00-03:00" }),
  pr(31, { anomalies: [], created_at: "2026-11-11T01:47:00-03:00" }),
  run(1010, { conclusion: "failure", created_at: "2026-11-05T09:11:00-03:00", head: "release/v0.1.2", gates: [], annotations_complete: true, known_warning: true }),
  run(1011, { conclusion: "failure", created_at: "2026-11-05T09:10:59-03:00", head: "release/v0.1.1" }),
  run(1012, { conclusion: "timed_out", created_at: "2026-11-18T10:00:00-03:00", head: "release/v0.1.4", gates: ["gate-a", "gate-b"], annotations_complete: false }),
  run(1013, { conclusion: "cancelled", created_at: "2026-11-18T11:00:00-03:00" }),
  run(1020, { conclusion: "success", created_at: "2026-11-17T10:00:00-03:00", head: "release/v0.2.0", existing_prs: [301, 302] }),
  run(1021, { repo: "org/repo-c", conclusion: "success", created_at: "2026-11-18T10:00:00-03:00", head: "release/v0.2.1", existing_prs: [303] }),
];

const READINGS = [
  { key: "issue:org/repo-e:runs", kind: "issue", repo: "org/repo-e", part: "runs", run_id: null, error: "Synthetic budget exhausted" },
  { key: "issue:budget", kind: "issue", part: "budget", limit: 180, used: 180 },
  { key: "issue:org/repo-f:pulls", kind: "issue", repo: "org/repo-f", part: "pulls", error: "Synthetic budget exhausted" },
];

function day(mutate) {
  const doc = structuredClone(SAMPLE);
  mutate?.(doc.sources.pipeline, doc);
  return doc;
}

const DAYS = {
  sample: day(),
  extended: day((src) => src.records.push(...structuredClone(EXTRA))),
  partial: day((src) => {
    src.status = "partial";
    src.complete = false;
    src.last_success_at = EARLIER;
    // The sample's own issues go: the partial fixture is the design's, two
    // unconfirmed readings and a spent budget.
    src.records = src.records.filter((record) => record.kind !== "issue");
    src.records.push(...structuredClone(EXTRA), ...structuredClone(READINGS));
  }),
  partialFirst: day((src) => {
    src.status = "partial";
    src.complete = false;
    src.last_success_at = null;
    src.records = src.records.filter((record) => record.part !== "budget");
    src.records.push({ key: "issue:budget", kind: "issue", part: "budget", limit: 120 });
  }),
  noGenerated: day((src, doc) => {
    delete doc.generated_at;
    src.last_success_at = "2026-11-12T09:10:30-03:00";
    src.records.push(...structuredClone(EXTRA));
  }),
  neither: day((src, doc) => {
    delete doc.generated_at;
    src.last_success_at = null;
    src.records.push(...structuredClone(EXTRA));
  }),
  notCollected: day((src) => {
    src.status = "not_collected";
    src.complete = false;
    src.last_attempt_at = null;
    src.last_success_at = null;
    src.error = null;
    src.records = [];
  }),
};

// The builders turn a refused link into null before it leaves the server. A
// hostile link written straight into an answer stands for one that skipped
// them, which the page must still refuse on its own.
const AFTER_SUMMARY = {
  extended: (summary) => {
    const records = summary.sources.pipeline.records;
    records.find((r) => r.key === "run:org/repo-a:1012").link = "javascript:alert(1)";
    records.find((r) => r.key === "run:org/repo-c:1021").existing_prs[0].link = "http://github.com/org/repo-c/pull/303";
  },
};

function summaryOf(name) {
  const parsed = readSnapshotDocument(DAYS[name]);
  assert.ok(parsed.ok, `day ${name} parses: ${parsed.reason}`);
  assert.equal(parsed.snapshot.pipeline.dropped, 0, `day ${name} drops no pipeline record`);
  const summary = summarizeSnapshot(parsed.snapshot, SETTINGS);
  AFTER_SUMMARY[name]?.(summary);
  return JSON.parse(JSON.stringify({
    available: true,
    pathId: "path-pipeline",
    revision: `rev-${name}`,
    generatedAt: summary.generatedAt,
    sources: summary.sources,
    comparison: summary.comparison,
  }));
}

// --- Browser plumbing ---
const browser = await chromium.launch();
let step = "start";
let context;
let page;
const pageErrors = [];
const state = { work: true, snapshot: () => summaryOf("sample"), snapshotGets: 0 };

async function openContext({ width = 1440 } = {}) {
  if (context) await context.close().catch(() => {});
  context = await browser.newContext({ viewport: { width, height: 1000 }, timezoneId: "America/Sao_Paulo", locale: "pt-BR" });
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on("pageerror", (error) => pageErrors.push(`${step}: ${error.message}`));
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "GET" && path === "/api/work/snapshot") {
      state.snapshotGets += 1;
      return route.fulfill({ json: state.snapshot() });
    }
    if (await answerShared(route, { capabilities: { work: state.work }, readOnly: false })) return;
    return failUnknown(route);
  });
}

async function eventually(check, label, timeout = 8000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
    } catch (error) {
      last = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  assert.fail(`${step}: ${label}${last ? ` (${last.message})` : ""}`);
}

const screen = () => page.locator('section[data-screen-label="Esteira"]');
const panel = (id) => page.locator(`[data-pipeline-panel="${id}"]`);
const panelRows = (id) => panel(id).locator('[role="row"][data-pipeline-row]');
const statusLabel = () => page.locator("[data-work-status-label]");
const nav = () => page.locator('aside[aria-label="Navegação principal"]:visible');

async function openScreen(name) {
  state.snapshot = () => summaryOf(name);
  await page.goto(`${base}/work/pipeline`);
  await screen().waitFor();
  await eventually(async () => (await page.locator("[data-work-status]").count()) === 1, `status line for ${name}`);
}

async function panelOrder() {
  return page.locator("[data-pipeline-panel]").evaluateAll((els) => els.map((el) => el.getAttribute("data-pipeline-panel")));
}

async function cells(id) {
  return panelRows(id).evaluateAll((rows) =>
    rows.map((row) => Array.from(row.querySelectorAll('[role="cell"]')).map((cell) => cell.textContent)),
  );
}

async function rowKeys(id) {
  return panelRows(id).evaluateAll((rows) => rows.map((row) => row.getAttribute("data-pipeline-row")));
}

async function heading(id) {
  return {
    title: await panel(id).locator("h2").textContent(),
    subtitle: (await panel(id).locator("[data-pipeline-subtitle]").count()) === 1
      ? await panel(id).locator("[data-pipeline-subtitle]").textContent()
      : null,
  };
}

async function countLine(id) {
  const line = panel(id).locator("[data-work-count-line]");
  return (await line.count()) === 1 ? line.textContent() : null;
}

async function emptyOf(id) {
  const block = panel(id).locator("[data-work-empty]");
  if ((await block.count()) === 0) return null;
  const [title, body] = await block.locator("p").allTextContents();
  return { title, body };
}

async function headers(id) {
  return panel(id).locator('[role="columnheader"]').allTextContents();
}

// The colour a row is drawn in against what --text and --text-2 resolve to,
// read from probes in the same place so both go through the same cascade.
async function rowTone(locator) {
  return locator.evaluate((row) => {
    const probe = (value) => {
      const el = document.createElement("span");
      el.style.color = value;
      row.parentElement.appendChild(el);
      const color = getComputedStyle(el).color;
      el.remove();
      return color;
    };
    const color = getComputedStyle(row).color;
    if (color === probe("var(--text-2)")) return "secondary";
    if (color === probe("var(--text)")) return "primary";
    return color;
  });
}

const SAMPLE_WAITING = ["org/repo-a", "release/example-a", "1 h", "CHG00000001", "20/11/2026 09:00", "Run 101"];
const SAMPLE_ANOMALY = ["org/repo-a", "PR #201", "release/example-a → main", "Pessoa", "19/11/2026, 07:30", "Release aberta há mais do que o limite"];

try {
  // --- The sample day ---
  step = "sample day";
  await openContext();
  state.snapshotGets = 0;
  await openScreen("sample");
  assert.equal(await page.locator('main[lang="pt-BR"][aria-label="Esteira"]').count(), 1, "the screen is Portuguese");
  assert.equal(await page.getByRole("heading", { level: 1, name: "Esteira", exact: true }).count(), 1, "title");
  await page.getByText("Trabalho · GitHub", { exact: true }).waitFor();
  await page.getByText(
    "GitHub Actions e PRs dos oito repositórios configurados: o que está parado, o que quebra o gitflow, o que falhou. O estado das CHGs não é consultado.",
    { exact: true },
  ).waitFor();
  // The line beside Atualizar dados shows the newest last_success_at across the sources (hou-0cn.24).
  assert.equal(await page.locator("[data-work-updated]").textContent(), "Atualizado 19/11/2026, 09:10", "header update line");
  assert.equal(await page.locator("[data-work-header-actions]").count(), 1, "the header keeps a place for the refresh control");
  assert.equal(await page.getByRole("textbox").count(), 0, "no filter box on this screen");
  assert.equal(await statusLabel().textContent(), "● Coleta completa", "complete label");
  assert.equal(await page.locator("[data-work-status-time]").textContent(), "Última atualização 19/11/2026, 09:10", "last update");
  assert.equal(await page.locator("[data-work-left-scope]").count(), 0, "no left-the-scope sentence on this screen");
  assert.equal(await page.locator('[data-work-status] a').count(), 0, "no source link on this screen");
  assert.equal(await page.locator("[data-work-note]").count(), 0, "a complete source has no note");
  assert.deepEqual(await panelOrder(), ["waiting", "anomalies", "failures", "existing-prs"], "four panels; Leituras não confirmadas only while partial");

  assert.deepEqual(await heading("waiting"), { title: "Runs em waiting", subtitle: "mais antigos primeiro" }, "waiting heading");
  assert.deepEqual(await headers("waiting"), ["Repositório", "Release / branch", "Idade", "CHGs", "Agendamento", "Run"], "waiting columns");
  assert.equal(await countLine("waiting"), "1 de 1 registros", "waiting count line");
  assert.deepEqual(await cells("waiting"), [SAMPLE_WAITING], "the sample's waiting run");
  const runLink = panelRows("waiting").nth(0).getByRole("link", { name: "Run 101", exact: true });
  assert.equal(await runLink.getAttribute("href"), "https://github.com/org/repo-a/actions/runs/101", "the run links to github.com");
  assert.equal(await runLink.getAttribute("target"), "_blank", "the run link opens apart");

  assert.deepEqual(await heading("anomalies"), { title: "Anomalias de gitflow", subtitle: "PRs para main · mais novos primeiro" }, "anomalies heading");
  assert.deepEqual(await headers("anomalies"), ["Repositório", "PR", "Origem → destino", "Autor", "Aberto em", "Motivo"], "anomalies columns");
  assert.equal(await countLine("anomalies"), "1 de 1 registros", "anomalies count line");
  assert.deepEqual(await cells("anomalies"), [SAMPLE_ANOMALY], "the sample's anomaly, a human author worded Pessoa");
  assert.equal(
    await panelRows("anomalies").nth(0).getByRole("link", { name: "PR #201", exact: true }).getAttribute("href"),
    "https://github.com/org/repo-a/pull/201",
    "the pull request links to github.com",
  );

  assert.deepEqual(
    await heading("failures"),
    { title: "Falhas recentes", subtitle: "últimos 14 dias · seis runs mais novos de cada repositório" },
    "failures heading",
  );
  assert.equal(await countLine("failures"), null, "an empty panel has no count line");
  assert.deepEqual(await emptyOf("failures"), {
    title: "Nenhum registro nesta coleta",
    body: "A coleta completa retornou 0 registros para o escopo configurado. É um zero confirmado.",
  }, "no failure in a complete collection");

  assert.deepEqual(
    await heading("existing-prs"),
    { title: "Já existe PR aberto", subtitle: "runs com sucesso que avisaram que já havia PR aberto" },
    "existing PRs heading",
  );
  assert.deepEqual(await emptyOf("existing-prs"), {
    title: "Nenhum aviso deste tipo",
    body: "No recorte de annotations do snapshot.",
  }, "the design's empty block for Já existe PR aberto");
  assert.equal(await rowTone(panelRows("waiting").nth(0)), "primary", "rows of a complete source are in the text colour");

  assert.deepEqual(
    await page.locator("[data-work-footer] span").allTextContents(),
    ["Lista vazia ou ausente não prova que não há trabalho.", "Links externos abrem apenas no ServiceNow configurado e em github.com."],
    "footer",
  );
  const entry = nav().getByRole("link", { name: "Esteira", exact: true });
  assert.equal(await entry.getAttribute("aria-current"), "page", "the frame entry is active");
  assert.equal(await entry.locator("[data-frame-count]").count(), 0, "the Esteira entry carries no count");
  assert.equal(await entry.getAttribute("href"), "/work/pipeline", "the entry opens the screen");
  await eventually(async () => (await nav().locator('[data-testid="frame-count-incidents"]').textContent()) === "2", "the frame's Incidentes count");
  assert.equal(state.snapshotGets, 1, "the screen and the frame share one snapshot read");

  // --- Extended: every boundary of table E on the screen ---
  step = "extended day";
  await openScreen("extended");
  assert.deepEqual(await rowKeys("waiting"), ["run:org/repo-a:1001", "run:org/repo-b:1005", "run:org/repo-a:101"], "waiting only, oldest first; the queued run is not listed");
  assert.deepEqual(await cells("waiting"), [
    ["org/repo-a", "release/v0.0.1001", "28 d", "CHG00000011", DASH, "Run 1001"],
    ["org/repo-b", "release/v0.0.1005", "19 d", "Não confirmados", "Não confirmados", "Run 1005"],
    SAMPLE_WAITING,
  ], "ages in days; an empty CHGs and Agendamento worded by annotations_complete");
  assert.equal(await countLine("waiting"), "3 de 3 registros", "waiting count line");

  assert.deepEqual(
    await rowKeys("anomalies"),
    ["pr:org/repo-a:201", "pr:org/repo-a:116", "pr:evil/repo-x:29", "pr:org/repo-a:28"],
    "base main with anomalies, newest first; develop and an empty anomaly list are not listed",
  );
  assert.deepEqual((await cells("anomalies")).slice(1), [
    ["org/repo-a", "PR #116", "release/v0.1.3 → main", "Bot", "09/11/2026, 11:38", "Mais de um PR para main · Release aberta há mais do que o limite"],
    ["evil/repo-x", "PR #29", "release/v0.1.29 → main", DASH, "02/10/2026, 01:47", "Release aberta há mais do que o limite"],
    ["org/repo-a", "PR #28", "dependabot/pip/example-9.0.3 → main", "Dependabot", "01/10/2026, 01:47", "Mais de um PR para main · Dependabot para main"],
  ], "Motivo in table E's order, Autor worded, unknown a dash");
  assert.equal(await panelRows("anomalies").nth(2).locator("a").count(), 0, "a pull request outside the configured owners has no anchor");

  assert.deepEqual(
    await rowKeys("failures"),
    ["run:org/repo-a:1012", "run:org/repo-a:1010"],
    "failure and timed_out within 14 days, newest first; 14 days and a second, and cancelled, are not listed",
  );
  assert.deepEqual(await cells("failures"), [
    ["org/repo-a", "release/v0.1.4", "18/11/2026, 10:00", "gate-a · gate-b", "Run 1012"],
    ["org/repo-a", "release/v0.1.2", "05/11/2026, 09:11", "Sem código nas annotationsAviso conhecido, não bloqueante", "Run 1010"],
  ], "Criado em, Gate joined, no gate with annotations complete, the known warning line");
  assert.equal(
    await panelRows("failures").nth(1).locator("[data-pipeline-gate-note]").textContent(),
    "Aviso conhecido, não bloqueante",
    "the known warning is its own line",
  );
  assert.equal(await panelRows("failures").nth(0).locator("[data-pipeline-gate-note]").count(), 0, "no line without known_warning");
  assert.equal(await panelRows("failures").nth(0).locator("a").count(), 0, "a hostile run link that skipped the builders has no anchor");
  assert.equal(await panelRows("failures").nth(0).locator('[role="cell"]').nth(4).textContent(), "Run 1012", "and renders as text");

  assert.deepEqual(await headers("existing-prs"), ["Repositório", "Release / branch", "PRs", "Run"], "existing PRs columns");
  assert.deepEqual(await rowKeys("existing-prs"), ["run:org/repo-c:1021", "run:org/repo-a:1020"], "success with existing_prs, newest first");
  assert.deepEqual(await cells("existing-prs"), [
    ["org/repo-c", "release/v0.2.1", "#303", "Run 1021"],
    ["org/repo-a", "release/v0.2.0", "#301#302", "Run 1020"],
  ], "each number of existing_prs");
  const prLinks = panelRows("existing-prs").nth(1).locator('[role="cell"]').nth(2).getByRole("link");
  assert.deepEqual(
    await prLinks.evaluateAll((links) => links.map((a) => [a.textContent, a.getAttribute("href")])),
    [["#301", "https://github.com/org/repo-a/pull/301"], ["#302", "https://github.com/org/repo-a/pull/302"]],
    "each number links to that pull request in the run's repository",
  );
  assert.equal(await panelRows("existing-prs").nth(0).locator('[role="cell"]').nth(2).locator("a").count(), 0, "an http: link renders as text");
  assert.equal(await page.locator('a[href^="javascript:"], a[href^="http:"]').count(), 0, "no anchor to a refused link on the page");
  assert.deepEqual(await panelOrder(), ["waiting", "anomalies", "failures", "existing-prs"], "a complete source still has four panels");

  // --- The partial fixture: note, historical counts, the fifth panel ---
  step = "partial day";
  await openScreen("partial");
  assert.equal(await statusLabel().textContent(), "◐ Coleta parcial", "partial label");
  assert.equal(
    await page.locator("[data-work-note]").textContent(),
    "A coleta foi parcial; o último snapshot completo foi mantido e aparece como histórico.",
    "partial note",
  );
  assert.deepEqual(await panelOrder(), ["waiting", "anomalies", "failures", "existing-prs", "readings"], "Leituras não confirmadas is the last panel");
  assert.equal(await countLine("waiting"), "3 de 3 registros históricos · total não confirmado", "historical count line");
  assert.equal(await countLine("anomalies"), "4 de 4 registros históricos · total não confirmado", "historical count line, anomalies");
  assert.deepEqual(await heading("readings"), {
    title: "Leituras não confirmadas",
    subtitle: "orçamento de chamadas: 180 de 180 usadas nesta coleta",
  }, "the budget line belongs to the last panel");
  assert.deepEqual(await headers("readings"), ["Repositório", "Leitura", "Motivo"], "readings columns");
  assert.deepEqual(await cells("readings"), [
    ["org/repo-e", "runs", "Synthetic budget exhausted"],
    ["org/repo-f", "pulls", "Synthetic budget exhausted"],
  ], "snapshot order, the budget issue not a row");
  assert.equal(await countLine("readings"), "2 de 2 registros históricos · total não confirmado", "the budget issue is not counted");
  assert.equal(await page.locator('[data-pipeline-row="issue:budget"]').count(), 0, "no row for the budget issue anywhere");
  assert.equal(await rowTone(panelRows("waiting").nth(0)), "secondary", "historical rows are in the secondary colour");
  assert.equal(await rowTone(panelRows("readings").nth(0)), "secondary", "historical readings too");
  assert.deepEqual(await emptyOf("existing-prs"), null, "the partial day has existing PRs");

  // --- Partial, first attempt: minimum counts, the sample's own issues ---
  step = "first-attempt partial";
  await openScreen("partialFirst");
  assert.equal(
    await page.locator("[data-work-note]").textContent(),
    "Primeira tentativa, incompleta: a contagem exibida é um mínimo.",
    "first-attempt note",
  );
  assert.equal(await countLine("waiting"), "1 de 1+ registros · contagem mínima", "minimum count line");
  assert.deepEqual(await heading("readings"), {
    title: "Leituras não confirmadas",
    subtitle: "orçamento de chamadas: 120 de 120 usadas nesta coleta",
  }, "without used, N is the limit");
  assert.deepEqual(await cells("readings"), [
    ["org/repo-b", "pulls", "The read command did not finish."],
    ["org/repo-a", "annotations · Run 101", "The read command did not finish."],
  ], "Leitura with run_id when the record has one");
  assert.equal(await rowTone(panelRows("waiting").nth(0)), "primary", "rows of a first attempt are not historical");
  assert.deepEqual(await emptyOf("failures"), {
    title: "Nenhum registro nesta coleta",
    body: "Não há registros históricos para mostrar. O total não está confirmado.",
  }, "an empty panel of a source that is not complete");

  // --- No generated_at: ages from the source's last success ---
  step = "no generated_at";
  await openScreen("noGenerated");
  // The line beside Atualizar dados reads the sources' last_success_at, not generated_at (hou-0cn.24).
  assert.equal(await page.locator("[data-work-updated]").count(), 1, "the update line stays without generated_at");
  assert.deepEqual(
    (await cells("waiting")).map((row) => row[2]),
    ["21 d", "12 d", DASH],
    "ages measured against last_success_at; a run created after it is a dash",
  );
  assert.deepEqual(
    await rowKeys("failures"),
    ["run:org/repo-a:1012", "run:org/repo-a:1010", "run:org/repo-a:1011"],
    "the 14 days measured against last_success_at",
  );

  // --- Neither: ages are dashes, every failed run is listed ---
  step = "no instant";
  await openScreen("neither");
  assert.deepEqual((await cells("waiting")).map((row) => row[2]), [DASH, DASH, DASH], "with neither, an age is a dash");
  assert.deepEqual(
    await rowKeys("failures"),
    ["run:org/repo-a:1012", "run:org/repo-a:1010", "run:org/repo-a:1011"],
    "with neither, every failed run is listed",
  );
  assert.deepEqual(
    await heading("failures"),
    { title: "Falhas recentes", subtitle: "seis runs mais novos de cada repositório" },
    "no window is claimed without an instant",
  );

  // --- Not collected: every panel says so, no count line ---
  step = "not collected";
  await openScreen("notCollected");
  assert.equal(await statusLabel().textContent(), "○ Não coletado", "not collected label");
  assert.equal(await page.locator("[data-work-status-time]").textContent(), "Última atualização —", "the time is a dash");
  assert.deepEqual(await panelOrder(), ["waiting", "anomalies", "failures", "existing-prs"], "four panels");
  for (const id of ["waiting", "anomalies", "failures", "existing-prs"]) {
    assert.deepEqual(await emptyOf(id), {
      title: "Ainda não coletado",
      body: "Nenhuma tentativa utilizável até agora. O total é desconhecido, não zero.",
    }, `${id}: not collected`);
    assert.equal(await countLine(id), null, `${id}: no count line`);
  }

  // --- The snapshot turns unreadable: the held panels read as historical ---
  step = "historical snapshot";
  await openScreen("extended");
  assert.equal(await rowTone(panelRows("waiting").nth(0)), "primary", "before the failure");
  state.snapshot = () => ({ available: false, pathId: "path-pipeline", reason: "unreadable" });
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await eventually(async () => (await statusLabel().textContent()) === "◌ Histórico", "◌ Histórico");
  await page.locator('[data-work-notice="historical"]').waitFor();
  assert.equal(await panelRows("waiting").count(), 3, "the held rows stay");
  assert.equal(await countLine("waiting"), "3 de 3 registros históricos · total não confirmado", "historical count line");
  assert.equal(await rowTone(panelRows("waiting").nth(0)), "secondary", "held rows are in the secondary colour");
  assert.deepEqual(await panelOrder(), ["waiting", "anomalies", "failures", "existing-prs"], "a held complete source does not grow the fifth panel");

  // --- Sideways scroll inside each table, never the document ---
  step = "table width";
  await openScreen("partial");
  for (const width of [1024, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await eventually(async () => {
      const box = await panel("anomalies").locator("[data-work-table-scroll]").evaluate((el) => el.scrollWidth > el.clientWidth + 1);
      return box;
    }, `the anomalies table scrolls sideways at ${width}`);
    const doc = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
    assert.ok(doc.scroll <= doc.client + 1, `the document does not scroll sideways at ${width}, saw ${JSON.stringify(doc)}`);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  for (const id of ["waiting", "anomalies", "failures", "existing-prs", "readings"]) {
    const fits = await panel(id).locator("[data-work-table-scroll]").evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
    assert.ok(fits, `${id}: no sideways scroll at 1440`);
  }

  // --- No snapshot, and work off ---
  step = "unavailable";
  state.snapshot = () => ({ available: false, pathId: "path-pipeline", reason: "missing" });
  await page.goto(`${base}/work/pipeline`);
  await page.locator('[data-work-notice="unavailable"]').waitFor();
  assert.equal(await screen().count(), 0, "no panels without data");

  step = "not configured";
  state.work = false;
  state.snapshotGets = 0;
  await page.goto(`${base}/work/pipeline`);
  await page.locator('[data-work-notice="unconfigured"]').waitFor();
  assert.equal(state.snapshotGets, 0, "no snapshot request while work is off");
  assert.equal(await page.getByRole("link", { name: "Esteira", exact: true }).count(), 0, "no Esteira entry while work is off");
  state.work = true;

  assert.deepEqual(pageErrors, [], "no uncaught page errors");
  console.log("PASS work-pipeline-ui: the five panels of table E over the sample day and the partial fixture, every boundary, links as text when refused, ages and the 14 days against generated_at then last_success_at, the budget line, historical rows, frame entry");
} catch (error) {
  console.error(`FAIL at step "${step}"`);
  throw error;
} finally {
  await browser.close();
}
