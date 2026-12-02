// Browser test for /work/load, Carga diária, in real Chromium.
//
// The snapshot summary is built by the app's own reader and summary
// (lib/snapshot-format.ts, lib/work-summary.ts, loaded without a build) from
// the sample day of scripts/fixtures/snapshot-full.json and from days derived
// from it here: the session expired with yesterday's load, each other day
// status, the edges of the track, no dispatch sentence, a different dispatch,
// no summary, not collected. Route interception serves each one; the rest of
// the API is answered by scripts/lib/api-responders.mjs, the capabilities with
// or without workRenewCommand, and an unplanned request fails by name. The
// browser clock is fixed per case, so "today" never depends on when this runs.
//
// Covers: the header and its status line; the verdict of each day status and
// its sentence for ok and late only; the five facts; the last loads on the
// track with "após 05:00"; a load that crosses midnight, a start after 10:00, a
// missing end and no start in the table; yesterday's summary read just after
// midnight; the expired banner with the command and without it; the alert
// colour; the dispatch and alarm pairs as text; the not-collected block; the
// frame entry; the hero size and the sideways scroll at 390 px. The main walk
// runs with the browser in Asia/Tokyo, so a time read in the browser's zone
// instead of São Paulo fails.
//
// SCOTTY_TEST_TMP=/tmp/sct-j scripts/with-server.sh 3239 node scripts/test-work-load-ui.mjs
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

const RENEW = "renew-session --profile example";
const HOSTILE = '<img src=x onerror="window.__hostile=1">';
const MORNING = "2026-11-19T09:13:00-03:00";
const AFTER_MIDNIGHT = "2026-11-20T00:05:00-03:00";
// 13:30 in São Paulo is already 01:30 of the 20th in Tokyo.
const TOKYO_NEXT_DAY = "2026-11-19T13:30:00-03:00";

// --- The days, all derived from the sample day ---
const SAMPLE = JSON.parse(fs.readFileSync(new URL("./fixtures/snapshot-full.json", import.meta.url), "utf8"));

function day(mutate) {
  const doc = structuredClone(SAMPLE);
  if (mutate) mutate(doc.sources.daily_load, doc);
  return doc;
}

const at = (date, time) => `${date}T${time}-03:00`;
const load5 = (date, start, end) => ({ date, started_at: at(date, start), finished_at: at(date, end), state: "SUCCEEDED" });

const DAYS = {
  sample: day(),
  expired: day((src) => {
    src.status = "auth_expired";
    src.complete = false;
    src.error = "Synthetic session expiry";
    src.last_attempt_at = "2026-11-19T09:10:00-03:00";
    src.last_success_at = "2026-11-18T23:29:00-03:00";
    src.summary = {
      date: "2026-11-18",
      day_status: "late",
      started_at: at("2026-11-18", "07:25:30"),
      finished_at: at("2026-11-18", "08:11:07"),
      state: "SUCCEEDED",
      failures: 0,
      failures_since: "2026-11-17",
    };
    src.days = [
      load5("2026-11-18", "07:25:30", "08:11:07"),
      load5("2026-11-17", "03:25:00", "04:09:59"),
      load5("2026-11-14", "03:18:00", "04:01:59"),
      load5("2026-11-13", "03:53:00", "04:39:51"),
      load5("2026-11-12", "03:53:00", "04:35:38"),
    ];
    src.dispatch = [
      { label: "Rule A", value: "ENABLED · 1/1 targets" },
      { label: "Rule B", value: "ENABLED · 1/1 targets" },
    ];
    src.alarms = ["a", "b", "c"].map((x) => ({ label: `alarm-${x}`, value: "INSUFFICIENT_DATA" }));
  }),
  notRun: day((src) => {
    src.summary = { date: "2026-11-19", day_status: "not_run", state: "NOT_STARTED" };
  }),
  failed: day((src) => {
    src.summary = { ...src.summary, day_status: "failed", state: "FAILED", failures: 2 };
  }),
  notExpected: day((src) => {
    src.summary = { date: "2026-11-19", day_status: "not_expected" };
  }),
  edges: day((src) => {
    src.days = [
      // Crosses midnight: starts at 23:50 and ends on the 20th.
      { date: "2026-11-19", started_at: at("2026-11-19", "23:50:00"), finished_at: "2026-11-20T00:41:30-03:00", state: "SUCCEEDED" },
      // Starts after 10:00: clipped off the track.
      { date: "2026-11-18", started_at: at("2026-11-18", "10:30:00"), finished_at: at("2026-11-18", "11:15:00"), state: "SUCCEEDED" },
      // No end: a mark at the start.
      { date: "2026-11-17", started_at: at("2026-11-17", "04:15:00"), state: "RUNNING" },
      // No start: no bar.
      { date: "2026-11-16", state: "FAILED" },
    ];
    src.summary = { ...src.summary, finished_at: undefined };
    delete src.summary.finished_at;
  }),
  noDispatchExpected: day((src) => {
    delete src.dispatch_expected;
    src.dispatch = [];
    src.alarms = [{ label: HOSTILE, value: "OK" }];
  }),
  dispatchFalse: day((src) => {
    src.dispatch_expected = false;
  }),
  noSummary: day((src) => {
    delete src.summary;
  }),
  notCollected: day((src) => {
    src.status = "not_collected";
    src.complete = false;
    src.last_attempt_at = null;
    src.last_success_at = null;
    src.error = null;
    delete src.summary;
    src.days = [];
    src.dispatch = [];
    src.alarms = [];
  }),
};

