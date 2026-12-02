// Browser test for /work/incidents, the Incidentes list, in real Chromium.
// The snapshot summary is built by the app's own reader and summary
// (lib/snapshot-format.ts, lib/work-summary.ts, loaded without a build) from
// the sample day of scripts/fixtures/snapshot-full.json and from days derived
// from it here: extended, partial, first-attempt partial, dropped, confirmed
// empty, not collected, error, session expired and no reference. Route
// interception serves each one; the rest of the API is answered by
// scripts/lib/api-responders.mjs and an unplanned request fails by name.
//
// Covers: the eight columns of table D and the sideways scroll under 1108 px;
// ?q= and ?type= through a reload, Back and Forward, an unknown ?type= read
// as Todos, typing that adds one history entry and replaces it after; chip
// counts that apply the filter and not the chip; every empty wording of
// table A; the left-the-scope sentence only for a complete source with an
// available comparison; a link that fails the builders shown as text; alert
// text at 4.5:1 or better in light, dark and nord; the footer; the frame entry
// and its count; a row opening the detail with the list's filter and chip.
//
// SCOTTY_TEST_TMP=/tmp/sct-c scripts/with-server.sh 3215 node scripts/test-work-incidents.mjs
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
const KEY1 = "00000000000000000000000000000101";
const KEY2 = "00000000000000000000000000000102";
const KEY3 = "00000000000000000000000000000103";
const KEY4 = "00000000000000000000000000000104";
const EARLIER = "2026-11-18T09:10:30-03:00";

function day(mutate) {
  const doc = structuredClone(SAMPLE);
  if (mutate) mutate(doc.sources.incidents, doc);
  return doc;
}

const DAYS = {
  sample: day(),
  extended: day((src) => {
    src.records.push(
      {
        key: KEY3, number: "INC00000003", title: "Synthetic security incident", state: "New",
        link: "javascript:alert(1)", type: "security", service: "service-c", priority: "4 - Low",
        assignee: "Example assignee", opened_at: "16/11/2026 08:00:00", updated_at: "18/11/2026 10:00:00",
      },
      { key: KEY4, number: "INC00000004", title: "Synthetic incident with no extras", state: "New", link: "http://example.com/incident.do?sys_id=4" },
    );
  }),
  partial: day((src) => {
    src.status = "partial";
    src.complete = false;
    src.last_success_at = EARLIER;
  }),
  partialFirst: day((src) => {
    src.status = "partial";
    src.complete = false;
    src.last_success_at = null;
  }),
  dropped: day((src) => {
    src.records.push({ key: KEY3, title: "Synthetic record with no number", state: "New", link: "https://example.com/x" });
  }),
  empty: day((src, doc) => {
    src.records = [];
    doc.comparison = {
      snapshot_at: doc.generated_at,
      reference: "previous",
      reference_at: "2026-11-19T03:11:00-03:00",
      sources: { incidents: { available: true, records: {}, left: [] } },
    };
  }),
  notCollected: day((src) => {
    src.status = "not_collected";
    src.complete = false;
    src.last_attempt_at = null;
    src.last_success_at = null;
    src.error = null;
    src.records = [];
  }),
  error: day((src) => {
    src.status = "error";
    src.complete = false;
    src.error = "Synthetic collection failure";
    src.last_success_at = EARLIER;
    src.records = [];
  }),
  expired: day((src) => {
    src.status = "auth_expired";
    src.complete = false;
    src.error = "Synthetic session expiry";
    src.last_success_at = EARLIER;
  }),
  noReference: day((src, doc) => {
    doc.comparison = {
      snapshot_at: doc.generated_at,
      reference: null,
      sources: { incidents: { available: true, records: { [KEY2]: { kind: "same", changed: [], chronic: true } }, left: [] } },
    };
  }),
};

