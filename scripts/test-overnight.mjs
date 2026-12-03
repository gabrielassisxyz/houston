// Browser test for /overnight, Madrugada, in real Chromium.
//
// Builds snapshot summaries through the app's own reader and summary
// (lib/snapshot-format.ts, lib/work-summary.ts) from scripts/fixtures/snapshot-full.json
// and days derived from it here: sample with series (including null-split,
// single-value, empty/all-null, all-zero, absent metric), night-band window
// ending at 03:00 (two shaded stretches), non-09:00 end_at (hour marks),
// absent series (fallback to logs + APM with dashes in the HTTP columns), partial
// series, failed series holding earlier data vs empty fallback, hidden new
// incidents (zero new and unavailable comparison), "Madrugada indisponível"
// (daily_load auth_expired), historical snapshot, hostile text safety,
// narrow 390px layout, and work=false unconfigured state.
//
// Runs the main walk in Asia/Tokyo so São Paulo timezone handling is verified
// in the real browser, and fixes the clock so "today" never depends on when
// this script runs.
//
// SCOTTY_TEST_TMP=/tmp/sct-f scripts/with-server.sh 3231 node scripts/test-overnight.mjs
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
const { summarizeSnapshot, shapeIncidentDetail } = load("work-summary");
const SETTINGS = { serviceNowHost: "example.com", githubOrgs: ["org"] };

const DASH = "—";
const EN_DASH = "–";
const MORNING = "2026-11-19T09:13:00-03:00";
const HOSTILE = '<img src=x onerror="window.__hostile=1">';
const SAMPLE = JSON.parse(fs.readFileSync(new URL("./fixtures/snapshot-full.json", import.meta.url), "utf8"));

const at = (date, time) => `${date}T${time}-03:00`;
const loadDay = (date, start, end) => ({
  date,
  started_at: at(date, start),
  finished_at: at(date, end),
  state: "SUCCEEDED",
});

function day(mutate) {
  const doc = structuredClone(SAMPLE);
  if (mutate) mutate(doc);
  return doc;
}

const FULL_DAYS = [
  loadDay("2026-11-19", "04:15:00", "05:05:00"),
  loadDay("2026-11-18", "07:25:30", "08:11:07"),
  loadDay("2026-11-17", "03:25:00", "04:08:59"),
  loadDay("2026-11-14", "03:18:00", "04:00:59"),
  loadDay("2026-11-13", "03:53:00", "04:39:51"),
];

