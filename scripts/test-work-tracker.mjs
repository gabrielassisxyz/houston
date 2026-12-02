// Browser test for /work/tracker, the Work tracker screen, in real Chromium.
// The snapshot summary is built by the app's own reader and summary
// (lib/snapshot-format.ts, lib/work-summary.ts, loaded without a build) from
// the sample day of scripts/fixtures/snapshot-full.json and from days derived
// from it here. Route interception serves the summary and the batch links
// route; the rest of the API is answered by scripts/lib/api-responders.mjs
// and an unplanned request fails by name.
//
// Covers: five panels of table D in order, each with its own state, note,
// count line or empty block, and an anchor; no status line of the screen's
// own; the columns of each panel; one links request for one story and one for
// ten, none more on a poll, and chunks of 50 past 50 stories; every wording
// of the Relacionados cell, its tooltip, and a request that failed; the cell
// as text with the number the row's only link; ?q= over the cell and never
// over sprint or quality; "Preparar item →" opening the draft screen; the
// frame entry.
//
// SCOTTY_TEST_TMP=/tmp/sct-h scripts/with-server.sh 3235 node scripts/test-work-tracker.mjs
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
const S = (n) => `STRY${String(n).padStart(8, "0")}`;

function story(n) {
  const record = structuredClone(SAMPLE.sources.work_tracker_stories.records[0]);
  record.key = `00000000000000000000000000${String(300 + n).padStart(6, "0")}`;
  record.number = S(n);
  record.title = `Synthetic story ${n}`;
  record.link = `https://example.com/rm_story.do?sys_id=${record.key}`;
  return record;
}

function day(mutate) {
  const doc = structuredClone(SAMPLE);
  if (mutate) mutate(doc.sources, doc);
  return doc;
}

const DAYS = {
  sample: day(),
  ten: day((src) => {
    src.work_tracker_stories.records = Array.from({ length: 10 }, (_, i) => story(i + 1));
  }),
  many: day((src) => {
    src.work_tracker_stories.records = Array.from({ length: 120 }, (_, i) => story(i + 1));
  }),
  // Each panel in another state of table A.
  states: day((src) => {
    Object.assign(src.work_tracker_bugs, { status: "partial", complete: false, last_success_at: null });
    Object.assign(src.work_tracker_tasks, {
      status: "not_collected", complete: false, last_attempt_at: null, last_success_at: null, error: null, records: [],
    });
    src.work_tracker_subtasks.records = [];
    Object.assign(src.ritms, { status: "error", complete: false, error: "Synthetic collection failure", last_success_at: EARLIER });
  }),
};

function summaryOf(name) {
  const parsed = readSnapshotDocument(DAYS[name]);
  assert.ok(parsed.ok, `day ${name} parses: ${parsed.reason}`);
  const summary = summarizeSnapshot(parsed.snapshot, SETTINGS);
  return JSON.parse(JSON.stringify({
    available: true,
    pathId: "path-tracker",
    revision: `rev-${name}`,
    generatedAt: summary.generatedAt,
    sources: summary.sources,
    comparison: summary.comparison,
  }));
}

// --- The batch links answers ---
const found = (epic, epics, beads, notes) => ({ ok: true, epic: epic === null ? null : { id: epic, title: `Synthetic ${epic}` }, epics, beads, notes });
const NOTHING = found(null, 0, 0, 0);
const TEN = {
  [S(1)]: found("EPIC-12", 1, 3, 2),
  [S(2)]: found(null, 0, 3, 2),
  [S(3)]: found("EPIC-12", 3, 4, 1),
  [S(4)]: found("EPIC-7", 1, 1, null),
  [S(5)]: NOTHING,
  [S(6)]: found(null, 0, 0, null),
  [S(7)]: { ok: false, reason: "Invalid identifier: synthetic reason" },
  [S(8)]: found(null, 0, 2, 0),
  [S(9)]: found(null, 0, 0, 3),
  // S(10) is missing from the answer.
};
const UNREADABLE = [{ id: "project-x", name: "repo-a", error: "timed out" }];
const EXPECTED_TEN = [
  { text: "Épico EPIC-12 · 3 beads · 2 notas", title: null },
  { text: "3 beads · 2 notas", title: null },
  { text: "Épico EPIC-12 +2 · 4 beads · 1 nota", title: null },
  { text: "Épico EPIC-7 · 1 bead", title: null },
  { text: "—", title: "Projeto ilegível: repo-a (timed out)" },
  { text: "—", title: "Projeto ilegível: repo-a (timed out)" },
  { text: "—", title: "Invalid identifier: synthetic reason" },
  { text: "2 beads · 0 notas", title: null },
  { text: "0 beads · 3 notas", title: null },
  { text: "—", title: "Projeto ilegível: repo-a (timed out)" },
];

