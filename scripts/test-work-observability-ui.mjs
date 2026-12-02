// Browser test for /work/observability, the Observabilidade screen, in real
// Chromium. The snapshot summary is built by the app's own reader and summary
// (lib/snapshot-format.ts, lib/work-summary.ts, loaded without a build) from
// the sample day of scripts/fixtures/snapshot-full.json and from days derived
// from it here: not collected, extended with an alert, a failed log block
// with no record, and a failed log block that kept an earlier success. Route
// interception serves each one; the rest of the API is answered by
// scripts/lib/api-responders.mjs and an unplanned request fails by name.
//
// Covers: the header, the three blocks each with its own state and time, the
// legend and the monitor note, the seven columns and their cells, the monitor
// states' weights and colours, a failed block's dashes and a historical
// block's muted cells, ?q= on the service name through a reload, Back and
// Limpar filtro, the not-collected and filter empty wordings, the sideways
// scroll under 820 px, a held snapshot, the frame entry and one snapshot read.
//
// SCOTTY_TEST_TMP=/tmp/sct-k scripts/with-server.sh 3241 node scripts/test-work-observability-ui.mjs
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

const DASH = "—";
const MINUS = "−";
const EARLIER = "2026-11-18T09:10:30-03:00";
const OBSERVABILITY = ["observability_logs", "observability_apm", "observability_monitors"];

// --- The days, all derived from the sample day ---
const SAMPLE = JSON.parse(fs.readFileSync(new URL("./fixtures/snapshot-full.json", import.meta.url), "utf8"));

function day(mutate) {
  const doc = structuredClone(SAMPLE);
  if (mutate) mutate(doc.sources);
  return doc;
}

const DAYS = {
  sample: day(),
  notCollected: day((sources) => {
    for (const key of OBSERVABILITY) {
      Object.assign(sources[key], {
        status: "not_collected",
        complete: false,
        last_attempt_at: null,
        last_success_at: null,
        error: null,
        records: [],
      });
    }
  }),
  extended: day((sources) => {
    sources.observability_logs.records.push({ service: "service-c", errors_last_hour: 3, errors_d1: 3, errors_d7: 0 });
    sources.observability_monitors.records.push({
      service: "service-c",
      monitors: [{ id: 1003, state: "Alert" }, { id: 1004, state: "No Data" }],
    });
  }),
  failedLogs: day((sources) => {
    Object.assign(sources.observability_logs, {
      status: "error",
      complete: false,
      error: "Synthetic collection failure",
      last_success_at: null,
      records: [],
    });
  }),
  heldLogs: day((sources) => {
    Object.assign(sources.observability_logs, {
      status: "error",
      complete: false,
      error: "Synthetic collection failure",
      last_success_at: EARLIER,
    });
  }),
};

