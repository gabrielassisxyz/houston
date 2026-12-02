// Browser test for /work/approvals (Aprovações) and /work/changes (CHGs), in
// real Chromium. The snapshot summary is built by the app's own reader and
// summary (lib/snapshot-format.ts, lib/work-summary.ts, loaded without a
// build) from the sample day of scripts/fixtures/snapshot-full.json and from
// days derived from it here: extended, confirmed empty and session expired.
// Route interception serves each one; the rest of the API is answered by
// scripts/lib/api-responders.mjs and an unplanned request fails by name.
//
// Covers, for both screens: the seven columns of table D with their second
// lines (the record type and the reference on Aprovações, the window's end
// as "até" on CHGs); the sentence "Nada é aprovado daqui"; ?q= through
// typing, a reload, Back and "Limpar filtro", searching the second lines and
// not what the table does not show; a dash for a missing field and a refused
// link as text; the confirmed zero, the session-expired state and the
// historical count line of table A; the frame entries, their place after
// Incidentes and their counts; the sideways scroll under the table's width.
//
// SCOTTY_TEST_TMP=/tmp/sct-g scripts/with-server.sh 3233 node scripts/test-work-approvals-changes.mjs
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
const APPROVAL_KEY = "00000000000000000000000000000801";
const CHANGE_KEY = "00000000000000000000000000000201";
const BARE_APPROVAL_KEY = "00000000000000000000000000000802";
const BARE_CHANGE_KEY = "00000000000000000000000000000202";
const EARLIER = "2026-11-18T09:10:30-03:00";

function day(mutate) {
  const doc = structuredClone(SAMPLE);
  if (mutate) mutate(doc);
  return doc;
}

const DAYS = {
  sample: day(),
  // A second record per source with only the required fields and a link the
  // builders refuse.
  extended: day((doc) => {
    doc.sources.approvals.records.push({
      key: BARE_APPROVAL_KEY, number: "CHG00000002", title: "Synthetic bare approval", state: "Requested",
      link: "javascript:alert(1)", record_type: "",
    });
    doc.sources.changes.records.push({
      key: BARE_CHANGE_KEY, number: "CHG00000002", title: "Synthetic bare change", state: "New",
      link: "http://example.com/change_request.do?sys_id=2",
    });
  }),
  empty: day((doc) => {
    doc.sources.approvals.records = [];
    doc.sources.changes.records = [];
    doc.comparison = {
      snapshot_at: doc.generated_at,
      reference: "previous",
      reference_at: "2026-11-19T03:11:00-03:00",
      sources: {
        approvals: { available: true, records: {}, left: [] },
        changes: { available: true, records: {}, left: [] },
      },
    };
  }),
  expired: day((doc) => {
    for (const name of ["approvals", "changes"]) {
      const src = doc.sources[name];
      src.status = "auth_expired";
      src.complete = false;
      src.error = "Synthetic session expiry";
      src.last_success_at = EARLIER;
    }
  }),
};

// The builders turn a refused link into null before it leaves the server. A
// hostile link written straight into an answer stands for one that skipped
// them, which the page must still refuse on its own.
const AFTER_SUMMARY = {
  extended: (summary) => {
    const record = summary.sources.approvals.records.find((r) => r.key === BARE_APPROVAL_KEY);
    record.link = "javascript:alert(2)";
  },
};

function summaryOf(name) {
  const parsed = readSnapshotDocument(DAYS[name]);
  assert.ok(parsed.ok, `day ${name} parses: ${parsed.reason}`);
  const summary = summarizeSnapshot(parsed.snapshot, SETTINGS);
  AFTER_SUMMARY[name]?.(summary);
  return JSON.parse(JSON.stringify({
    available: true,
    pathId: "path-approvals-changes",
    revision: `rev-${name}`,
    generatedAt: summary.generatedAt,
    sources: summary.sources,
    comparison: summary.comparison,
  }));
}