// --- Browser plumbing ---
const browser = await chromium.launch();
let step = "start";
let context;
let page;
const pageErrors = [];
const state = {
  snapshot: () => summaryOf("sample"),
  links: (ids) => ({ results: Object.fromEntries(ids.map((id) => [id, NOTHING])), unreadable: [] }),
  linksStatus: 200,
  linksRequests: [],
  snapshotGets: 0,
};

async function openContext({ width = 1440 } = {}) {
  if (context) await context.close().catch(() => {});
  context = await browser.newContext({ viewport: { width, height: 1000 }, timezoneId: "America/Sao_Paulo", locale: "pt-BR" });
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on("pageerror", (error) => pageErrors.push(`${step}: ${error.message}`));
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "GET" && url.pathname === "/api/work/snapshot") {
      state.snapshotGets += 1;
      return route.fulfill({ json: state.snapshot() });
    }
    if (request.method() === "GET" && url.pathname === "/api/links") {
      const ids = url.searchParams.getAll("ids");
      state.linksRequests.push(ids);
      if (state.linksStatus !== 200) return route.fulfill({ status: state.linksStatus, json: { error: "synthetic failure" } });
      return route.fulfill({ json: state.links(ids) });
    }
    if (await answerShared(route, { capabilities: { work: true }, readOnly: false })) return;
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

const main = () => page.locator('main[lang="pt-BR"][aria-label="Work tracker"]');
const panel = (anchor) => page.locator(`section#${anchor}`);
const panelRows = (anchor) => panel(anchor).locator('[role="row"][data-record-key]');
const relatedCells = () => panel("tracker-stories").locator("[data-related-cell]");
const filterBox = () => page.getByRole("textbox", { name: "Filtrar registros" });

async function openDay(name, search = "") {
  state.snapshot = () => summaryOf(name);
  state.linksRequests = [];
  await page.goto(`${base}/work/tracker${search}`);
  await main().waitFor();
  await eventually(async () => (await page.locator("section[data-tracker-panel]").count()) === 5, `five panels for ${name}`);
}

async function cellsSettled(count) {
  await eventually(async () => {
    const states = await relatedCells().evaluateAll((els) => els.map((el) => el.dataset.relatedCell));
    return states.length === count && states.every((s) => s !== "loading");
  }, `${count} Relacionados cells settled`);
  return relatedCells().evaluateAll((els) => els.map((el) => ({ text: el.textContent, title: el.getAttribute("title") })));
}

async function panelHeading(anchor) {
  const heading = panel(anchor).locator("h2");
  const label = panel(anchor).locator("[data-work-status-label]");
  assert.equal(await label.count(), 1, `${anchor} states its own source in its heading`);
  return { title: await heading.textContent(), status: await label.textContent() };
}

async function emptyOf(anchor) {
  const block = panel(anchor).locator("[data-work-empty]");
  if ((await block.count()) === 0) return null;
  const [title, body] = await block.locator("p").allTextContents();
  return { title, body };
}