const DAYS = {
  withSeries: day((doc) => {
    doc.sources.daily_load.days = structuredClone(FULL_DAYS);
    doc.sources.series.records = [
      {
        service: "service-a",
        metrics: {
          log_errors: [10, 20, null, 30, 40],
          latency_p95_ms: [146.2],
          requests: [null, null, null],
          errors_5xx: [0, 0, 0],
        },
      },
      {
        service: "service-b",
        metrics: {
          log_errors: [20, null, 12],
          latency_p95_ms: [144, 155, 144],
          // requests omitted on purpose -> absent metric
          errors_5xx: [0, 3, 0],
        },
      },
    ];
  }),
  nightSplit: day((doc) => {
    doc.sources.daily_load.days = structuredClone(FULL_DAYS);
    doc.sources.series.end_at = "2026-11-19T03:00:00-03:00";
    doc.sources.series.records = [
      {
        service: "service-a",
        metrics: {
          log_errors: [10, 20, 30],
          latency_p95_ms: [120, 140, 130],
          requests: [1000, 1200, 1100],
          errors_5xx: [0, 1, 0],
        },
      },
    ];
  }),
  afternoonMarks: day((doc) => {
    doc.sources.series.end_at = "2026-11-19T14:00:00-03:00";
  }),
  withoutSeries: day((doc) => {
    doc.sources.daily_load.days = structuredClone(FULL_DAYS);
    delete doc.sources.series;
  }),
  partialSeries: day((doc) => {
    doc.sources.series.status = "partial";
    doc.sources.series.complete = false;
  }),
  failedSeriesHeld: day((doc) => {
    doc.sources.series.status = "error";
    doc.sources.series.complete = false;
    doc.sources.series.error = "Synthetic series failure";
  }),
  failedSeriesEmpty: day((doc) => {
    doc.sources.series.status = "error";
    doc.sources.series.complete = false;
    doc.sources.series.error = "Synthetic series failure";
    doc.sources.series.records = [];
  }),
  noComparison: day((doc) => {
    delete doc.comparison;
  }),
  noNewIncidents: day((doc) => {
    doc.comparison.sources.incidents.records["00000000000000000000000000000101"].kind = "same";
  }),
  loadFailed: day((doc) => {
    doc.sources.daily_load.summary.day_status = "failed";
    doc.sources.daily_load.days = structuredClone(FULL_DAYS);
    doc.sources.incidents.records[0].priority = "P3 (Moderada)";
  }),
  loadLate: day((doc) => {
    doc.sources.daily_load.summary.day_status = "late";
    doc.sources.daily_load.days = structuredClone(FULL_DAYS);
  }),
  loadNotCollected: day((doc) => {
    doc.sources.daily_load = {
      label: "Carga diária",
      provider: "aws",
      status: "not_collected",
      complete: false,
      last_attempt_at: null,
      last_success_at: null,
      error: null,
      days: [],
      dispatch: [],
      alarms: [],
    };
  }),
  unavailable: day((doc) => {
    const loadSrc = doc.sources.daily_load;
    loadSrc.status = "auth_expired";
    loadSrc.complete = false;
    loadSrc.error = "Synthetic session expiry";
    loadSrc.last_attempt_at = "2026-11-19T09:10:00-03:00";
    loadSrc.last_success_at = "2026-11-18T23:29:00-03:00";
    loadSrc.summary = {
      date: "2026-11-18",
      day_status: "late",
      started_at: at("2026-11-18", "07:25:30"),
      finished_at: at("2026-11-18", "08:11:07"),
      state: "SUCCEEDED",
      failures: 0,
      failures_since: "2026-11-17",
    };
    loadSrc.days = [
      loadDay("2026-11-18", "07:25:30", "08:11:07"),
      loadDay("2026-11-17", "03:25:00", "04:08:59"),
      loadDay("2026-11-14", "03:18:00", "04:00:59"),
      loadDay("2026-11-13", "03:53:00", "04:39:51"),
      loadDay("2026-11-12", "03:53:00", "04:35:38"),
    ];
  }),
  hostile: day((doc) => {
    doc.sources.incidents.records[0].title = HOSTILE;
    doc.sources.series.records[0].service = HOSTILE;
  }),
};

function parsedOf(name) {
  const parsed = readSnapshotDocument(DAYS[name]);
  assert.ok(parsed.ok, `day ${name} parses: ${parsed.reason}`);
  return parsed.snapshot;
}

function summaryOf(name) {
  const snapshot = parsedOf(name);
  const summary = summarizeSnapshot(snapshot, SETTINGS);
  return JSON.parse(
    JSON.stringify({
      available: true,
      pathId: "path-overnight",
      revision: `rev-${name}`,
      generatedAt: summary.generatedAt,
      sources: summary.sources,
      comparison: summary.comparison,
    }),
  );
}

function incidentDetailOf(name, key) {
  const snapshot = parsedOf(name);
  const record = snapshot.tickets.incidents.records.find((r) => r.key === key);
  if (!record) return null;
  return JSON.parse(
    JSON.stringify({
      available: true,
      pathId: "path-overnight",
      revision: `rev-${name}`,
      generatedAt: snapshot.generated_at ?? null,
      incident: shapeIncidentDetail(record, SETTINGS),
    }),
  );
}

// --- Browser plumbing ---
const browser = await chromium.launch();
let step = "start";
let context;
let page;
const pageErrors = [];
const state = {
  work: true,
  dayName: "withSeries",
  snapshot: () => summaryOf("withSeries"),
  snapshotGets: 0,
};