// What differs between the two screens; everything else is asserted the same way.
const SCREENS = [
  {
    id: "approvals",
    path: "/work/approvals",
    title: "Aprovações",
    lead: "Solicitações de aprovação de qualquer tipo de registro que esperam por você. Nada é aprovado daqui.",
    columns: ["Número / tipo", "Descrição / referência", "Estado", "Prioridade", "Responsável", "Aberto em", "Atualizado em"],
    minWidth: 1070,
    sourceHref: "https://example.com/sysapproval_approver_list.do?sysparm_query=scope-a",
    numberHref: `https://example.com/sysapproval_approver.do?sys_id=${APPROVAL_KEY}`,
    cells: ["CHG00000001change_request", "Synthetic changeReferência: CHG00000001", "Requested", "3 - Moderate", "Example assignee", "15/11/2026 10:00:00", "19/11/2026 08:00:00"],
    secondLines: ["change_request", "Referência: CHG00000001"],
    bareCells: ["CHG00000002", "Synthetic bare approval", "Requested", "—", "—", "—", "—"],
    // The record type is the first column's second line; a link is never searched.
    secondLineQuery: "CHANGE_request",
    hiddenQuery: "sysapproval",
  },
  {
    id: "changes",
    path: "/work/changes",
    title: "CHGs",
    lead: "Suas mudanças na fonte configurada, com a janela programada.",
    columns: ["Número", "Descrição", "Estado", "Prioridade", "Responsável", "Janela programada", "Atualizado em"],
    minWidth: 1010,
    sourceHref: "https://example.com/change_request_list.do?sysparm_query=scope-a",
    numberHref: `https://example.com/change_request.do?sys_id=${CHANGE_KEY}`,
    cells: ["CHG00000001", "Synthetic change", "Scheduled", "3 - Moderate", "Example assignee", "20/11/2026 09:00:00até 20/11/2026 11:00:00", "19/11/2026 08:00:00"],
    secondLines: ["até 20/11/2026 11:00:00"],
    bareCells: ["CHG00000002", "Synthetic bare change", "New", "—", "—", "—", "—"],
    // The window's end is the second line of the window cell; the service is not a column.
    secondLineQuery: "20/11/2026 11:00",
    hiddenQuery: "service-a",
  },
];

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

const sidebar = () => page.locator('aside[aria-label="Navegação principal"]:visible');
const rows = () => page.locator('[role="row"][data-record-key]');
const filterBox = () => page.getByRole("textbox", { name: "Filtrar registros" });
const statusLabel = () => page.locator("[data-work-status-label]");
const countLine = () => page.locator("[data-work-count-line]");
const leftScope = () => page.locator("[data-work-left-scope]");
const frameCount = (id) => sidebar().locator(`[data-testid="frame-count-${id}"]`);
const searchOf = () => new URL(page.url()).searchParams;

async function openScreen(screen, dayName, search = "") {
  state.snapshot = () => summaryOf(dayName);
  await page.goto(`${base}${screen.path}${search}`);
  await page.locator(`section[data-screen-label="${screen.title}"]`).waitFor();
  await eventually(async () => (await page.locator("[data-work-status]").count()) === 1, `status line of ${screen.id} on ${dayName}`);
}

async function rowNumbers() {
  return rows().evaluateAll((els) => els.map((el) => el.querySelector('[role="cell"] a, [role="cell"] span').textContent));
}

async function waitRows(expected, label) {
  await eventually(async () => JSON.stringify(await rowNumbers()) === JSON.stringify(expected), `${label}: rows ${JSON.stringify(expected)}`);
}

async function emptyBlock() {
  const block = page.locator("[data-work-empty]");
  await block.waitFor();
  const [title, body] = await block.locator("p").allTextContents();
  return { title, body, clear: await block.getByRole("button", { name: "Limpar filtro" }).count() };
}

// The colour an element paints next to the theme's alert and secondary text
// colours, all read back from a canvas so var() and oklch resolve as drawn.
async function paint(locator) {
  return locator.evaluate((el) => {
    const toRgba = (css) => {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#010203";
      ctx.fillStyle = css;
      if (ctx.fillStyle === "#010203") return null;
      ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    };
    const root = getComputedStyle(document.documentElement);
    return {
      fg: toRgba(getComputedStyle(el).color),
      alert: toRgba(root.getPropertyValue("--alert").trim()),
      text: toRgba(root.getPropertyValue("--text").trim()),
      text2: toRgba(root.getPropertyValue("--text-2").trim()),
    };
  });
}