function summaryOf(name) {
  const parsed = readSnapshotDocument(DAYS[name]);
  assert.ok(parsed.ok, `day ${name} parses: ${parsed.reason}`);
  const summary = summarizeSnapshot(parsed.snapshot, SETTINGS);
  return JSON.parse(JSON.stringify({
    available: true,
    pathId: "path-load",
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
const state = { renew: null, snapshot: () => summaryOf("sample") };

async function openContext({ width = 1440, timezoneId = "Asia/Tokyo" } = {}) {
  if (context) await context.close().catch(() => {});
  context = await browser.newContext({ viewport: { width, height: 1000 }, timezoneId, locale: "pt-BR" });
  await context.addInitScript(() => {
    try {
      localStorage.setItem("bmus.theme", "light");
    } catch {
      // about:blank has no storage; the theme only matters on the app's pages.
    }
  });
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on("pageerror", (error) => pageErrors.push(`${step}: ${error.message}`));
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "GET" && path === "/api/work/snapshot") {
      return route.fulfill({ json: state.snapshot() });
    }
    if (await answerShared(route, { capabilities: { work: true, workRenewCommand: state.renew }, readOnly: false })) return;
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

const screen = () => page.locator('main[lang="pt-BR"][aria-label="Carga diária"]');
const body = () => page.locator('section[data-screen-label="Carga diária"]');
const statusLabel = () => page.locator("[data-work-status-label]");
const verdict = () => page.locator("[data-load-verdict]");
const sentence = () => page.locator("[data-load-sentence]");
const dayLabel = () => page.locator("[data-load-day-label]");
const banner = () => page.locator("[data-load-expired]");
const dayRows = () => page.locator('[role="row"][data-load-day]');

async function openDay(name, { now = MORNING, renew = null } = {}) {
  state.snapshot = () => summaryOf(name);
  state.renew = renew;
  await page.clock.setFixedTime(new Date(now));
  await page.goto(`${base}/work/load`);
  await body().waitFor();
  await eventually(async () => (await page.locator("[data-work-status]").count()) === 1, `status line for ${name}`);
}

async function text(locator) {
  return (await locator.textContent())?.trim() ?? null;
}

async function facts() {
  return page.locator("[data-load-fact]").evaluateAll((els) =>
    Object.fromEntries(
      els.map((el) => [
        el.dataset.loadFact,
        [el.querySelector("dt").textContent, el.querySelector("[data-load-fact-value]").textContent, el.querySelector("[data-load-fact-sub]")?.textContent ?? null],
      ]),
    ),
  );
}

async function tableRows() {
  return dayRows().evaluateAll((els) =>
    els.map((el) => {
      const cells = [...el.querySelectorAll('[role="cell"]')];
      const bar = el.querySelector("[data-load-bar]");
      const note = el.querySelector("[data-load-after-limit]");
      return {
        cells: cells.slice(0, 5).map((cell) => cell.textContent),
        weight: getComputedStyle(cells[0].firstElementChild).fontWeight,
        bar: bar ? { left: Number(bar.dataset.left), width: Number(bar.dataset.width), openEnded: bar.hasAttribute("data-open-ended") } : null,
        note: note ? { text: note.textContent, side: note.dataset.loadAfterLimit } : null,
      };
    }),
  );
}

// Where each bar is drawn on its track, as a share of the track's width, so a
// bar whose style disagrees with the model fails even when its data attributes agree.
async function assertBarsDrawn(label) {
  const drawn = await page.locator("[data-load-bar]").evaluateAll((bars) =>
    bars.map((bar) => {
      const track = bar.closest("[data-load-track]").getBoundingClientRect();
      const box = bar.getBoundingClientRect();
      return {
        left: Number(bar.dataset.left),
        width: Number(bar.dataset.width),
        openEnded: bar.hasAttribute("data-open-ended"),
        drawnLeft: ((box.left - track.left) / track.width) * 100,
        drawnWidth: (box.width / track.width) * 100,
      };
    }),
  );
  assert.ok(drawn.length > 0, `${label}: at least one bar is drawn`);
  for (const bar of drawn) {
    assert.ok(Math.abs(bar.drawnLeft - bar.left) < 0.5, `${label}: a bar is drawn at ${bar.drawnLeft.toFixed(2)}% for ${bar.left}%`);
    if (!bar.openEnded) {
      assert.ok(Math.abs(bar.drawnWidth - bar.width) < 0.5, `${label}: a bar is drawn ${bar.drawnWidth.toFixed(2)}% wide for ${bar.width}%`);
    }
  }
}

async function pairs(name) {
  return page
    .locator(`[data-load-pairs="${name}"] [data-work-pair]`)
    .evaluateAll((els) => els.map((el) => [el.querySelector("dt").textContent, el.querySelector("dd").textContent]));
}

// The colour a CSS value paints in sRGB, read back from a canvas, and its
// contrast against the first opaque background up the tree.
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
    const lum = ([r, g, b]) => {
      const f = (u) => {
        const v = u / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const fg = toRgba(getComputedStyle(el).color);
    const alert = toRgba(getComputedStyle(document.documentElement).getPropertyValue("--alert").trim());
    if (fg === null) return { fg, alert, ratio: 0 };
    const hi = Math.max(lum(fg), lum(bg));
    const lo = Math.min(lum(fg), lum(bg));
    return { fg, alert, ratio: (hi + 0.05) / (lo + 0.05) };
  });
}

async function assertAlertText(locator, label) {
  const p = await paint(locator);
  assert.ok(p.fg !== null && p.alert !== null, `${label}: the text and the alert colours resolve`);
  assert.deepEqual(p.fg, p.alert, `${label}: drawn in the alert colour`);
  assert.ok(p.ratio >= 4.5, `${label}: alert text reaches 4.5:1, saw ${p.ratio.toFixed(2)}`);
}

const SAMPLE_FACTS = {
  start: ["Início", "04:15", "esperado até 05:00"],
  end: ["Fim", "05:05", "esperado até 09:00"],
  duration: ["Duração", "50 min 0 s", null],
  state: ["Estado do Glue", "SUCCEEDED", null],
  failures: ["Falhas da SFN", "0", "desde 15/11/2026"],
};

try {
  // --- The sample day, read the same morning, with the browser in Tokyo ---
  step = "sample day";
  await openContext();
  await openDay("sample");
  await screen().waitFor();
  assert.equal(await page.getByRole("heading", { level: 1, name: "Carga diária", exact: true }).count(), 1, "title");
  await page.getByText("Trabalho · AWS · horários de São Paulo", { exact: true }).waitFor();
  assert.equal(await page.locator("[data-work-header-actions]").count(), 1, "the header keeps a place for the refresh control");
  assert.equal(await text(page.locator("[data-load-source-label]")), "Daily load", "the source's label, as exported");
  assert.equal(await text(statusLabel()), "● Coleta completa", "complete status");
  assert.equal(await banner().count(), 0, "no expired banner");
  assert.equal(await page.locator("[data-work-note]").count(), 0, "no note for a complete source");
  assert.equal(await text(dayLabel()), "Carga de 19/11/2026", "today's load");
  assert.equal(await text(verdict()), "Rodou no horário", "ok verdict");
  assert.equal(await verdict().getAttribute("data-day-status"), "ok", "the collector's status");
  assert.equal(await text(sentence()), "Começou às 04:15 e terminou às 05:05, dentro da janela esperada.", "ok sentence");
  assert.deepEqual(await facts(), SAMPLE_FACTS, "the five facts");
  assert.equal(await page.getByRole("heading", { level: 2, name: "Últimas 5 cargas", exact: true }).count(), 1, "last loads heading");
  await page.getByText("Primeiro início de cada dia. Esperado de terça a sábado: início até 05:00, fim até 09:00.", { exact: true }).waitFor();
  const headers = await page.getByRole("table", { name: "Últimas 5 cargas" }).locator('[role="columnheader"]').allTextContents();
  assert.deepEqual(headers.slice(0, 5), ["Dia", "Estado do Glue", "Início", "Fim", "Duração"], "the table's columns");
  assert.ok(headers[5].includes("00h") && headers[5].includes("05h") && headers[5].includes("09h"), `the track's marks, saw ${headers[5]}`);
  assert.deepEqual(
    await tableRows(),
    [
      { cells: ["19/11/2026", "SUCCEEDED", "04:15", "05:05", "50 min 0 s"], weight: "400", bar: { left: 42.5, width: 8.33, openEnded: false }, note: null },
      { cells: ["18/11/2026", "SUCCEEDED", "04:20", "05:10", "50 min 0 s"], weight: "400", bar: { left: 43.33, width: 8.33, openEnded: false }, note: null },
    ],
    "the last loads on the track, read in São Paulo",
  );
  await assertBarsDrawn("sample day");
  assert.equal(await text(page.locator('[data-load-pairs="dispatch"] [data-load-pairs-note]')), "● Padrão de disparo por arquivo, como esperado", "dispatch as expected");
  assert.deepEqual(await pairs("dispatch"), [["Rule A", "Enabled"]], "dispatch pairs as exported");
  assert.equal(await text(page.locator('[data-load-pairs="alarms"] [data-load-pairs-note]')), "Informativos; não afetam o estado da carga.", "alarms are informative");
  assert.deepEqual(await pairs("alarms"), [["Alarm A", "OK"]], "alarm pairs as exported");
  assert.equal(await page.getByRole("heading", { level: 2, name: "Disparo", exact: true }).count(), 1, "dispatch heading");
  assert.equal(await page.getByRole("heading", { level: 2, name: "Alarmes da SFN", exact: true }).count(), 1, "alarms heading");
  await page.getByText("Lista vazia ou ausente não prova que não há trabalho.", { exact: true }).waitFor();
  const entry = page.locator('aside[aria-label="Navegação principal"] a[href="/work/load"]');
  // The entry and the screen read the same capabilities answer, so the entry is
  // drawn by the time the verdict is: counted, not waited for, so a missing one fails by name.
  assert.equal(await entry.count(), 1, "the frame has the Carga diária entry");
  assert.equal(await text(entry), "Carga diária", "the frame's entry");
  assert.equal(await entry.getAttribute("aria-current"), "page", "the entry is current on its page");
  assert.equal(await verdict().evaluate((el) => getComputedStyle(el).fontSize), "44px", "the verdict in large type on a wide window");

  // --- A Tokyo evening that is still the same day in São Paulo ---
  step = "tokyo next day";
  await openDay("sample", { now: TOKYO_NEXT_DAY });
  assert.equal(await text(dayLabel()), "Carga de 19/11/2026", "the day is São Paulo's, not the browser's");

  // --- The same summary read just after midnight: yesterday's load ---
  step = "after midnight";
  await openDay("sample", { now: AFTER_MIDNIGHT });
  assert.equal(await text(dayLabel()), "Carga de 19/11/2026 · último recorte coletado", "yesterday's summary is the last cut collected");
  assert.equal(await text(verdict()), "Rodou no horário", "the verdict is not recomputed");

  // --- Each other day status: the verdict alone ---
  for (const [name, status, expected] of [
    ["notRun", "not_run", "Não rodou"],
    ["failed", "failed", "Falhou"],
    ["notExpected", "not_expected", "Sem carga esperada"],
  ]) {
    step = `status ${status}`;
    await openDay(name);
    assert.equal(await text(verdict()), expected, `${status} verdict`);
    assert.equal(await verdict().getAttribute("data-day-status"), status, `${status} kept as it came`);
    assert.equal(await sentence().count(), 0, `${status}: no sentence under the verdict`);
  }
  step = "status not_run facts";
  await openDay("notRun");
  assert.deepEqual(
    Object.fromEntries(Object.entries(await facts()).map(([key, fact]) => [key, fact[1]])),
    { start: "—", end: "—", duration: "—", state: "NOT_STARTED", failures: "—" },
    "missing values are dashes",
  );

  // --- The edges of the track ---
  step = "track edges";
  await openDay("edges");
  assert.deepEqual(
    await tableRows(),
    [
      { cells: ["19/11/2026", "SUCCEEDED", "23:50", "00:41 de 20/11/2026", "51 min 30 s"], weight: "600", bar: null, note: { text: "após 05:00", side: "before" } },
      { cells: ["18/11/2026", "SUCCEEDED", "10:30", "11:15", "45 min 0 s"], weight: "600", bar: null, note: { text: "após 05:00", side: "before" } },
      { cells: ["17/11/2026", "RUNNING", "04:15", "—", "—"], weight: "400", bar: { left: 42.5, width: 0, openEnded: true }, note: null },
      { cells: ["16/11/2026", "FAILED", "—", "—", "—"], weight: "400", bar: null, note: null },
    ],
    "midnight, a start after 10:00, a missing end and no start",
  );
  await assertBarsDrawn("track edges");
  assert.equal(await text(sentence()), "Começou às 04:15 e terminou às —, dentro da janela esperada.", "a missing end in the sentence is a dash");
  assert.equal((await facts()).end[1], "—", "a missing end is a dash");
  assert.equal((await facts()).duration[1], "—", "with no end the duration is a dash");

  // --- Dispatch sentence absent, empty dispatch, a label that looks like markup ---
  step = "no dispatch sentence";
  await openDay("noDispatchExpected");
  assert.equal(await page.locator('[data-load-pairs="dispatch"] [data-load-pairs-note]').count(), 0, "absent dispatch_expected shows neither sentence");
  assert.equal(await text(page.locator('[data-load-pairs="dispatch"] [data-load-pairs-empty]')), "—", "no dispatch pair is a dash");
  assert.deepEqual(await pairs("alarms"), [[HOSTILE, "OK"]], "a label is shown as text");
  assert.equal(await page.locator('[data-load-pairs="alarms"] img').count(), 0, "no element is built from a label");
  assert.equal(await page.evaluate(() => window.__hostile ?? null), null, "no handler ran");

  step = "dispatch not as expected";
  await openDay("dispatchFalse");
  assert.equal(await text(page.locator('[data-load-pairs="dispatch"] [data-load-pairs-note]')), "Configuração diferente do esperado", "dispatch not as expected");
  assert.equal(await text(verdict()), "Rodou no horário", "the dispatch never changes the day's status");

  // --- No summary in the collection ---
  step = "no summary";
  await openDay("noSummary");
  assert.equal(await verdict().count(), 0, "no verdict without a summary");
  assert.equal(await text(page.locator("[data-work-empty] p").first()), "Nenhum resumo nesta coleta", "the block says the summary is missing");
  assert.equal(await dayRows().count(), 2, "the last loads are still shown");

  // --- Not collected ---
  step = "not collected";
  await openDay("notCollected");
  assert.equal(await text(statusLabel()), "○ Não coletado", "not collected status");
  assert.equal(await text(page.locator("[data-work-status-time]")), "Última atualização —", "no time for a source never collected");
  assert.deepEqual(
    await page.locator("[data-work-empty] p").allTextContents(),
    ["Ainda não coletado", "Nenhuma tentativa utilizável até agora. Não dá para dizer se a carga rodou."],
    "the not-collected block",
  );
  assert.equal(await verdict().count(), 0, "no verdict");
  assert.equal(await dayRows().count(), 0, "no table");

  // --- The session expired, in São Paulo's own time: yesterday's load and the banner ---
  step = "expired with the command";
  await openContext({ timezoneId: "America/Sao_Paulo" });
  await openDay("expired", { renew: RENEW });
  assert.equal(await text(statusLabel()), "⊘ Sessão expirada", "expired status");
  assert.equal(await text(page.locator("[data-work-status-time]")), "Última atualização 18/11/2026, 23:29", "the last success");
  await assertAlertText(statusLabel(), "expired status");
  await banner().waitFor();
  assert.equal(await text(page.locator("[data-load-expired-title]")), "⊘ Sem dado de hoje", "banner title");
  await assertAlertText(page.locator("[data-load-expired-title]"), "banner title");
  await banner().getByText("A sessão da AWS expirou. O que aparece abaixo é histórico e pode ter mudado.", { exact: true }).waitFor();
  assert.equal(await page.locator('[data-load-renew="command"]').count(), 1, "with the key set the banner shows the command");
  assert.equal(await text(page.locator('[data-load-renew="command"]')), `Renove no terminal: ${RENEW}`, "the command, set in the config");
  assert.equal(await text(page.locator('[data-load-renew="command"] code')), RENEW, "the command as code");
  assert.equal(await page.locator('[data-load-renew="outside"]').count(), 0, "no outside-Houston line with a command");
  assert.equal(await page.locator("[data-work-note]").count(), 0, "the banner stands in for the note");
  assert.equal(await text(dayLabel()), "Carga de 18/11/2026 · último recorte coletado", "yesterday's load");
  assert.equal(await text(verdict()), "Rodou atrasada", "late verdict");
  assert.equal(
    await text(sentence()),
    "Começou às 07:25. O início era esperado até 05:00; terminou às 08:11, antes do limite de 09:00.",
    "late sentence",
  );
  assert.deepEqual(
    await facts(),
    {
      start: ["Início", "07:25", "esperado até 05:00"],
      end: ["Fim", "08:11", "esperado até 09:00"],
      duration: ["Duração", "45 min 37 s", null],
      state: ["Estado do Glue", "SUCCEEDED", null],
      failures: ["Falhas da SFN", "0", "desde 17/11/2026"],
    },
    "the five facts of yesterday's load",
  );
  const expiredRows = await tableRows();
  assert.equal(expiredRows.length, 5, "the last five loads");
  await assertBarsDrawn("expired");
  assert.deepEqual(expiredRows[0].cells, ["18/11/2026", "SUCCEEDED", "07:25", "08:11", "45 min 37 s"], "the late row");
  assert.equal(expiredRows[0].weight, "600", "the late row is drawn heavier");
  assert.deepEqual(expiredRows[0].note, { text: "após 05:00", side: "after" }, "the note sits after the bar");
  assert.ok(expiredRows[0].bar !== null && expiredRows[0].bar.left === 74.25, `the late bar starts at 07:25, saw ${JSON.stringify(expiredRows[0].bar)}`);
  for (const row of expiredRows.slice(1)) {
    assert.equal(row.weight, "400", `${row.cells[0]} is drawn in the regular weight`);
    assert.equal(row.note, null, `${row.cells[0]} has no note`);
  }
  assert.deepEqual(await pairs("alarms"), [["alarm-a", "INSUFFICIENT_DATA"], ["alarm-b", "INSUFFICIENT_DATA"], ["alarm-c", "INSUFFICIENT_DATA"]], "the alarms");

  step = "expired without the command";
  await openDay("expired", { renew: null });
  await banner().waitFor();
  assert.equal(await page.locator('[data-load-renew="outside"]').count(), 1, "without the key the banner says the session is renewed outside Houston");
  assert.equal(await text(page.locator('[data-load-renew="outside"]')), "Renove a sessão fora do Houston.", "renewed outside Houston");
  assert.equal(await page.locator('[data-load-renew="command"]').count(), 0, "no command without the key");
  assert.equal(await banner().locator("code").count(), 0, "no code element without the key");

  // --- The snapshot turns unreadable: the snapshot's own banner, not the session's ---
  step = "historical snapshot";
  await openDay("expired", { renew: RENEW });
  await banner().waitFor();
  state.snapshot = () => ({ available: false, pathId: "path-load", reason: "unreadable" });
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await eventually(async () => (await text(statusLabel())) === "◌ Histórico", "◌ Histórico");
  await page.locator('[data-work-notice="historical"]').waitFor();
  assert.equal(await banner().count(), 0, "a historical snapshot shows its banner instead of the session's");
  assert.equal(await text(verdict()), "Rodou atrasada", "the held load stays");

  // --- A narrow window: the verdict at 30 px, the table scrolls in its own box ---
  step = "narrow";
  await openContext({ width: 390, timezoneId: "America/Sao_Paulo" });
  await openDay("expired", { renew: RENEW });
  assert.equal(await verdict().evaluate((el) => getComputedStyle(el).fontSize), "30px", "the verdict at 30 px on a narrow window");
  const scroll = await page.locator("[data-work-table-scroll]").evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  assert.ok(scroll.scroll > scroll.client, `the table scrolls sideways in its box, saw ${JSON.stringify(scroll)}`);
  const pageScroll = await screen().evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  assert.ok(pageScroll.scroll <= pageScroll.client, `the page itself does not scroll sideways, saw ${JSON.stringify(pageScroll)}`);

  assert.deepEqual(pageErrors, [], "no page error");
  console.log("PASS work load: verdicts and sentences, facts, the track and its edges, midnight, the expired banner with and without the command, pairs as text, not collected, the frame entry and the narrow layout");
} catch (error) {
  console.error(`FAIL at step "${step}"`);
  throw error;
} finally {
  await context?.close().catch(() => {});
  await browser.close();
}