async function openContext({ width = 1440, timezoneId = "Asia/Tokyo" } = {}) {
  if (context) await context.close().catch(() => {});
  context = await browser.newContext({ viewport: { width, height: 1000 }, timezoneId, locale: "pt-BR" });
  await context.addInitScript(() => {
    try {
      localStorage.setItem("bmus.theme", "light");
    } catch {}
  });
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on("pageerror", (error) => pageErrors.push(`${step}: ${error.message}`));
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (request.method() === "GET" && pathname === "/api/work/snapshot") {
      state.snapshotGets += 1;
      return route.fulfill({ json: state.snapshot() });
    }
    const incMatch = pathname.match(/^\/api\/work\/incidents\/([^/]+)$/);
    if (request.method() === "GET" && incMatch) {
      const detail = incidentDetailOf(state.dayName, decodeURIComponent(incMatch[1]));
      if (!detail) return route.fulfill({ status: 404, json: { error: "not found" } });
      return route.fulfill({ json: detail });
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

async function openDay(name, { now = MORNING } = {}) {
  state.dayName = name;
  state.snapshot = () => summaryOf(name);
  await page.clock.setFixedTime(new Date(now));
  await page.goto(`${base}/overnight`);
  await page.locator('section[data-screen-label="Madrugada"]').waitFor();
}

async function drawnColors(locator) {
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
      bg: toRgba(style.backgroundColor),
      alert: toRgba(root.getPropertyValue("--alert").trim()),
      brand: toRgba(root.getPropertyValue("--brand").trim()),
      text: toRgba(root.getPropertyValue("--text").trim()),
      text2: toRgba(root.getPropertyValue("--text-2").trim()),
      text3: toRgba(root.getPropertyValue("--text-3").trim()),
    };
  });
}

async function assertAllHourAxes(expected, message) {
  const axes = await page.locator("[data-series-hours]").evaluateAll((els) =>
    els.map((el) => Array.from(el.querySelectorAll("[data-hour-mark]"), (mark) => mark.textContent)),
  );
  assert.equal(axes.length, 4, `${message}: four hour axes (one per column)`);
  for (let i = 0; i < axes.length; i += 1) {
    assert.deepEqual(axes[i], expected, `${message}: column ${i + 1}`);
  }
}

const sidebar = () => page.locator('aside[aria-label="Navegação principal"]:visible');
const frameOvernightGlyph = () => sidebar().locator('[data-testid="frame-count-overnight"]');
const incidentsSection = () => page.locator('[data-overnight-section="incidents"]');
const loadSection = () => page.locator('[data-overnight-section="load"]');
const servicesSection = () => page.locator('[data-overnight-section="services"]');
const serviceCell = (service, metric) =>
  page.locator(`[data-overnight-service="${service}"] [data-series-cell="${metric}"]`);