async function checkSampleDay(screen) {
  step = `${screen.id}: sample day`;
  state.snapshotGets = 0;
  await openScreen(screen, "sample");
  await page.locator(`main[lang="pt-BR"][aria-label="${screen.title}"]`).waitFor();
  assert.equal(await page.getByRole("heading", { level: 1, name: screen.title, exact: true }).count(), 1, "title");
  await page.getByText(screen.lead, { exact: true }).waitFor();
  await page.getByText("Trabalho · ServiceNow", { exact: true }).waitFor();
  // The line beside Atualizar dados shows the newest last_success_at across the sources (hou-0cn.24).
  assert.equal(await page.locator("[data-work-updated]").textContent(), "Atualizado 19/11/2026, 09:10", "header update line");
  assert.equal(await filterBox().getAttribute("placeholder"), "Número, tipo, descrição, responsável...", "filter placeholder");
  assert.equal(await statusLabel().textContent(), "● Coleta completa", "complete label");
  assert.equal(await page.locator("[data-work-status-time]").textContent(), "Última atualização 19/11/2026, 09:10", "last update");
  assert.equal(await leftScope().textContent(), "Comparação indisponível.", "the sample comparison has no entry for this source");
  assert.equal(await page.locator("[data-work-note]").count(), 0, "a complete source has no note");
  const sourceLink = page.getByRole("link", { name: "Abrir fonte no ServiceNow ↗", exact: true });
  assert.equal(await sourceLink.getAttribute("href"), screen.sourceHref, "source link");
  assert.deepEqual(await page.locator('[role="columnheader"]').allTextContents(), screen.columns, "the seven columns of table D");
  await waitRows(["CHG00000001"], "the sample record");
  const row = rows().nth(0);
  assert.deepEqual(await row.locator('[role="cell"]').allTextContents(), screen.cells, "row cells");
  assert.deepEqual(await row.locator("[data-work-second-line]").allTextContents(), screen.secondLines, "second lines");
  assert.equal(await row.locator('[role="cell"]').first().getByRole("link").getAttribute("href"), screen.numberHref, "the number links out");
  assert.equal(await row.getAttribute("tabindex"), null, "a row opens nothing");
  assert.equal(await countLine().textContent(), "1 de 1 registros", "count line");
  {
    const p = await paint(row);
    assert.deepEqual(p.fg, p.text, "rows of a complete source are drawn in the text colour");
  }

  const entry = sidebar().getByRole("link", { name: new RegExp(`^${screen.title}`) });
  assert.equal(await entry.getAttribute("aria-current"), "page", "the frame entry is active");
  await eventually(async () => (await frameCount("approvals").textContent()) === "1", "Aprovações count is the number");
  await eventually(async () => (await frameCount("changes").textContent()) === "1", "CHGs count is the number");
  const labels = await sidebar().locator('[data-nav-group="trabalho"] a').evaluateAll((els) => els.map((el) => el.querySelector("span").textContent));
  const at = labels.indexOf("Incidentes");
  assert.ok(at >= 0, `Incidentes is a work entry, saw ${JSON.stringify(labels)}`);
  assert.deepEqual(labels.slice(at, at + 3), ["Incidentes", "Aprovações", "CHGs"], "Aprovações and CHGs follow Incidentes");
  assert.equal(state.snapshotGets, 1, "the screen and every frame count share one snapshot read");
}