function summaryOf(name) {
  const parsed = readSnapshotDocument(DAYS[name]);
  assert.ok(parsed.ok, `day ${name} parses: ${parsed.reason}`);
  const summary = summarizeSnapshot(parsed.snapshot, SETTINGS);
  return JSON.parse(JSON.stringify({
    available: true,
    pathId: "path-observability",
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

const main = () => page.locator('main[lang="pt-BR"][aria-label="Observabilidade"]');
const panel = () => page.locator('section[data-screen-label="Observabilidade"]');
const rows = () => page.locator('[role="row"][data-observability-service]');
const row = (service) => page.locator(`[role="row"][data-observability-service="${service}"]`);
const filterBox = () => page.getByRole("textbox", { name: "Filtrar registros" });
const block = (id) => page.locator(`[data-observability-block="${id}"]`);
const searchOf = () => new URL(page.url()).searchParams;

async function openScreen(name, search = "") {
  state.snapshot = () => summaryOf(name);
  await page.goto(`${base}/work/observability${search}`);
  await panel().waitFor();
  await eventually(async () => (await page.locator("[data-observability-block]").count()) === 3, `three blocks for ${name}`);
}

async function services() {
  return rows().evaluateAll((els) => els.map((el) => el.getAttribute("data-observability-service")));
}

async function waitServices(expected, label) {
  await eventually(async () => JSON.stringify(await services()) === JSON.stringify(expected), `${label}: rows ${JSON.stringify(expected)}`);
}

async function cells(service) {
  return row(service).locator('[role="cell"]').allTextContents();
}

async function blocks() {
  return page.locator("[data-observability-block]").evaluateAll((els) =>
    els.map((el) => ({
      id: el.getAttribute("data-observability-block"),
      name: el.firstElementChild.textContent,
      label: el.querySelector("[data-work-status-label]").textContent,
      tone: el.querySelector("[data-work-status-label]").getAttribute("data-tone"),
      time: el.querySelector("[data-observability-block-time]").textContent,
      note: el.querySelector("[data-work-note]")?.textContent ?? null,
    })),
  );
}

async function emptyBlock() {
  const empty = page.locator("[data-work-empty]");
  await empty.waitFor();
  const [title, body] = await empty.locator("p").allTextContents();
  return { title, body, clear: await empty.getByRole("button", { name: "Limpar filtro" }).count() };
}

// The colour and weight a node is drawn in, with the theme's tokens resolved
// the same way, so a token compare cannot pass on two unparsed values.
async function drawn(locator) {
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
      return Array.from(ctx.getImageData(0, 0, 1, 1).data).join(",");
    };
    const root = getComputedStyle(document.documentElement);
    const style = getComputedStyle(el);
    return {
      color: toRgba(style.color),
      weight: Number(style.fontWeight),
      alert: toRgba(root.getPropertyValue("--alert").trim()),
      text: toRgba(root.getPropertyValue("--text").trim()),
      text2: toRgba(root.getPropertyValue("--text-2").trim()),
    };
  });
}

try {
  // --- The sample day: header, blocks, legend, note, columns, rows, frame ---
  step = "sample day";
  await openContext({ width: 1440 });
  state.snapshotGets = 0;
  await openScreen("sample");
  await main().waitFor();
  assert.equal(await page.getByRole("heading", { level: 1, name: "Observabilidade", exact: true }).count(), 1, "title");
  await page
    .getByText("Erros de log, latência e monitores dos serviços configurados em PROD, na última hora de cada coleta.", { exact: true })
    .waitFor();
  await page.getByText("Trabalho · Datadog · última hora", { exact: true }).waitFor();
  // The line beside Atualizar dados shows the newest last_success_at across the sources (hou-0cn.24).
  assert.equal(await page.locator("[data-work-updated]").textContent(), "Atualizado 19/11/2026, 09:10", "header update line");
  assert.equal(await filterBox().getAttribute("placeholder"), "Filtrar por nome do serviço...", "filter placeholder");
  assert.deepEqual(
    await blocks(),
    [
      { id: "logs", name: "Erros de log", label: "● Coleta completa", tone: "muted", time: "19/11/2026, 09:10", note: null },
      { id: "apm", name: "APM", label: "● Coleta completa", tone: "muted", time: "19/11/2026, 09:10", note: null },
      { id: "monitors", name: "Monitores", label: "● Coleta completa", tone: "muted", time: "19/11/2026, 09:10", note: null },
    ],
    "three blocks, each with its own state and time",
  );
  assert.equal(
    await page.locator("[data-observability-legend]").textContent(),
    `Δ = erros na última hora ${MINUS} erros na mesma hora de ontem (D-1) ou de 7 dias atrás (D-7).`,
    "the legend of the two deltas",
  );
  assert.equal(await page.locator("[data-observability-monitor-note]").textContent(), "Sem monitor em 1 serviço(s)", "the monitor note");
  assert.deepEqual(
    await page.locator('[role="columnheader"]').allTextContents(),
    ["Serviço", "Erros/h", "Δ D-1", "Δ D-7", "Latência APM (p95)", "Taxa de erro APM", "Monitores"],
    "the seven columns",
  );
  assert.deepEqual(
    await page.locator('[role="columnheader"]').evaluateAll((els) => els.map((el) => getComputedStyle(el).textAlign)),
    ["start", "right", "right", "right", "right", "right", "start"],
    "the columns of numbers are set to the right",
  );
  assert.deepEqual(await services(), ["service-a", "service-b"], "the union in the order logs, APM, monitors");
  assert.deepEqual(
    await cells("service-a"),
    ["service-a", "12", `${MINUS}28`, `${MINUS}198`, "146,2 ms", "0,4%", "#1001 OK#1002 Warn"],
    "a service in every block",
  );
  assert.deepEqual(
    await cells("service-b"),
    ["service-b", DASH, DASH, DASH, "Sem dados", DASH, "Sem monitor"],
    "a service in the APM block only, with no data",
  );
  const ok = await drawn(row("service-a").locator('[data-monitor-state="OK"]'));
  assert.equal(ok.weight, 400, "OK is regular");
  assert.ok(ok.color !== null && ok.color === ok.text2, `OK is quiet, saw ${ok.color} against ${ok.text2}`);
  const warn = await drawn(row("service-a").locator('[data-monitor-state="Warn"]'));
  assert.equal(warn.weight, 600, "Warn is bold");
  assert.ok(warn.color !== null && warn.color === warn.text, `Warn is in the text colour, saw ${warn.color}`);
  assert.deepEqual(
    await page.locator("[data-work-footer] span").allTextContents(),
    ["Lista vazia ou ausente não prova que não há trabalho.", "Links externos abrem apenas no ServiceNow configurado e em github.com."],
    "footer",
  );
  const entry = page.locator('aside[aria-label="Navegação principal"]:visible').getByRole("link", { name: "Observabilidade", exact: true });
  assert.equal(await entry.count(), 1, "the frame has the Observabilidade entry");
  assert.equal(await entry.getAttribute("aria-current"), "page", "the frame entry is active");
  const workEntries = await page.locator('[data-nav-group="trabalho"]:visible a').allTextContents();
  assert.ok(
    workEntries.indexOf("Observabilidade") > workEntries.indexOf("Preparar item") && workEntries.indexOf("Preparar item") >= 0,
    `Observabilidade follows Preparar item in the work group, saw ${JSON.stringify(workEntries)}`,
  );
  assert.equal(state.snapshotGets, 1, "the screen and the frame share one snapshot read");

  // --- Sideways scroll under 820 px, never the document ---
  step = "table width";
  const scrollAt = () => page.locator("[data-work-table-scroll]").evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  let dims = await scrollAt();
  assert.ok(dims.scroll <= dims.client + 1, `no sideways scroll at 1440, saw ${JSON.stringify(dims)}`);
  await page.setViewportSize({ width: 390, height: 1000 });
  await eventually(async () => {
    const d = await scrollAt();
    return d.scroll > d.client + 1;
  }, "the table scrolls sideways at 390");
  const table = await page.locator('[role="table"]').boundingBox();
  assert.ok(table.width >= 820, `the table keeps 820 px at 390, saw ${table.width}`);
  const doc = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  assert.ok(doc.scroll <= doc.client + 1, `the document does not scroll sideways at 390, saw ${JSON.stringify(doc)}`);
  await page.setViewportSize({ width: 1440, height: 1000 });

  // --- The filter: the service name only, in ?q=, through a reload, Back and Limpar filtro ---
  step = "filter";
  await openScreen("sample");
  const before = await page.evaluate(() => history.length);
  await filterBox().pressSequentially("SERVICE-B");
  await eventually(async () => searchOf().get("q") === "SERVICE-B", "?q=SERVICE-B");
  assert.equal(await page.evaluate(() => history.length), before + 1, "a typing run adds one history entry");
  await waitServices(["service-b"], "the name, case ignored");
  assert.equal(await page.locator("[data-observability-monitor-note]").textContent(), "Sem monitor em 1 serviço(s)", "the note counts the collection");
  await page.reload();
  await waitServices(["service-b"], "the filter survives a reload");
  assert.equal(await filterBox().inputValue(), "SERVICE-B", "the box is filled from ?q=");
  await page.goBack();
  await eventually(async () => searchOf().get("q") === null, "Back drops ?q=");
  await waitServices(["service-a", "service-b"], "Back restores every row");

  step = "filter on another cell";
  for (const text of ["146", "Warn", "Sem dados"]) {
    await openScreen("sample", `?q=${encodeURIComponent(text)}`);
    const empty = await emptyBlock();
    assert.deepEqual(
      empty,
      {
        title: "Nenhum registro corresponde ao filtro",
        body: `Nada encontrado para "${text}". Os registros continuam na coleta.`,
        clear: 1,
      },
      `"${text}" is not a service name`,
    );
    assert.equal(await page.locator("[data-observability-legend]").count(), 0, `"${text}": no legend without rows`);
    assert.equal(await page.locator('[role="table"]').count(), 0, `"${text}": no table without rows`);
  }
  await page.getByRole("button", { name: "Limpar filtro" }).click();
  await eventually(async () => searchOf().get("q") === null, "Limpar filtro drops ?q=");
  await waitServices(["service-a", "service-b"], "Limpar filtro restores every row");
  assert.equal(await filterBox().inputValue(), "", "Limpar filtro empties the box");

  // --- Not collected: three blocks with no time, the not-collected wording, no table ---
  step = "not collected";
  await openScreen("notCollected");
  assert.deepEqual(
    await blocks(),
    [
      { id: "logs", name: "Erros de log", label: "○ Não coletado", tone: "primary", time: DASH, note: null },
      { id: "apm", name: "APM", label: "○ Não coletado", tone: "primary", time: DASH, note: null },
      { id: "monitors", name: "Monitores", label: "○ Não coletado", tone: "primary", time: DASH, note: null },
    ],
    "every block not collected, the time a dash",
  );
  assert.deepEqual(
    await emptyBlock(),
    { title: "Ainda não coletado", body: "Nenhuma tentativa utilizável até agora. O total é desconhecido, não zero.", clear: 0 },
    "the not-collected wording",
  );
  assert.equal(await page.locator('[role="table"]').count(), 0, "no table");
  assert.equal(await page.locator("[data-observability-monitor-note]").count(), 0, "no monitor note");

  // --- An alert, and a state the hub does not know ---
  step = "monitor states";
  await openScreen("extended");
  await waitServices(["service-a", "service-c", "service-b"], "logs first, then APM");
  assert.deepEqual(
    await cells("service-c"),
    ["service-c", "3", "0", "+3", DASH, DASH, "#1003 Alert#1004 No Data"],
    "a service in the log and monitor blocks",
  );
  const alert = await drawn(row("service-c").locator('[data-monitor-state="Alert"]'));
  assert.equal(alert.weight, 600, "Alert is bold");
  assert.ok(alert.color !== null && alert.color === alert.alert, `Alert is in the alert colour, saw ${alert.color} against ${alert.alert}`);
  const unknown = await drawn(row("service-c").locator('[data-monitor-state="No Data"]'));
  assert.equal(unknown.weight, 400, "a state the hub does not know is regular");
  assert.ok(unknown.color !== null && unknown.color === unknown.text, `and in the text colour, saw ${unknown.color}`);
  assert.equal(await page.locator("[data-observability-monitor-note]").textContent(), "Sem monitor em 1 serviço(s)", "some services without a monitor");

  // --- A failed log block with no record: dashes, never a zero ---
  step = "failed log block";
  await openScreen("failedLogs");
  const failed = (await blocks())[0];
  assert.deepEqual(
    failed,
    {
      id: "logs",
      name: "Erros de log",
      label: "✕ Erro na coleta",
      tone: "alert",
      time: "19/11/2026, 09:10",
      note: "A última coleta falhou. Registros exibidos, se houver, são históricos e podem ter mudado.",
    },
    "the failed block says so, with table A's note",
  );
  const failedLabel = await drawn(block("logs").locator("[data-work-status-label]"));
  assert.ok(failedLabel.color !== null && failedLabel.color === failedLabel.alert, "the failed block's label is in the alert colour");
  assert.deepEqual((await cells("service-a")).slice(1, 4), [DASH, DASH, DASH], "the log cells are dashes, not zeros");
  assert.deepEqual((await cells("service-a")).slice(4), ["146,2 ms", "0,4%", "#1001 OK#1002 Warn"], "the other blocks still show");

  // --- A failed log block that kept an earlier success: shown, and historical ---
  step = "held log block";
  await openScreen("heldLogs");
  const held = (await blocks())[0];
  assert.equal(held.label, "✕ Erro na coleta", "the block says the collection failed");
  assert.equal(held.time, "18/11/2026, 09:10", "at the time of the earlier success");
  assert.deepEqual((await cells("service-a")).slice(1, 4), ["12", `${MINUS}28`, `${MINUS}198`], "the earlier records are shown");
  const heldCell = await drawn(row("service-a").locator('[role="cell"]').nth(1).locator("span").first());
  assert.ok(heldCell.color !== null && heldCell.color === heldCell.text2, `a historical cell is muted, saw ${heldCell.color}`);
  const liveCell = await drawn(row("service-a").locator('[role="cell"]').nth(4).locator("span").first());
  assert.ok(liveCell.color !== null && liveCell.color === liveCell.text, `a complete block's cell is not, saw ${liveCell.color}`);

  // --- A snapshot that stops being readable: the held one, every block historical ---
  step = "held snapshot";
  await openScreen("sample");
  await waitServices(["service-a", "service-b"], "sample before the failure");
  state.snapshot = () => ({ available: false, pathId: "path-observability", reason: "unreadable" });
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await page.locator('[data-work-notice="historical"]').waitFor();
  await eventually(
    async () => (await blocks()).every((b) => b.label === "◌ Histórico"),
    "every block reads Histórico",
  );
  await waitServices(["service-a", "service-b"], "the held rows stay");
  assert.equal(await cells("service-b").then((c) => c[6]), "Sem monitor (histórico)", "a held monitor block is not complete");

  // --- Not configured: no entry, no request ---
  step = "not configured";
  await openContext({ width: 1440 });
  state.work = false;
  state.snapshotGets = 0;
  await page.goto(`${base}/work/observability`);
  await page.locator('[data-work-notice="unconfigured"]').waitFor();
  assert.equal(state.snapshotGets, 0, "no snapshot request while work is off");
  assert.equal(await page.getByRole("link", { name: "Observabilidade", exact: true }).count(), 0, "no Observabilidade entry while work is off");
  assert.equal(await filterBox().count(), 0, "no filter box without data");
  state.work = true;

  assert.deepEqual(pageErrors, [], "no uncaught page errors");
  console.log("PASS work-observability-ui: header, three blocks with their own state and time, legend and monitor note, seven columns, monitor weights and colours, failed and held log blocks, ?q= on the service name, not-collected and filter wordings, sideways scroll, held snapshot, frame entry");
} catch (error) {
  console.error(`FAIL at step "${step}"`);
  throw error;
} finally {
  await browser.close();
}