// The builders turn a refused link into null before it leaves the server. A
// hostile link written straight into an answer stands for one that skipped
// them, which the page must still refuse on its own.
const AFTER_SUMMARY = {
  extended: (summary) => {
    const record = summary.sources.incidents.records.find((r) => r.key === KEY4);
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
    pathId: "path-incidents",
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

async function openContext({ width = 1440, theme = "light" } = {}) {
  if (context) await context.close().catch(() => {});
  context = await browser.newContext({ viewport: { width, height: 1000 }, timezoneId: "America/Sao_Paulo", locale: "pt-BR" });
  await context.addInitScript((id) => {
    try {
      localStorage.setItem("bmus.theme", id);
    } catch {
      // about:blank has no storage; the theme only matters on the app's pages.
    }
  }, theme);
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
    // A row opens the detail, which asks for its incident; this script checks only the address.
    if (request.method() === "GET" && path.startsWith("/api/work/incidents/")) {
      return route.fulfill({ status: 404, json: { missing: true } });
    }
    if (await answerShared(route, { capabilities: { work: state.work }, readOnly: false })) return;
    return failUnknown(route);
  });
  if (theme !== "light") {
    await page.goto(`${base}/work/incidents`);
    await page.waitForFunction((id) => document.documentElement.dataset.theme === id, theme);
  }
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

const main = () => page.locator('main[lang="pt-BR"][aria-label="Incidentes"]');
const list = () => page.locator('section[data-screen-label="Incidentes"]');
const rows = () => page.locator('[role="row"][data-incident-key]');
const filterBox = () => page.getByRole("textbox", { name: "Filtrar registros" });
const chip = (id) => page.locator(`button[data-chip="${id}"]`);
const statusLabel = () => page.locator("[data-work-status-label]");
const frameCount = () => page.locator('aside[aria-label="Navegação principal"]:visible [data-testid="frame-count-incidents"]');
const searchOf = () => new URL(page.url()).searchParams;

async function openList(day, search = "") {
  state.snapshot = () => summaryOf(day);
  await page.goto(`${base}/work/incidents${search}`);
  await list().waitFor();
  await eventually(async () => (await page.locator("[data-work-status]").count()) === 1, `status line for ${day}`);
}

async function rowNumbers() {
  return rows().evaluateAll((els) => els.map((el) => el.querySelector('[role="cell"]').textContent));
}

async function chipCounts() {
  const out = {};
  for (const id of ["all", "business", "monitoring", "other"]) {
    out[id] = await chip(id).locator("[data-chip-count]").textContent();
  }
  return out;
}

async function waitRows(expected, label) {
  await eventually(async () => JSON.stringify(await rowNumbers()) === JSON.stringify(expected), `${label}: rows ${JSON.stringify(expected)}`);
}

async function waitText(locator, expected, label) {
  await eventually(async () => (await locator.count()) === 1 && (await locator.textContent()) === expected, `${label}: "${expected}"`);
}

async function emptyBlock() {
  const block = page.locator("[data-work-empty]");
  await block.waitFor();
  const [title, body] = await block.locator("p").allTextContents();
  return { title, body, clear: await block.getByRole("button", { name: "Limpar filtro" }).count() };
}

// The colour a CSS value paints in sRGB, read back from a canvas so oklch and
// var() resolve exactly as the page draws them; the background is the first
// opaque one up the tree.
async function paint(locator) {
  return locator.evaluate((el) => {
    // A value the canvas cannot parse leaves the sentinel in place and reads
    // as null, so an unparsed colour can never pass as black on both sides.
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
    let node = el;
    let bg = [255, 255, 255, 255];
    while (node) {
      const value = toRgba(getComputedStyle(node).backgroundColor);
      if (value !== null && value[3] === 255) {
        bg = value;
        break;
      }
      node = node.parentElement;
    }
    const root = getComputedStyle(document.documentElement);
    const lum = ([r, g, b]) => {
      const f = (u) => {
        const v = u / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const fg = toRgba(getComputedStyle(el).color);
    if (fg === null) return { fg, bg, ratio: 0, alert: null, text: null, text2: null };
    const hi = Math.max(lum(fg), lum(bg));
    const lo = Math.min(lum(fg), lum(bg));
    return {
      fg,
      bg,
      ratio: (hi + 0.05) / (lo + 0.05),
      alert: toRgba(root.getPropertyValue("--alert").trim()),
      text: toRgba(root.getPropertyValue("--text").trim()),
      text2: toRgba(root.getPropertyValue("--text-2").trim()),
    };
  });
}

async function assertAlertText(locator, label) {
  const p = await paint(locator);
  assert.ok(p.fg !== null && p.alert !== null, `${label}: the text and the alert colours resolve`);
  assert.deepEqual(p.fg, p.alert, `${label}: drawn in the alert colour, saw ${p.fg} against ${p.alert}`);
  assert.ok(p.ratio >= 4.5, `${label}: alert text reaches 4.5:1, saw ${p.ratio.toFixed(2)} (${p.fg} on ${p.bg})`);
}

try {
  // --- /work redirects to the list ---
  step = "/work redirect";
  const raw = await fetch(`${base}/work`, { redirect: "manual" });
  assert.ok([307, 308].includes(raw.status), `/work is a redirect, saw ${raw.status}`);
  assert.equal(new URL(raw.headers.get("location") ?? "/", base).pathname, "/work/incidents", "/work targets /work/incidents");
  await raw.arrayBuffer().catch(() => {});

  // --- The sample day: header, status line, columns, rows, chips, footer, frame ---
  step = "sample day";
  await openContext({ width: 1440 });
  state.snapshotGets = 0;
  await openList("sample");
  await main().waitFor();
  assert.equal(await page.getByRole("heading", { level: 1, name: "Incidentes", exact: true }).count(), 1, "title");
  await page.getByText("Incidentes abertos da squad. Clique em uma linha para ver o detalhe sem sair do Houston.", { exact: true }).waitFor();
  await page.getByText("Trabalho · ServiceNow", { exact: true }).waitFor();
  // The line beside Atualizar dados shows the newest last_success_at across the sources (hou-0cn.24).
  await waitText(page.locator("[data-work-updated]"), "Atualizado 19/11/2026, 09:10", "header update line");
  assert.equal(await page.locator("[data-work-header-actions]").count(), 1, "the header keeps a place for the refresh control");
  assert.equal(await filterBox().getAttribute("placeholder"), "Número, tipo, descrição, responsável...", "filter placeholder");
  assert.equal(await statusLabel().textContent(), "● Coleta completa", "complete label");
  assert.equal(await statusLabel().getAttribute("data-tone"), "muted", "complete is muted");
  assert.equal(await page.locator("[data-work-status-time]").textContent(), "Última atualização 19/11/2026, 09:10", "last update");
  assert.equal(await page.locator("[data-work-left-scope]").textContent(), "1 saiu do escopo desde ontem", "left the scope, singular, yesterday");
  const sourceLink = page.getByRole("link", { name: "Abrir fonte no ServiceNow ↗", exact: true });
  assert.equal(await sourceLink.getAttribute("href"), "https://example.com/incident_list.do?sysparm_query=scope-a", "source link");
  assert.equal(await sourceLink.getAttribute("target"), "_blank", "source link opens apart");
  assert.equal(await page.locator("[data-work-note]").count(), 0, "a complete source has no note");
  assert.deepEqual(
    await page.locator('[role="columnheader"]').allTextContents(),
    ["Número", "Descrição / serviço", "Tipo", "Estado", "Prioridade", "Responsável", "Aberto em", "Atualizado em"],
    "the eight columns of table D",
  );
  assert.deepEqual(await rowNumbers(), ["INC00000001", "INC00000002"], "snapshot order");
  const row1 = rows().nth(0);
  assert.deepEqual(
    (await row1.locator('[role="cell"]').allTextContents()),
    ["INC00000001", "Synthetic business incidentServiço: service-a", "Negócio", "In Progress", "2 - High", "Example assignee", "18/11/2026 09:00:00", "19/11/2026 08:45:00"],
    "row cells",
  );
  assert.equal(
    await row1.locator('[role="cell"]').first().getByRole("link").getAttribute("href"),
    `https://example.com/incident.do?sys_id=${KEY1}`,
    "the number links out when its link passes",
  );
  assert.equal(await row1.locator("[data-chronic]").count(), 0, "a new record is not chronic");
  const chronic = rows().nth(1).locator("[data-chronic]");
  assert.equal(await chronic.textContent(), "crônico", "chronic tag");
  assert.equal(await chronic.getAttribute("title"), "Visto localmente desde 17/11/2026 14:00:00", "chronic tooltip with opened_at as exported");
  assert.equal(await rows().nth(1).locator('[role="cell"]').nth(2).textContent(), "Monitoração", "monitoring is Monitoração");
  assert.deepEqual(await chipCounts(), { all: "2", business: "1", monitoring: "1", other: "0" }, "chip counts");
  assert.equal(await chip("all").getAttribute("aria-pressed"), "true", "Todos by default");
  assert.equal(await page.locator("[data-work-count-line]").textContent(), "2 de 2 registros", "count line");
  assert.deepEqual(
    await page.locator("[data-work-footer] span").allTextContents(),
    ["Lista vazia ou ausente não prova que não há trabalho.", "Links externos abrem apenas no ServiceNow configurado e em github.com."],
    "footer",
  );
  const entry = page.locator('aside[aria-label="Navegação principal"]:visible').getByRole("link", { name: /^Incidentes/ });
  assert.equal(await entry.getAttribute("aria-current"), "page", "the frame entry is active");
  await eventually(async () => (await frameCount().textContent()) === "2", "frame count is the number");
  assert.equal(state.snapshotGets, 1, "the list and the frame count share one snapshot read");
  assert.equal(await page.locator('[data-nav-group="trabalho"]:visible a').first().textContent(), "Incidentes2", "Incidentes is the first work entry");

  // --- Sideways scroll under 1108 px, never the document ---
  step = "table width";
  const scrollAt = () => page.locator("[data-work-table-scroll]").evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  const docAt = () => page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  let dims = await scrollAt();
  assert.ok(dims.scroll <= dims.client + 1, `no sideways scroll at 1440, saw ${JSON.stringify(dims)}`);
  for (const width of [1024, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await eventually(async () => {
      const d = await scrollAt();
      return d.scroll > d.client + 1;
    }, `the table scrolls sideways at ${width}`);
    const table = await page.locator('[role="table"]').boundingBox();
    assert.ok(table.width >= 1108, `the table keeps 1108 px at ${width}, saw ${table.width}`);
    const doc = await docAt();
    assert.ok(doc.scroll <= doc.client + 1, `the document does not scroll sideways at ${width}, saw ${JSON.stringify(doc)}`);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });

  // --- Typing: one history entry for the run, then replaced; Back and Forward ---
  step = "typing and history";
  await openList("sample");
  const before = await page.evaluate(() => history.length);
  await filterBox().pressSequentially("port");
  await eventually(async () => searchOf().get("q") === "port", "?q=port");
  assert.equal(await page.evaluate(() => history.length), before + 1, "the first keystroke adds one entry");
  await filterBox().pressSequentially("al");
  await eventually(async () => searchOf().get("q") === "portal", "?q=portal");
  assert.equal(await page.evaluate(() => history.length), before + 1, "later keystrokes replace that entry");
  await waitRows(["INC00000001"], "an opening value matches through searchText");
  assert.equal(await page.locator("[data-work-count-line]").textContent(), "1 de 2 registros", "count line under a filter");
  assert.deepEqual(await chipCounts(), { all: "1", business: "1", monitoring: "0", other: "0" }, "chip counts apply the filter");
  await page.goBack();
  await eventually(async () => searchOf().get("q") === null, "Back drops ?q=");
  await waitRows(["INC00000001", "INC00000002"], "Back restores the whole list");
  assert.equal(await filterBox().inputValue(), "", "Back empties the box");
  await page.goForward();
  await eventually(async () => (await filterBox().inputValue()) === "portal", "Forward restores the box");
  await waitRows(["INC00000001"], "Forward restores the filter");

  // --- A filter with no match, and Limpar filtro ---
  step = "no match";
  await filterBox().fill("primary");
  await eventually(async () => searchOf().get("q") === "primary", "?q=primary");
  let empty = await emptyBlock();
  assert.deepEqual(empty, {
    title: "Nenhum registro corresponde ao filtro",
    body: 'Nada encontrado para "primary". Os registros continuam na coleta.',
    clear: 1,
  }, "attributes are not searched; the filter's empty block");
  assert.equal(await page.locator('[role="table"]').count(), 0, "no table when nothing matches");
  assert.equal(await page.locator("[data-work-count-line]").textContent(), "0 de 2 registros", "count line with nothing shown");
  await page.getByRole("button", { name: "Limpar filtro", exact: true }).click();
  await eventually(async () => searchOf().get("q") === null, "Limpar filtro drops ?q=");
  await waitRows(["INC00000001", "INC00000002"], "Limpar filtro shows every row");
  assert.equal(await filterBox().inputValue(), "", "Limpar filtro empties the box");

  // --- Chips: push, counts ignore the chip, Back, reload, unknown ?type= ---
  step = "chips";
  await openList("sample");
  const beforeChip = await page.evaluate(() => history.length);
  await chip("monitoring").click();
  await eventually(async () => searchOf().get("type") === "monitoring", "?type=monitoring");
  assert.equal(await page.evaluate(() => history.length), beforeChip + 1, "a chip pick adds one entry");
  await waitRows(["INC00000002"], "the chip narrows the rows");
  assert.equal(await chip("monitoring").getAttribute("aria-pressed"), "true", "Monitoração pressed");
  assert.deepEqual(await chipCounts(), { all: "2", business: "1", monitoring: "1", other: "0" }, "chip counts ignore the chip");
  assert.equal(await page.locator("[data-work-count-line]").textContent(), "1 de 2 registros", "count line under a chip");
  await chip("other").click();
  await eventually(async () => searchOf().get("type") === "other", "?type=other");
  empty = await emptyBlock();
  assert.deepEqual(empty, { title: "Nenhum registro deste tipo", body: "Os outros tipos continuam na coleta.", clear: 0 }, "a chip with no record");
  await page.goBack();
  await eventually(async () => searchOf().get("type") === "monitoring", "Back returns to the previous chip");
  await waitRows(["INC00000002"], "Back restores the chip's rows");
  await page.reload();
  await waitRows(["INC00000002"], "a reload keeps the chip");
  assert.equal(await chip("monitoring").getAttribute("aria-pressed"), "true", "a reload keeps Monitoração pressed");
  await openList("sample", "?type=bogus");
  await waitRows(["INC00000001", "INC00000002"], "an unknown ?type= shows every row");
  assert.equal(await chip("all").getAttribute("aria-pressed"), "true", "an unknown ?type= reads as Todos");
  await openList("sample", "?q=portal&type=monitoring");
  empty = await emptyBlock();
  assert.equal(empty.title, "Nenhum registro deste tipo", "a chip that empties a filtered list is the chip's case");
  assert.deepEqual(await chipCounts(), { all: "1", business: "1", monitoring: "0", other: "0" }, "counts apply the filter, not the chip");
  await openList("sample", "?q=Portal&type=business");
  await page.reload();
  await waitRows(["INC00000001"], "?q= and ?type= survive a reload");
  assert.equal(await filterBox().inputValue(), "Portal", "the box shows ?q= after a reload");
  assert.equal(await chip("business").getAttribute("aria-pressed"), "true", "the chip shows ?type= after a reload");

  // --- A row opens the detail with the list's filter and chip; a link does not ---
  step = "row opens the detail";
  await openList("sample", "?q=synthetic&type=monitoring");
  await waitRows(["INC00000002"], "filtered to the monitoring incident");
  await rows().nth(0).locator('[role="cell"]').first().getByRole("link").evaluate((a) => a.addEventListener("click", (e) => e.preventDefault()));
  await rows().nth(0).locator('[role="cell"]').first().getByRole("link").click();
  assert.equal(new URL(page.url()).pathname, "/work/incidents", "a click on the number's link does not open the detail");
  await rows().nth(0).locator('[role="cell"]').nth(1).click();
  await eventually(async () => new URL(page.url()).pathname === `/work/incidents/${KEY2}`, "the row opens its detail");
  assert.equal(searchOf().get("q"), "synthetic", "the detail carries the filter");
  assert.equal(searchOf().get("type"), "monitoring", "the detail carries the chip");
  await page.goBack();
  await waitRows(["INC00000002"], "Back returns to the same filtered list");
  assert.equal(await filterBox().inputValue(), "synthetic", "Back keeps the filter");
  await rows().nth(0).focus();
  await page.keyboard.press("Enter");
  await eventually(async () => new URL(page.url()).pathname === `/work/incidents/${KEY2}`, "Enter on a focused row opens its detail");
  await page.goBack();
  await waitRows(["INC00000002"], "Back again");

  // --- Links that fail the builders are text; table C's Outros; dashes ---
  step = "extended day";
  await openList("extended");
  await waitRows(["INC00000001", "INC00000002", "INC00000003", "INC00000004"], "four records");
  const numberCell = (n) => rows().nth(n).locator('[role="cell"]').first();
  assert.equal(await numberCell(2).locator("a").count(), 0, "a javascript: link the builders refused renders with no anchor");
  assert.equal(await numberCell(2).textContent(), "INC00000003", "a javascript: link renders as text");
  assert.equal(await numberCell(3).locator("a").count(), 0, "a javascript: link that skipped the builders renders with no anchor");
  assert.equal(await numberCell(3).textContent(), "INC00000004", "a link that skipped the builders renders as text");
  assert.equal(await page.locator('a[href^="javascript:"], a[href^="http:"]').count(), 0, "no anchor to a refused link on the page");
  assert.deepEqual(
    await rows().nth(3).locator('[role="cell"]').allTextContents(),
    ["INC00000004", "Synthetic incident with no extras", "Outros", "New", "—", "—", "—", "—"],
    "an absent type is Outros, a field the record lacks is a dash, no service line",
  );
  assert.equal(await rows().nth(2).locator('[role="cell"]').nth(2).textContent(), "Outros", "an unknown type is Outros");
  assert.deepEqual(await chipCounts(), { all: "4", business: "1", monitoring: "1", other: "2" }, "Outros counts both");
  await chip("other").click();
  await waitRows(["INC00000003", "INC00000004"], "Outros chip");
  await filterBox().fill("outros");
  await waitRows(["INC00000003", "INC00000004"], "the type is searched as the list shows it");

  // --- Partial with an earlier success: note, historical count line, no comparison ---
  step = "partial day";
  await openList("partial");
  assert.equal(await statusLabel().textContent(), "◐ Coleta parcial", "partial label");
  assert.equal(await statusLabel().getAttribute("data-tone"), "primary", "partial is drawn in the text colour");
  assert.equal(await page.locator("[data-work-note]").textContent(), "A coleta foi parcial; o último snapshot completo foi mantido e aparece como histórico.", "partial note");
  assert.equal(await page.locator("[data-work-count-line]").textContent(), "2 de 2 registros históricos · total não confirmado", "historical count line");
  assert.equal(await page.locator("[data-work-left-scope]").textContent(), "Comparação indisponível.", "no comparison for a partial source");
  assert.equal(await page.locator("[data-chronic]").count(), 0, "no chronic mark without a complete source");
  await eventually(async () => (await frameCount().textContent()) === "—", "frame count is a dash");
  {
    const p = await paint(rows().nth(0));
    assert.deepEqual(p.fg, p.text2, "historical rows are drawn in the secondary colour");
  }

  // --- Partial, first attempt: the minimum count ---
  step = "first-attempt partial";
  await openList("partialFirst");
  assert.equal(await page.locator("[data-work-note]").textContent(), "Primeira tentativa, incompleta: a contagem exibida é um mínimo.", "first-attempt note");
  assert.equal(await page.locator("[data-work-count-line]").textContent(), "2 de 2+ registros · contagem mínima", "minimum count line");
  assert.equal(await page.locator("[data-work-status-time]").textContent(), "Última atualização 19/11/2026, 09:10", "the time of the last attempt");
  await eventually(async () => (await frameCount().textContent()) === "2+", "frame count is a minimum");
  {
    const p = await paint(rows().nth(0));
    assert.deepEqual(p.fg, p.text, "rows of a first attempt are not historical");
  }

  // --- A record the reader dropped ---
  step = "dropped";
  await openList("dropped");
  assert.equal(await statusLabel().textContent(), "◐ Coleta parcial", "dropped is partial");
  assert.equal(await page.locator("[data-work-note]").textContent(), "1 registro(s) inválido(s) descartado(s): a contagem exibida é um mínimo.", "dropped note");
  assert.equal(await page.locator("[data-work-left-scope]").textContent(), "Comparação indisponível.", "no comparison for a source with a dropped record");

  // --- Confirmed empty ---
  step = "confirmed empty";
  await openList("empty");
  assert.deepEqual(await emptyBlock(), {
    title: "Nenhum registro nesta coleta",
    body: "A coleta completa retornou 0 registros para o escopo configurado. É um zero confirmado.",
    clear: 0,
  }, "a confirmed zero");
  assert.equal(await page.locator("[data-work-left-scope]").textContent(), "0 saíram do escopo desde a coleta anterior (sem referência de ontem)", "zero, previous reference");
  assert.equal(await page.locator("[data-work-count-line]").textContent(), "0 de 0 registros", "count line of a confirmed zero");
  assert.deepEqual(await chipCounts(), { all: "0", business: "0", monitoring: "0", other: "0" }, "chips of a confirmed zero");
  assert.equal(await page.locator('[role="table"]').count(), 0, "no table for a confirmed zero");
  await eventually(async () => (await frameCount().textContent()) === "0", "frame count is zero");
  await openList("empty", "?q=anything");
  assert.equal((await emptyBlock()).title, "Nenhum registro nesta coleta", "a filter over nothing keeps the confirmed zero");

  // --- Not collected: no time, no sentence, unknown total ---
  step = "not collected";
  await openList("notCollected");
  assert.equal(await statusLabel().textContent(), "○ Não coletado", "not collected label");
  assert.equal(await page.locator("[data-work-status-time]").textContent(), "Última atualização —", "the time is a dash");
  assert.equal(await page.locator("[data-work-left-scope]").count(), 0, "nothing about the scope for a source not collected");
  assert.equal(await page.locator("[data-work-note]").count(), 0, "no note");
  assert.equal(await page.locator("[data-work-count-line]").textContent(), "Total desconhecido", "unknown total");
  assert.deepEqual(await chipCounts(), { all: "—", business: "—", monitoring: "—", other: "—" }, "unknown chip counts");
  assert.deepEqual(await emptyBlock(), {
    title: "Ainda não coletado",
    body: "Nenhuma tentativa utilizável até agora. O total é desconhecido, não zero.",
    clear: 0,
  }, "not collected");

  // --- Error with nothing held: the historical empty block ---
  step = "error";
  await openList("error");
  assert.equal(await statusLabel().textContent(), "✕ Erro na coleta", "error label");
  assert.equal(await statusLabel().getAttribute("data-tone"), "alert", "error is an alert");
  assert.equal(await page.locator("[data-work-note]").textContent(), "A última coleta falhou. Registros exibidos, se houver, são históricos e podem ter mudado.", "error note");
  assert.equal(await page.locator("[data-work-left-scope]").textContent(), "Comparação indisponível.", "no comparison after an error");
  assert.deepEqual(await emptyBlock(), {
    title: "Nenhum registro nesta coleta",
    body: "Não há registros históricos para mostrar. O total não está confirmado.",
    clear: 0,
  }, "a historical source with nothing");
  await assertAlertText(statusLabel(), "error label, light");

  // --- Session expired with records ---
  step = "session expired";
  await openList("expired");
  assert.equal(await statusLabel().textContent(), "⊘ Sessão expirada", "expired label");
  assert.equal(await page.locator("[data-work-note]").textContent(), "A última coleta falhou: a sessão precisa ser renovada fora do Houston. Registros exibidos, se houver, são históricos e podem ter mudado.", "expired note");
  assert.equal(await page.locator("[data-work-count-line]").textContent(), "2 de 2 registros históricos · total não confirmado", "expired count line");
  await assertAlertText(statusLabel(), "expired label, light");

  // --- A complete source with no reference ---
  step = "no reference";
  await openList("noReference");
  assert.equal(await page.locator("[data-work-left-scope]").textContent(), "Sem coleta anterior para comparar.", "no reference");
  assert.equal(await page.locator("[data-chronic]").count(), 0, "no chronic mark without a reference");

  // --- The snapshot turns unreadable: everything reads as historical ---
  step = "historical snapshot";
  await openList("sample");
  await waitRows(["INC00000001", "INC00000002"], "the sample day before the failure");
  state.snapshot = () => ({ available: false, pathId: "path-incidents", reason: "unreadable" });
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await eventually(async () => (await statusLabel().textContent()) === "◌ Histórico", "◌ Histórico");
  await page.locator('[data-work-notice="historical"]').getByText("⊘ Snapshot indisponível · histórico", { exact: true }).waitFor();
  assert.deepEqual(await rowNumbers(), ["INC00000001", "INC00000002"], "the held rows stay");
  assert.equal(await page.locator("[data-work-count-line]").textContent(), "2 de 2 registros históricos · total não confirmado", "historical count line");
  assert.equal(await page.locator("[data-work-left-scope]").textContent(), "Comparação indisponível.", "no comparison while historical");
  assert.equal(await page.locator("[data-chronic]").count(), 0, "no chronic mark while historical");
  await assertAlertText(page.locator('[data-work-notice="historical"] strong'), "historical banner, light");

  // --- Alert text in dark and nord ---
  for (const theme of ["dark", "nord"]) {
    step = `alert contrast ${theme}`;
    await openContext({ width: 1440, theme });
    await openList("error");
    await assertAlertText(statusLabel(), `error label, ${theme}`);
    await openList("expired");
    await assertAlertText(statusLabel(), `expired label, ${theme}`);
    await openList("sample");
    await waitRows(["INC00000001", "INC00000002"], `sample in ${theme}`);
    state.snapshot = () => ({ available: false, pathId: "path-incidents", reason: "unreadable" });
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await page.locator('[data-work-notice="historical"]').waitFor();
    await assertAlertText(page.locator('[data-work-notice="historical"] strong'), `historical banner, ${theme}`);
  }

  // --- No snapshot to read: unavailable, and not configured ---
  step = "unavailable";
  await openContext({ width: 1440 });
  state.snapshot = () => ({ available: false, pathId: "path-incidents", reason: "missing" });
  await page.goto(`${base}/work/incidents`);
  await page.locator('[data-work-notice="unavailable"]').waitFor();
  assert.deepEqual(
    await page.locator('[data-work-notice="unavailable"] p').allTextContents(),
    ["Snapshot indisponível", "O arquivo de snapshot não pôde ser lido."],
    "a snapshot never read",
  );
  assert.equal(await filterBox().count(), 0, "no filter box without data");
  assert.equal(await list().count(), 0, "no list without data");

  step = "not configured";
  state.work = false;
  state.snapshotGets = 0;
  await page.goto(`${base}/work/incidents`);
  await page.locator('[data-work-notice="unconfigured"]').waitFor();
  assert.deepEqual(
    await page.locator('[data-work-notice="unconfigured"] p').allTextContents(),
    ["A área de trabalho não está configurada.", "Defina snapshotPath no arquivo de configuração e reinicie o Houston."],
    "not configured",
  );
  assert.equal(state.snapshotGets, 0, "no snapshot request while work is off");
  assert.equal(await page.getByRole("link", { name: /^Incidentes/ }).count(), 0, "no Incidentes entry while work is off");
  await page.locator("[data-work-footer]").waitFor();
  state.work = true;

  assert.deepEqual(pageErrors, [], "no uncaught page errors");
  console.log("PASS work-incidents: columns and scroll, ?q= and ?type= through reload, Back and typing, chip counts, every empty wording and the left-the-scope rule of table A, refused links as text, alert contrast in light, dark and nord, footer, frame entry");
} catch (error) {
  console.error(`FAIL at step "${step}"`);
  throw error;
} finally {
  await browser.close();
}