async function checkFilter(screen) {
  step = `${screen.id}: filter`;
  await openScreen(screen, "sample");
  const before = await page.evaluate(() => history.length);
  await filterBox().pressSequentially("synth");
  await eventually(async () => searchOf().get("q") === "synth", "?q=synth");
  assert.equal(await page.evaluate(() => history.length), before + 1, "the first keystroke adds one entry");
  await filterBox().pressSequentially("etic");
  await eventually(async () => searchOf().get("q") === "synthetic", "?q=synthetic");
  assert.equal(await page.evaluate(() => history.length), before + 1, "later keystrokes replace that entry");
  await waitRows(["CHG00000001"], "the title matches");
  await page.reload();
  await waitRows(["CHG00000001"], "?q= survives a reload");
  assert.equal(await filterBox().inputValue(), "synthetic", "the box shows ?q= after a reload");
  await page.goBack();
  await eventually(async () => searchOf().get("q") === null, "Back drops ?q=");
  assert.equal(await filterBox().inputValue(), "", "Back empties the box");

  await openScreen(screen, "sample", `?q=${encodeURIComponent(screen.secondLineQuery)}`);
  await waitRows(["CHG00000001"], "a second line is searched, accents and case aside");
  assert.equal(await countLine().textContent(), "1 de 1 registros", "count line under a matching filter");

  await openScreen(screen, "sample", `?q=${encodeURIComponent(screen.hiddenQuery)}`);
  assert.deepEqual(await emptyBlock(), {
    title: "Nenhum registro corresponde ao filtro",
    body: `Nada encontrado para "${screen.hiddenQuery}". Os registros continuam na coleta.`,
    clear: 1,
  }, "what the table does not show is not searched");
  assert.equal(await page.locator('[role="table"]').count(), 0, "no table when nothing matches");
  await page.getByRole("button", { name: "Limpar filtro", exact: true }).click();
  await eventually(async () => searchOf().get("q") === null, "Limpar filtro drops ?q=");
  await waitRows(["CHG00000001"], "Limpar filtro shows the row");
  assert.equal(await filterBox().inputValue(), "", "Limpar filtro empties the box");
}

async function checkExtendedDay(screen) {
  step = `${screen.id}: extended day`;
  await openScreen(screen, "extended");
  await waitRows(["CHG00000001", "CHG00000002"], "snapshot order");
  const bare = rows().nth(1);
  assert.deepEqual(await bare.locator('[role="cell"]').allTextContents(), screen.bareCells, "a field the record lacks is a dash");
  assert.equal(await bare.locator("[data-work-second-line]").count(), 0, "no second line without its value");
  assert.equal(await bare.locator('[role="cell"]').first().locator("a").count(), 0, "a refused link renders with no anchor");
  assert.equal(await page.locator('a[href^="javascript:"], a[href^="http:"]').count(), 0, "no anchor to a refused link on the page");
  assert.equal(await countLine().textContent(), "2 de 2 registros", "count line of two");

  step = `${screen.id}: table width`;
  const scrollAt = () => page.locator("[data-work-table-scroll]").evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  const dims = await scrollAt();
  assert.ok(dims.scroll <= dims.client + 1, `no sideways scroll at 1440, saw ${JSON.stringify(dims)}`);
  await page.setViewportSize({ width: 390, height: 1000 });
  await eventually(async () => {
    const d = await scrollAt();
    return d.scroll > d.client + 1;
  }, "the table scrolls sideways at 390");
  const table = await page.locator('[role="table"]').boundingBox();
  assert.ok(table.width >= screen.minWidth, `the table keeps ${screen.minWidth} px at 390, saw ${table.width}`);
  const doc = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  assert.ok(doc.scroll <= doc.client + 1, `the document does not scroll sideways at 390, saw ${JSON.stringify(doc)}`);
  await page.setViewportSize({ width: 1440, height: 1000 });
}

async function checkConfirmedEmpty(screen) {
  step = `${screen.id}: confirmed empty`;
  await openScreen(screen, "empty");
  assert.deepEqual(await emptyBlock(), {
    title: "Nenhum registro nesta coleta",
    body: "A coleta completa retornou 0 registros para o escopo configurado. É um zero confirmado.",
    clear: 0,
  }, "a confirmed zero");
  assert.equal(await statusLabel().textContent(), "● Coleta completa", "a confirmed zero is complete");
  assert.equal(await leftScope().textContent(), "0 saíram do escopo desde a coleta anterior (sem referência de ontem)", "zero, previous reference");
  assert.equal(await page.locator('[role="table"]').count(), 0, "no table for a confirmed zero");
  assert.equal(await countLine().count(), 0, "the empty block stands in for the count line");
  await eventually(async () => (await frameCount(screen.id).textContent()) === "0", "frame count is zero");
  await openScreen(screen, "empty", "?q=anything");
  assert.equal((await emptyBlock()).title, "Nenhum registro nesta coleta", "a filter over nothing keeps the confirmed zero");
}