try {
  // --- 1. Sample day WITH series (Tokyo browser timezone) ---
  step = "sample day with series";
  await openContext({ width: 1440, timezoneId: "Asia/Tokyo" });
  state.snapshotGets = 0;
  await openDay("withSeries");

  // Header
  await page.locator('main[lang="pt-BR"][aria-label="Madrugada"]').waitFor();
  assert.equal(await page.getByRole("heading", { level: 1, name: "Madrugada", exact: true }).count(), 1, "h1 Madrugada");
  await page.getByText("Quinta-feira, 19 de novembro", { exact: true }).waitFor();
  assert.equal(await page.locator("[data-work-header-actions]").count(), 1, "header reserves refresh control slot");
  assert.equal(state.snapshotGets, 1, "frame and page share one snapshot read");

  // Frame entry: sits right under Início, indented, active, with glyph ✓
  const topLinks = await sidebar().locator('nav[aria-label="Principal"] > a').evaluateAll((els) =>
    els.map((el) => ({
      href: el.getAttribute("href"),
      text: el.textContent?.trim(),
      current: el.getAttribute("aria-current"),
      cls: el.className,
    })),
  );
  assert.equal(topLinks[0].href, "/", "first entry is Início");
  assert.equal(topLinks[1].href, "/overnight", "second entry is Madrugada under Início");
  assert.equal(topLinks[1].current, "page", "Madrugada entry is aria-current=page");
  assert.ok(topLinks[1].cls.includes("pl-6"), "Madrugada entry is indented under Início");
  await eventually(async () => (await frameOvernightGlyph().textContent()) === "✓", "frame glyph is ✓");
  assert.equal(await frameOvernightGlyph().getAttribute("title"), "Carga diária: Rodou no horário");

  // Section 1: New incidents
  assert.equal(await incidentsSection().count(), 1, "new incidents section shown");
  assert.equal(await page.locator("[data-overnight-incidents-count]").textContent(), "1");
  const incRow = page.locator('[data-overnight-incident="00000000000000000000000000000101"]');
  assert.equal(await incRow.locator('[data-col="number"]').textContent(), "INC00000001");
  assert.equal(await incRow.locator('[data-col="title"]').textContent(), "Synthetic business incident");
  assert.equal(await incRow.locator('[data-col="service"]').textContent(), "service-a");
  assert.equal(await incRow.locator('[data-col="priority"]').textContent(), "2", "priority shows code only");
  assert.equal(await incRow.locator('[data-col="opened_at"]').textContent(), "18/11/2026 09:00:00", "opened_at shown verbatim as exported");

  // Section 2: Daily load (today + 4 previous)
  assert.equal(await loadSection().locator('a[href="/work/load"]').textContent(), "Carga diária");
  assert.equal(await loadSection().locator("[data-work-status-label]").count(), 0, "no status label when load is complete");
  const todayCard = page.locator("[data-load-today]");
  assert.equal(await todayCard.getAttribute("data-load-available"), "true");
  assert.equal(await todayCard.locator("[data-load-today-glyph]").textContent(), "✓");
  const todayBadgeColors = await drawnColors(todayCard.locator("[data-load-today-glyph]"));
  assert.equal(todayBadgeColors.bg, todayBadgeColors.brand, "today ok badge uses brand background");
  assert.equal(await todayCard.locator('[data-load-value="start"]').textContent(), "04:15");
  assert.equal(await todayCard.locator('[data-load-value="end"]').textContent(), "05:05");
  assert.equal(await todayCard.locator('[data-load-value="duration"]').textContent(), "50 min 0 s");

  const prevCols = await page.locator("[data-load-previous]").evaluateAll((els) =>
    els.map((el) => ({
      date: el.getAttribute("data-load-previous"),
      glyph: el.querySelector("[data-load-previous-glyph]")?.textContent,
      label: el.querySelector("[data-load-previous-label]")?.textContent,
      start: el.querySelector('[data-load-value="start"]')?.textContent,
      end: el.querySelector('[data-load-value="end"]')?.textContent,
      duration: el.querySelector('[data-load-value="duration"]')?.textContent,
    })),
  );
  assert.deepEqual(
    prevCols,
    [
      { date: "2026-11-18", glyph: "✓", label: "qua 18/11", start: "07:25", end: "08:11", duration: "45 min 37 s" },
      { date: "2026-11-17", glyph: "✓", label: "ter 17/11", start: "03:25", end: "04:08", duration: "43 min 59 s" },
      { date: "2026-11-14", glyph: "✓", label: "sáb 14/11", start: "03:18", end: "04:00", duration: "42 min 59 s" },
      { date: "2026-11-13", glyph: "✓", label: "sex 13/11", start: "03:53", end: "04:39", duration: "46 min 51 s" },
    ],
    "four loads before today with start, end and duration",
  );

  // Section 3: Services WITH series
  assert.equal(await servicesSection().getAttribute("data-series-mode"), "series");
  assert.equal(await servicesSection().locator('a[href="/work/observability"]').textContent(), "Serviços");
  assert.equal(await servicesSection().locator("[data-work-status-label]").count(), 0, "no status label when series is complete");
  assert.equal(await servicesSection().locator("[data-work-note]").count(), 0, "no note when series is complete");
  assert.deepEqual(
    await servicesSection().locator("[data-series-group]").allTextContents(),
    ["Logs e APM", "HTTP do servidor"],
    "group headers name the kind of data, not a vendor",
  );
  assert.deepEqual(
    await servicesSection().locator("[data-series-col]").allTextContents(),
    ["Erros de log / h", "Latência p95 (ms)", "Requisições / h", "Erros 5xx / h"],
    "four metric columns",
  );

  // service-a: null-split line, 1-value dot, all-null empty chart, all-zero line
  const aLogs = serviceCell("service-a", "log_errors");
  assert.equal(await aLogs.locator("[data-series-current]").textContent(), "40");
  assert.equal(await aLogs.locator("[data-series-peak]").textContent(), "pico 40");
  assert.equal(await aLogs.locator("[data-series-line]").count(), 2, "null splits polyline into 2 segments");
  assert.equal(await aLogs.locator("[data-night-band]").count(), 1, "one night band for 09:00 window");

  const aLat = serviceCell("service-a", "latency_p95_ms");
  assert.equal(await aLat.locator("[data-series-current]").textContent(), "146");
  assert.equal(await aLat.locator("[data-series-peak]").textContent(), "pico 146");
  assert.equal(await aLat.locator("[data-series-dot]").count(), 1, "single-value series renders a dot");
  assert.equal(await aLat.locator("[data-series-line]").count(), 0);

  const aReq = serviceCell("service-a", "requests");
  assert.equal(await aReq.locator("[data-series-current]").textContent(), DASH, "all-null series shows dash");
  assert.equal(await aReq.locator("[data-series-peak]").count(), 0, "all-null series omits peak");
  assert.equal(await aReq.locator("[data-series-chart]").count(), 1, "all-null series still renders chart frame");
  assert.equal(await aReq.locator("[data-night-band]").count(), 1, "all-null series keeps night band");
  assert.equal(await aReq.locator("[data-series-line]").count(), 0);
  assert.equal(await aReq.locator("[data-series-dot]").count(), 0);

  const a5xx = serviceCell("service-a", "errors_5xx");
  assert.equal(await a5xx.locator("[data-series-current]").textContent(), "0");
  assert.equal(await a5xx.locator("[data-series-peak]").count(), 0, "all-zero series omits peak");
  assert.equal(await a5xx.locator("[data-series-line]").count(), 1);

  // service-b: absent metric (requests) renders dash with no chart
  const bReq = serviceCell("service-b", "requests");
  assert.equal(await bReq.getAttribute("data-cell-kind"), "absent");
  assert.equal(await bReq.locator("[data-series-current]").textContent(), DASH);
  assert.equal(await bReq.locator("[data-series-chart]").count(), 0);

  // Hour marks row (all 4 columns show 09h, 00h, 09h)
  await assertAllHourAxes(["09h", "00h", "09h"], "hour marks for 09:00 end_at");

  // Footer
  await page.getByText("Lista vazia ou ausente não prova que não há trabalho.", { exact: true }).waitFor();

  // Clicking a new-incident row opens its detail
  step = "open incident detail from new incidents";
  await incRow.click();
  await page.waitForURL((url) => url.pathname === "/work/incidents/00000000000000000000000000000101");
  await page.locator('section[data-screen-label="Detalhe do incidente"]').waitFor();
  await page.getByText("Synthetic incident description.", { exact: true }).waitFor();

  // --- 2. Night band across midnight (window ending at 03:00 shades two stretches) ---
  step = "night band split at 03:00";
  await openDay("nightSplit");
  const splitBands = await serviceCell("service-a", "log_errors")
    .locator("[data-night-band]")
    .evaluateAll((els) =>
      els.map((el) => ({
        start: Number(el.getAttribute("data-start-percent")),
        width: Number(el.getAttribute("data-width-percent")),
      })),
    );
  assert.deepEqual(
    splitBands,
    [
      { start: 0, width: 12.5 },
      { start: 87.5, width: 12.5 },
    ],
    "window ending inside night band shades two stretches",
  );
  await assertAllHourAxes(["03h", "00h", "03h"], "hour marks follow 03:00 end_at");

  step = "hour marks follow 14:00 end_at";
  await openDay("afternoonMarks");
  await assertAllHourAxes(["14h", "00h", "14h"], "hour marks come from end_at, not fixed 09h");

  // --- 3. Without series source: fallback to logs + APM, no line, no peak, dashes in the HTTP columns ---
  step = "without series (fallback mode)";
  await openDay("withoutSeries");
  assert.equal(await servicesSection().getAttribute("data-series-mode"), "fallback");
  assert.equal(await servicesSection().locator("[data-work-status-label]").textContent(), "○ Não coletado");
  assert.equal(await servicesSection().locator("[data-work-note]").count(), 0, "no note for not_collected");
  assert.equal(await servicesSection().locator("[data-series-chart]").count(), 0, "no sparkline without series");
  assert.equal(await servicesSection().locator("[data-series-peak]").count(), 0, "no peak without series");
  assert.equal(await servicesSection().locator("[data-series-hours-row]").count(), 0, "no hour axis without series");
  assert.equal(await serviceCell("service-a", "log_errors").locator("[data-series-current]").textContent(), "12");
  assert.equal(await serviceCell("service-a", "latency_p95_ms").locator("[data-series-current]").textContent(), "146");
  assert.equal(await serviceCell("service-a", "requests").locator("[data-series-current]").textContent(), DASH);
  assert.equal(await serviceCell("service-a", "errors_5xx").locator("[data-series-current]").textContent(), DASH);
  assert.equal(await serviceCell("service-b", "log_errors").locator("[data-series-current]").textContent(), DASH);
  assert.equal(await serviceCell("service-b", "latency_p95_ms").locator("[data-series-current]").textContent(), DASH);
  assert.equal(await serviceCell("service-b", "requests").locator("[data-series-current]").textContent(), DASH);
  assert.equal(await serviceCell("service-b", "errors_5xx").locator("[data-series-current]").textContent(), DASH);

  // --- 4. Partial series, failed held series, failed empty series ---
  step = "partial series";
  await openDay("partialSeries");
  assert.equal(await servicesSection().getAttribute("data-series-mode"), "series");
  assert.equal(await servicesSection().locator("[data-work-status-label]").textContent(), "◐ Coleta parcial");
  assert.ok((await servicesSection().locator("[data-work-note]").textContent())?.includes("coleta foi parcial"));
  assert.equal(await serviceCell("service-a", "log_errors").locator("[data-series-chart]").count(), 1);

  step = "failed series with earlier records";
  await openDay("failedSeriesHeld");
  assert.equal(await servicesSection().getAttribute("data-series-mode"), "series");
  assert.equal(await servicesSection().locator("[data-work-status-label]").textContent(), "✕ Erro na coleta");
  assert.ok((await servicesSection().locator("[data-work-note]").textContent())?.includes("última coleta falhou"));
  assert.equal(await serviceCell("service-a", "log_errors").getAttribute("data-cell-historical"), "");
  const heldValueColors = await drawnColors(serviceCell("service-a", "log_errors").locator("[data-series-current]"));
  assert.equal(heldValueColors.color, heldValueColors.text2, "failed held series renders in muted historical colour");

  step = "failed series holding nothing falls back under error note";
  await openDay("failedSeriesEmpty");
  assert.equal(await servicesSection().getAttribute("data-series-mode"), "fallback");
  assert.equal(await servicesSection().locator("[data-work-status-label]").textContent(), "✕ Erro na coleta");
  assert.ok((await servicesSection().locator("[data-work-note]").textContent())?.includes("última coleta falhou"));
  assert.equal(await servicesSection().locator("[data-series-chart]").count(), 0);
  assert.equal(await serviceCell("service-a", "log_errors").locator("[data-series-current]").textContent(), "12");
  assert.equal(await serviceCell("service-a", "requests").locator("[data-series-current]").textContent(), DASH);

  // --- 5. Hidden new-incidents section ---
  step = "new incidents hidden when comparison unavailable";
  await openDay("noComparison");
  assert.equal(await incidentsSection().count(), 0, "incidents section hidden when comparison absent");

  step = "new incidents hidden when zero new";
  await openDay("noNewIncidents");
  assert.equal(await incidentsSection().count(), 0, "incidents section hidden when no incident is new");

  // --- 6. Non-ok daily-load statuses on today card and frame entry ---
  step = "daily load failed (non-ok status + P3 priority code)";
  await openDay("loadFailed");
  await eventually(async () => (await frameOvernightGlyph().textContent()) === "!", "failed frame glyph is !");
  assert.equal(await frameOvernightGlyph().getAttribute("title"), "Carga diária: Falhou");
  assert.equal(await frameOvernightGlyph().getAttribute("data-day-status"), "failed");
  const failedFrameColors = await drawnColors(frameOvernightGlyph());
  assert.equal(failedFrameColors.color, failedFrameColors.alert, "failed frame glyph uses alert colour");
  assert.equal(await page.locator("[data-load-today]").getAttribute("data-load-available"), "true");
  assert.equal(await page.locator("[data-load-today]").getAttribute("data-day-status"), "failed");
  assert.equal(await page.locator("[data-load-today-glyph]").textContent(), "!");
  const failedCardColors = await drawnColors(page.locator("[data-load-today-glyph]"));
  assert.equal(failedCardColors.bg, failedCardColors.alert, "failed today card badge uses alert background");
  assert.equal(await page.locator('[data-load-today] [data-load-value="start"]').textContent(), "04:15");
  assert.equal(
    await page.locator('[data-overnight-incident="00000000000000000000000000000101"] [data-col="priority"]').textContent(),
    "P3",
    "priority code only for P3 (Moderada)",
  );

  step = "daily load late (non-ok status)";
  await openDay("loadLate");
  await eventually(
    async () => (await frameOvernightGlyph().getAttribute("data-day-status")) === "late",
    "late frame glyph reflects day_status=late",
  );
  assert.equal(await frameOvernightGlyph().textContent(), "!");
  assert.equal(await frameOvernightGlyph().getAttribute("title"), "Carga diária: Rodou atrasada");
  assert.equal(await page.locator("[data-load-today-glyph]").textContent(), "!");
  const lateCardColors = await drawnColors(page.locator("[data-load-today-glyph]"));
  assert.equal(lateCardColors.bg, lateCardColors.alert, "late today card badge uses alert background");

  step = "daily load not collected (em dash in frame, en dash in today card)";
  await openDay("loadNotCollected");
  await eventually(async () => (await frameOvernightGlyph().textContent()) === DASH, "not_collected frame glyph is em dash");
  assert.equal(await page.locator("[data-load-today]").getAttribute("data-load-available"), "false");
  assert.equal(await page.locator("[data-load-today-glyph]").textContent(), EN_DASH, "not_collected card glyph is en dash");
  const notCollectedCardColors = await drawnColors(page.locator("[data-load-today-glyph]"));
  assert.equal(notCollectedCardColors.bg, notCollectedCardColors.text3, "not_collected card badge uses --text-3");

  // --- 7. Madrugada indisponível (daily_load auth_expired) ---
  step = "Madrugada indisponível fixture";
  await openDay("unavailable");
  await eventually(async () => (await frameOvernightGlyph().textContent()) === "⊘", "frame glyph turns ⊘");
  const frameGlyphColors = await drawnColors(frameOvernightGlyph());
  assert.equal(frameGlyphColors.color, frameGlyphColors.alert, "frame glyph ⊘ uses alert colour");
  assert.equal(await loadSection().locator("[data-work-status-label]").textContent(), "⊘ Sessão expirada");
  const loadLabelColors = await drawnColors(loadSection().locator("[data-work-status-label]"));
  assert.equal(loadLabelColors.color, loadLabelColors.alert, "load status label uses alert colour");
  assert.equal(await page.locator("[data-load-today]").getAttribute("data-load-available"), "false");
  assert.equal(await page.locator("[data-load-today-glyph]").textContent(), "!");
  const unavailBadge = await drawnColors(page.locator("[data-load-today-glyph]"));
  assert.equal(unavailBadge.bg, unavailBadge.alert, "unavailable today badge uses alert background");
  assert.equal(await page.locator('[data-load-today] [data-load-value="start"]').textContent(), DASH);
  assert.equal(await page.locator('[data-load-today] [data-load-value="end"]').textContent(), DASH);
  assert.equal(await page.locator('[data-load-today] [data-load-value="duration"]').textContent(), DASH);
  assert.equal(await page.locator("[data-load-previous]").count(), 4, "four prior loads still shown");

  // --- 7. Historical snapshot (snapshot becomes unreadable while open) ---
  step = "historical snapshot";
  await openDay("withSeries");
  assert.equal(await incidentsSection().count(), 1, "incidents shown before failure");
  state.snapshot = () => ({ available: false, pathId: "path-overnight", reason: "unreadable" });
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await page.locator('[data-work-notice="historical"]').waitFor();
  await eventually(async () => (await incidentsSection().count()) === 0, "new incidents hidden on historical snapshot");
  assert.equal(await loadSection().locator("[data-work-status-label]").textContent(), "◌ Histórico");
  assert.equal(await servicesSection().locator("[data-work-status-label]").textContent(), "◌ Histórico");
  assert.equal(await frameOvernightGlyph().textContent(), "⊘");

  // --- 8. Hostile markup renders as text ---
  step = "hostile markup safety";
  await openDay("hostile");
  assert.equal(
    await page.locator('[data-overnight-incident="00000000000000000000000000000101"] [data-col="title"]').textContent(),
    HOSTILE,
  );
  assert.equal(await page.locator('section[data-screen-label="Madrugada"] img').count(), 0, "no injected img element");
  assert.equal(await page.evaluate(() => window.__hostile ?? null), null, "no inline handler ran");

  // --- 9. Narrow viewport (390px): no document overflow, wide sections scroll in their boxes ---
  step = "narrow 390px layout";
  await openContext({ width: 390, timezoneId: "America/Sao_Paulo" });
  await openDay("withSeries");
  const docDims = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  assert.ok(docDims.scroll <= docDims.client + 1, `no document overflow at 390px, saw ${JSON.stringify(docDims)}`);
  const servicesScroll = await page
    .locator('[data-overnight-scroll="services"]')
    .evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  assert.ok(servicesScroll.scroll > servicesScroll.client, "services grid scrolls sideways in its own box at 390px");

  // --- 11. Unavailable snapshot (never read): notice shown, no overnight body, frame glyph is — ---
  step = "unavailable snapshot";
  await openContext({ width: 1440, timezoneId: "America/Sao_Paulo" });
  state.snapshot = () => ({ available: false, pathId: "path-overnight", reason: "missing" });
  await page.goto(`${base}/overnight`);
  await page.locator('[data-work-notice="unavailable"]').waitFor();
  assert.deepEqual(
    await page.locator('[data-work-notice="unavailable"] p').allTextContents(),
    ["Snapshot indisponível", "O arquivo de snapshot não pôde ser lido."],
    "unavailable notice matches other work screens",
  );
  assert.equal(await page.locator('section[data-screen-label="Madrugada"]').count(), 0, "no overnight body without data");
  assert.equal(await frameOvernightGlyph().textContent(), DASH, "frame glyph falls back to em dash without snapshot");
  assert.equal(await frameOvernightGlyph().getAttribute("title"), "Carga diária: Não coletado");

  // --- 12. Unconfigured (work: false): notice shown, no snapshot request, no frame glyph ---
  step = "work=false unconfigured";
  await openContext({ width: 1440, timezoneId: "America/Sao_Paulo" });
  state.work = false;
  state.snapshotGets = 0;
  await page.goto(`${base}/overnight`);
  await page.locator('[data-work-notice="unconfigured"]').waitFor();
  assert.equal(state.snapshotGets, 0, "no snapshot request when work is false");
  assert.equal(await page.locator('[data-testid="frame-count-overnight"]').count(), 0, "no glyph when work is false");
  state.work = true;

  assert.deepEqual(pageErrors, [], "no uncaught page errors");
  console.log(
    "PASS overnight: new incidents + detail navigation, today + 4 loads, series sparklines (nulls/one/none/zero/absent), night band split across midnight, hour marks from end_at, fallback without series, partial/failed/historical states, Madrugada indisponível, frame glyph, narrow layout and unconfigured state",
  );
} catch (error) {
  console.error(`FAIL at step "${step}"`);
  throw error;
} finally {
  await context?.close().catch(() => {});
  await browser.close();
}