try {
  await openContext();

  // --- The sample day: the screen, its five panels, one links request ---
  step = "sample day";
  await openDay("sample");
  assert.equal(await page.locator("h1").textContent(), "Work tracker", "title");
  assert.equal(
    await main().locator("header p").first().textContent(),
    "Itens abertos atribuídos a você. Minhas RITMs inclui as ativas e as encerradas nos últimos 30 dias.",
    "lead",
  );
  assert.equal(await main().locator("header div.font-mono").first().textContent(), "Trabalho · ServiceNow · work tracker", "crumb");
  const action = main().locator("header").getByRole("link", { name: "Preparar item →" });
  assert.equal(await action.count(), 1, "the screen's action is Preparar item →");
  assert.equal(await action.getAttribute("href"), "/work/draft");
  assert.deepEqual(
    await page.locator("section[data-tracker-panel]").evaluateAll((els) => els.map((el) => el.id)),
    ["tracker-stories", "tracker-bugs", "tracker-tasks", "tracker-subtasks", "tracker-ritms"],
    "five panels in order, each with an anchor",
  );
  const headings = [];
  for (const anchor of ["tracker-stories", "tracker-bugs", "tracker-tasks", "tracker-subtasks", "tracker-ritms"]) {
    headings.push(await panelHeading(anchor));
  }
  assert.deepEqual(
    headings,
    ["Histórias", "Bugs", "Tarefas", "Subtarefas", "Minhas RITMs"].map((title) => ({ title, status: "● Coleta completa" })),
    "each panel states its own source",
  );
  assert.equal(await page.locator("[data-work-status-time]").count(), 0, "no status line of the screen's own");
  assert.equal(await page.locator("[data-work-left-scope]").count(), 0, "no left-the-scope line");
  assert.equal(await page.locator("[data-work-status-label]").count(), 5, "one state per panel, none besides");
  const columns = async (anchor) => panel(anchor).locator('[role="columnheader"]').allTextContents();
  assert.deepEqual(await columns("tracker-stories"), ["Número", "Título", "Estado", "Sprint", "Prioridade", "Qualidade", "Relacionados", "Atualizado em"]);
  for (const anchor of ["tracker-bugs", "tracker-tasks", "tracker-subtasks"]) {
    assert.deepEqual(await columns(anchor), ["Número", "Título", "Estado", "Sprint", "Prioridade", "Atualizado em"], `${anchor} columns`);
  }
  assert.deepEqual(await columns("tracker-ritms"), ["Número", "Item de catálogo", "Estado", "Aberta em", "Atualizado em"]);
  assert.deepEqual(
    await panelRows("tracker-stories").first().locator('[role="cell"]').allTextContents(),
    ["STRY00000001", "Synthetic story", "Work in progress", "sprint-a", "2 - High", "85%", "—", "19/11/2026 08:10:00"],
    "a story row",
  );
  assert.deepEqual(
    await panelRows("tracker-ritms").first().locator('[role="cell"]').allTextContents(),
    ["RITM00000001", "Example catalog item", "Open", "14/11/2026 09:00:00", "19/11/2026 08:30:00"],
    "a RITM row",
  );
  assert.equal(await panel("tracker-bugs").locator("[data-work-count-line]").textContent(), "1 de 1 registros", "a panel's count line");
  assert.deepEqual(await cellsSettled(1), [{ text: "—", title: null }], "nothing found: a dash with no tooltip");
  assert.deepEqual(state.linksRequests, [[S(1)]], "one links request for one story");
  // A snapshot poll bringing the same stories asks nothing new: once the
  // poll's answer is in and the network is idle again, no links request
  // followed it.
  const before = state.linksRequests.length;
  const polls = state.snapshotGets;
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await eventually(async () => state.snapshotGets > polls, "the snapshot is polled again");
  await page.waitForLoadState("networkidle");
  assert.equal(state.linksRequests.length, before, "no links request on a poll of the same stories");
  // The cell is text: the number keeps the row's only link out.
  const storyRow = panelRows("tracker-stories").first();
  assert.equal(await storyRow.locator("a").count(), 1, "one link in the story row");
  assert.equal(await storyRow.locator("a").textContent(), "STRY00000001", "the number is the link");
  assert.equal(await storyRow.locator("[data-related-cell] a, a [data-related-cell]").count(), 0, "the cell is not a link");
  const entry = page.locator('aside[aria-label="Navegação principal"]:visible').getByRole("link", { name: "Work tracker" });
  assert.equal(await entry.getAttribute("aria-current"), "page", "the frame entry is active");
  assert.equal(await entry.getAttribute("href"), "/work/tracker");

  // --- Ten stories: one request, every wording of the cell ---
  step = "ten stories";
  state.links = (ids) => ({
    results: Object.fromEntries(ids.filter((id) => id in TEN).map((id) => [id, TEN[id]])),
    unreadable: UNREADABLE,
  });
  await openDay("ten");
  assert.deepEqual(await cellsSettled(10), EXPECTED_TEN, "each wording of the Relacionados cell");
  assert.deepEqual(state.linksRequests, [Array.from({ length: 10 }, (_, i) => S(i + 1))], "one links request for ten stories");

  // --- The filter reads the cell and never sprint or quality ---
  step = "filter";
  await openDay("ten", "?q=epic-12");
  await cellsSettled(2);
  assert.deepEqual(
    await panelRows("tracker-stories").evaluateAll((els) => els.map((el) => el.querySelector('[role="cell"]').textContent)),
    [S(1), S(3)],
    "the filter matches what the Relacionados cell shows",
  );
  assert.equal(await panel("tracker-stories").locator("[data-work-count-line]").textContent(), "2 de 10 registros");
  assert.deepEqual(await emptyOf("tracker-bugs"), {
    title: "Nenhum registro corresponde ao filtro",
    body: 'Nada encontrado para "epic-12". Os registros continuam na coleta.',
  }, "a panel the filter empties");
  for (const term of ["sprint-a", "85%"]) {
    await openDay("sample", `?q=${encodeURIComponent(term)}`);
    assert.equal(await panelRows("tracker-stories").count(), 0, `"${term}" is not searched`);
  }
  await openDay("sample", "?q=example%20catalog");
  assert.equal(await panelRows("tracker-ritms").count(), 1, "a RITM's catalog item is searched");
  await panel("tracker-bugs").getByRole("button", { name: "Limpar filtro" }).click();
  await eventually(async () => (await filterBox().inputValue()) === "" && (await panelRows("tracker-bugs").count()) === 1, "Limpar filtro clears ?q=");

  // --- A request that failed: a dash with why ---
  step = "links request failed";
  state.linksStatus = 500;
  await openDay("sample");
  assert.deepEqual(
    await cellsSettled(1),
    [{ text: "—", title: "Não foi possível ler os relacionados (HTTP 500)." }],
    "a failed request reads as a dash with its reason",
  );
  state.linksStatus = 200;

  // --- More than 50 stories: chunks of 50 ---
  step = "chunks";
  state.links = (ids) => ({ results: Object.fromEntries(ids.map((id) => [id, found(null, 0, 1, null)])), unreadable: [] });
  await openDay("many");
  await eventually(async () => state.linksRequests.length === 3, "three links requests for 120 stories");
  assert.deepEqual(state.linksRequests.map((ids) => ids.length), [50, 50, 20], "chunks of 50");
  assert.deepEqual(state.linksRequests.flat(), Array.from({ length: 120 }, (_, i) => S(i + 1)), "every story asked once, in order");
  const many = await cellsSettled(120);
  assert.ok(many.every((cell) => cell.text === "1 bead"), "every chunk's answer reaches its rows");

  // --- Each panel with its own state ---
  step = "panel states";
  state.links = (ids) => ({ results: Object.fromEntries(ids.map((id) => [id, NOTHING])), unreadable: [] });
  await openDay("states");
  assert.deepEqual(await panelHeading("tracker-stories"), { title: "Histórias", status: "● Coleta completa" });
  assert.deepEqual(await panelHeading("tracker-bugs"), { title: "Bugs", status: "◐ Coleta parcial" });
  assert.equal(await panel("tracker-bugs").locator("[data-work-note]").textContent(), "Primeira tentativa, incompleta: a contagem exibida é um mínimo.");
  assert.equal(await panel("tracker-bugs").locator("[data-work-count-line]").textContent(), "1 de 1+ registros · contagem mínima");
  assert.deepEqual(await panelHeading("tracker-tasks"), { title: "Tarefas", status: "○ Não coletado" });
  assert.deepEqual(await emptyOf("tracker-tasks"), { title: "Ainda não coletado", body: "Nenhuma tentativa utilizável até agora. O total é desconhecido, não zero." });
  assert.deepEqual(await emptyOf("tracker-subtasks"), {
    title: "Nenhum registro nesta coleta",
    body: "A coleta completa retornou 0 registros para o escopo configurado. É um zero confirmado.",
  }, "a confirmed zero");
  assert.deepEqual(await panelHeading("tracker-ritms"), { title: "Minhas RITMs", status: "✕ Erro na coleta" });
  assert.equal(await panel("tracker-ritms").locator("[data-work-note]").textContent(), "A última coleta falhou. Registros exibidos, se houver, são históricos e podem ter mudado.");
  assert.equal(await panel("tracker-stories").locator("[data-work-note]").count(), 0, "a complete panel has no note");

  // --- The action opens the draft screen ---
  step = "action";
  await openDay("sample");
  await main().locator("header").getByRole("link", { name: "Preparar item →" }).click();
  await page.waitForURL(`${base}/work/draft`);
  await page.locator('main[aria-label="Preparar item"], main[lang="pt-BR"]').first().waitFor();

  assert.deepEqual(pageErrors, [], "no uncaught page errors");
  console.log("PASS work-tracker: five panels in order with their own states and anchors, no status line of the screen's own, columns of table D, one links request for one story and for ten and none on a poll, chunks of 50, every wording of the Relacionados cell, the filter over the cell and never sprint or quality, a failed request, Preparar item →, frame entry");
} catch (error) {
  console.error(`FAIL at step "${step}"`);
  throw error;
} finally {
  await browser.close();
}