async function checkExpired(screen) {
  step = `${screen.id}: session expired`;
  await openScreen(screen, "expired");
  assert.equal(await statusLabel().textContent(), "⊘ Sessão expirada", "expired label");
  assert.equal(await statusLabel().getAttribute("data-tone"), "alert", "expired is an alert");
  {
    const p = await paint(statusLabel());
    assert.ok(p.fg !== null && p.alert !== null, "the label and the alert colours resolve");
    assert.deepEqual(p.fg, p.alert, "the expired label is drawn in the alert colour");
  }
  assert.equal(
    await page.locator("[data-work-note]").textContent(),
    "A última coleta falhou: a sessão precisa ser renovada fora do Houston. Registros exibidos, se houver, são históricos e podem ter mudado.",
    "expired note",
  );
  assert.equal(await page.locator("[data-work-status-time]").textContent(), "Última atualização 18/11/2026, 09:10", "the time of the last success");
  assert.equal(await leftScope().textContent(), "Comparação indisponível.", "no comparison for an expired source");
  await waitRows(["CHG00000001"], "the held record stays");
  assert.equal(await countLine().textContent(), "1 de 1 registros históricos · total não confirmado", "historical count line");
  {
    const p = await paint(rows().nth(0));
    assert.deepEqual(p.fg, p.text2, "historical rows are drawn in the secondary colour");
  }
  await eventually(async () => (await frameCount(screen.id).textContent()) === "—", "frame count is a dash");
  assert.equal(await frameCount(screen.id).getAttribute("data-label"), "Sessão expirada", "the frame count carries the expired state");
}

async function checkHistoricalSnapshot(screen) {
  step = `${screen.id}: historical snapshot`;
  await openScreen(screen, "sample");
  await waitRows(["CHG00000001"], "the sample day before the failure");
  state.snapshot = () => ({ available: false, pathId: "path-approvals-changes", reason: "unreadable" });
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await eventually(async () => (await statusLabel().textContent()) === "◌ Histórico", "◌ Histórico");
  await page.locator('[data-work-notice="historical"]').waitFor();
  assert.deepEqual(await rowNumbers(), ["CHG00000001"], "the held row stays");
  assert.equal(await countLine().textContent(), "1 de 1 registros históricos · total não confirmado", "historical count line");
  await eventually(async () => (await frameCount(screen.id).textContent()) === "1", "the held count stays the number");
}

try {
  await openContext({ width: 1440 });
  for (const screen of SCREENS) {
    await checkSampleDay(screen);
    await checkFilter(screen);
    await checkExtendedDay(screen);
    await checkConfirmedEmpty(screen);
    await checkExpired(screen);
    await checkHistoricalSnapshot(screen);
  }

  step = "not configured";
  await openContext({ width: 1440 });
  state.work = false;
  state.snapshotGets = 0;
  await page.goto(`${base}/work/approvals`);
  await page.locator('[data-work-notice="unconfigured"]').waitFor();
  assert.equal(await filterBox().count(), 0, "no filter box without data");
  assert.equal(await sidebar().getByRole("link", { name: /^Aprovações/ }).count(), 0, "no Aprovações entry while work is off");
  assert.equal(await sidebar().getByRole("link", { name: /^CHGs/ }).count(), 0, "no CHGs entry while work is off");
  await page.goto(`${base}/work/changes`);
  await page.locator('[data-work-notice="unconfigured"]').waitFor();
  assert.equal(state.snapshotGets, 0, "no snapshot request while work is off");
  state.work = true;

  assert.deepEqual(pageErrors, [], "no uncaught page errors");
  console.log("PASS work-approvals-changes: seven columns and second lines of table D, Nada é aprovado daqui, ?q= through typing, reload, Back and Limpar filtro, dashes and refused links, confirmed zero, session expired and historical count lines of table A, frame entries and counts, sideways scroll");
} catch (error) {
  console.error(`FAIL at step "${step}"`);
  throw error;
} finally {
  await browser.close();
}
