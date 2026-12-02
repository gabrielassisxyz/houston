// Browser test for /work/incidents/<key>, the incident detail, in real Chromium.
// The snapshot summary and every detail answer are built by the app's own
// reader, summary and detail shaper (lib/snapshot-format.ts,
// lib/work-summary.ts, loaded without a build) from the sample day of
// scripts/fixtures/snapshot-full.json, extended here with three incidents: one
// whose notes disagree on kind and hidden, with 201 tasks and hostile links,
// one with no detail of its own, and one whose key holds /, %, ?, # and a
// space. Route interception serves each day; the rest of the API is answered by
// scripts/lib/api-responders.mjs and an unplanned request fails by name.
//
// Covers: the queue from a filtered list and from a pasted link, previous and
// next that never wrap and replace the history entry; Escape, the way back and
// the browser's Back returning to the list with its filter and chip and
// focusing the open row in view; Escape doing nothing while the read-only
// banner's dialog is open; a key the snapshot lacks, at open and after a
// refetch, never said to be closed; the detail kept on screen while a new
// revision is read; the historical snapshot, with a detail opened before and
// one never opened; notes behind "Mostrar ocultas (N)", counted by hidden and
// held per incident; the attribute strip as exported and its fallback; the
// child task table, its empty line and "Lista truncada"; the transcript
// disclosure and its absence; javascript: links as text; a key with reserved
// characters opened through the page; alert text at 4.5:1 or better in light,
// dark and nord.
//
// SCOTTY_TEST_TMP=/tmp/sct-f scripts/with-server.sh 3231 node scripts/test-work-incident-detail.mjs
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
const PATH_ID = "path-incident-detail";

// --- The days, all derived from the sample day ---
const SAMPLE = JSON.parse(fs.readFileSync(new URL("./fixtures/snapshot-full.json", import.meta.url), "utf8"));
const KEY1 = "00000000000000000000000000000101";
const KEY2 = "00000000000000000000000000000102";
const KEY3 = "00000000000000000000000000000103";
const KEY4 = "00000000000000000000000000000104";
// `%2F` inside the key catches a second decode: it would turn into a `/`.
const ODD_KEY = "odd/key %2F?#5";
const EARLIER = "2026-11-18T09:10:30-03:00";
const DETAIL_MAIN = 'main[lang="pt-BR"][aria-label="Detalhe do incidente"]';
const UNAVAILABLE_TEXT = "Detalhe indisponível: o snapshot não pôde ser lido e este incidente não tinha sido aberto antes.";

function note(author, kind, hidden, at, body) {
  return { author, kind, hidden, at, body };
}

function billingTasks() {
  const tasks = [];
  for (let i = 1; i <= 201; i += 1) {
    const n = String(i).padStart(8, "0");
    const task = { key: `task-${n}`, number: `TASK${n}`, title: `Synthetic follow-up ${i}`, state: "Open", group: "Example group" };
    if (i === 1) Object.assign(task, { assignee: "Example assignee", updated_at: "19/11/2026 08:30:00", link: "javascript:alert(1)" });
    if (i === 2) task.link = `https://example.com/incident_task.do?sys_id=${n}`;
    if (i === 3) task.link = `https://example.com/incident_task.do?sys_id=${n}`;
    tasks.push(task);
  }
  return tasks;
}

function queueDay(doc) {
  doc.sources.incidents.records.push(
    {
      key: KEY3, number: "INC00000003", title: "Synthetic billing incident", state: "In Progress",
      link: "javascript:alert(1)", type: "business", service: "service-c", priority: "1 - Critical",
      assignee: "Example assignee", opened_at: "16/11/2026 08:00:00", updated_at: "18/11/2026 10:00:00",
      detail: {
        description: "Synthetic billing description.\nSecond line.",
        classification: [{ label: "Category", value: "Example category", sub: "Example subcategory" }],
        opening: [{ label: "Channel", value: "Portal" }, { label: "Segment", value: "Segment A" }],
        notes: [
          note("Example author", "work", true, "2026-11-19T08:00:00-03:00", "Synthetic hidden work note."),
          note("System", "system", false, "2026-11-19T07:00:00-03:00", "Synthetic visible system note."),
          note("System", "opening", false, "2026-11-19T06:00:00-03:00", "Synthetic visible opening note."),
          note("Example author", "work", false, "2026-11-19T05:00:00-03:00", "Synthetic visible work note."),
        ],
        tasks: billingTasks(),
        attachments: [
          { name: "evidence-a.txt", meta: "1 KB · text/plain", link: "https://example.com/sys_attachment.do?sys_id=a" },
          { name: "evidence-b.txt", meta: "2 KB · text/plain", link: "javascript:alert(1)" },
          { name: "evidence-c.txt", meta: "3 KB · text/plain", link: "https://example.com/sys_attachment.do?sys_id=c" },
        ],
      },
    },
    {
      key: KEY4, number: "INC00000004", title: "Synthetic latency alarm", state: "New",
      link: "https://example.com/incident.do?sys_id=4", type: "monitoring", priority: "4 - Low",
      detail: { description: "Synthetic latency description.", attributes: [] },
    },
    {
      key: ODD_KEY, number: "INC00000005", title: "Synthetic incident with an odd key", state: "New",
      link: "https://example.com/incident.do?sys_id=5", type: "security",
      detail: { transcript: '{"synthetic": true}' },
    },
  );
}

function day(...mutations) {
  const doc = structuredClone(SAMPLE);
  for (const mutate of mutations) mutate(doc.sources.incidents, doc);
  return doc;
}

const DAYS = {
  queue: day((src, doc) => queueDay(doc)),
  updated: day(
    (src, doc) => queueDay(doc),
    (src) => {
      src.records[0].title = "Synthetic business incident, updated";
    },
  ),
  vanished: day(
    (src, doc) => queueDay(doc),
    (src) => {
      src.records = src.records.filter((record) => record.key !== KEY3);
    },
  ),
  long: day(
    (src, doc) => queueDay(doc),
    (src) => {
      for (let i = 1; i <= 40; i += 1) {
        const n = String(100 + i).padStart(8, "0");
        src.records.push({
          key: `long-${n}`, number: `INC${n}`, title: `Synthetic queued incident ${i}`, state: "New",
          link: `https://example.com/incident.do?sys_id=long-${n}`, type: "business",
        });
      }
    },
  ),
  expired: day(
    (src, doc) => queueDay(doc),
    (src) => {
      src.status = "auth_expired";
      src.complete = false;
      src.error = "Synthetic session expiry";
      src.last_success_at = EARLIER;
    },
  ),
  error: day(
    (src, doc) => queueDay(doc),
    (src) => {
      src.status = "error";
      src.complete = false;
      src.error = "Synthetic collection failure";
      src.last_success_at = EARLIER;
    },
  ),
};

// The builders turn a refused link into null before it leaves the server. A
// hostile link written straight into an answer stands for one that skipped
// them, which the page must still refuse on its own.
function afterSummary(summary) {
  const record = summary.sources.incidents.records.find((r) => r.key === KEY4);
  if (record) record.link = "javascript:alert(2)";
}

function afterDetail(incident) {
  if (incident.key !== KEY3) return;
  incident.detail.tasks[2].link = "javascript:alert(3)";
  incident.detail.attachments[2].link = "javascript:alert(4)";
}

function parsedDay(name) {
  const parsed = readSnapshotDocument(DAYS[name]);
  assert.ok(parsed.ok, `day ${name} parses: ${parsed.reason}`);
  return parsed.snapshot;
}

function summaryOf(name) {
  const summary = summarizeSnapshot(parsedDay(name), SETTINGS);
  afterSummary(summary);
  return JSON.parse(JSON.stringify({
    available: true,
    pathId: PATH_ID,
    revision: `rev-${name}`,
    generatedAt: summary.generatedAt,
    sources: summary.sources,
    comparison: summary.comparison,
  }));
}

function detailOf(name, key) {
  const snapshot = parsedDay(name);
  const record = snapshot.tickets.incidents.records.find((entry) => entry.key === key);
  if (!record) return { status: 404, json: { missing: true } };
  const incident = JSON.parse(JSON.stringify(shapeIncidentDetail(record, SETTINGS)));
  afterDetail(incident);
  return {
    status: 200,
    json: { available: true, pathId: PATH_ID, revision: `rev-${name}`, generatedAt: snapshot.generated_at ?? null, incident },
  };
}

// --- Browser plumbing ---
const browser = await chromium.launch();
let step = "start";
let context;
let page;
const pageErrors = [];
const state = { day: "queue", unreadable: false, readOnly: false, detailGets: [], detailGate: null };

async function openContext({ width = 1440, height = 1000, theme = "light" } = {}) {
  if (context) await context.close().catch(() => {});
  context = await browser.newContext({ viewport: { width, height }, timezoneId: "America/Sao_Paulo", locale: "pt-BR" });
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
      if (state.unreadable) return route.fulfill({ json: { available: false, pathId: PATH_ID, reason: "unreadable" } });
      return route.fulfill({ json: summaryOf(state.day) });
    }
    if (request.method() === "GET" && path.startsWith("/api/work/incidents/")) {
      const key = decodeURIComponent(path.slice("/api/work/incidents/".length));
      state.detailGets.push(key);
      if (state.detailGate) await state.detailGate;
      if (state.unreadable) return route.fulfill({ json: { available: false, pathId: PATH_ID, reason: "unreadable" } });
      return route.fulfill(detailOf(state.day, key));
    }
    if (await answerShared(route, { capabilities: { work: true }, readOnly: state.readOnly })) return;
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

const detailPath = (key) => `/work/incidents/${encodeURIComponent(key)}`;
const rows = () => page.locator('[role="row"][data-incident-key]');
const queueItems = () => page.locator("[data-incident-queue] button[data-queue-key]");
const position = () => page.locator("[data-incident-position]");
const heading = () => page.locator("[data-incident-header] h1");
const statusLabel = () => page.locator("[data-incident-header] [data-work-status-label]");
const navButton = (name) => page.locator("[data-incident-nav]").getByRole("button", { name, exact: true });
const pathOf = () => new URL(page.url()).pathname;
const searchOf = () => new URL(page.url()).searchParams;

// Hold every detail answer until the returned function is called; the reads
// asked meanwhile are recorded in state.detailGets from here on.
function holdDetails() {
  let release;
  state.detailGate = new Promise((resolve) => {
    release = resolve;
  });
  state.detailGets = [];
  return () => {
    state.detailGate = null;
    release();
  };
}

async function openList(dayName, search = "") {
  state.day = dayName;
  await page.goto(`${base}/work/incidents${search}`);
  await page.locator('section[data-screen-label="Incidentes"]').waitFor();
  await eventually(async () => (await rows().count()) > 0, `rows of ${dayName}`);
}

async function openDetail(dayName, key, search = "") {
  state.day = dayName;
  await page.goto(`${base}${detailPath(key)}${search}`);
  await page.locator('section[data-screen-label="Detalhe do incidente"]').waitFor();
}

async function waitTitle(expected) {
  await eventually(async () => (await heading().count()) === 1 && (await heading().textContent()) === expected, `title "${expected}"`);
}

async function queueNumbers() {
  return queueItems().evaluateAll((els) => els.map((el) => el.querySelector("span span").textContent));
}

async function focusedRowKey() {
  return page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.dataset.incidentKey ?? null : null));
}

// True when the focused row lies inside the scrolling page area.
async function focusedRowInView() {
  return page.evaluate(() => {
    const row = document.activeElement;
    const main = row?.closest("main");
    if (!row || !main) return false;
    const r = row.getBoundingClientRect();
    const m = main.getBoundingClientRect();
    return r.top >= m.top - 1 && r.bottom <= m.bottom + 1;
  });
}

// The colour a CSS value paints in sRGB, read back from a canvas so oklch and
// var() resolve exactly as the page draws them; the background is the first
// opaque one up the tree.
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
    const root = getComputedStyle(document.documentElement);
    const lum = ([r, g, b]) => {
      const f = (u) => {
        const v = u / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const fg = toRgba(getComputedStyle(el).color);
    if (fg === null) return { fg, bg, ratio: 0, alert: null };
    const hi = Math.max(lum(fg), lum(bg));
    const lo = Math.min(lum(fg), lum(bg));
    return { fg, bg, ratio: (hi + 0.05) / (lo + 0.05), alert: toRgba(root.getPropertyValue("--alert").trim()) };
  });
}

async function assertAlertText(locator, label) {
  const p = await paint(locator);
  assert.ok(p.fg !== null && p.alert !== null, `${label}: the text and the alert colours resolve`);
  assert.deepEqual(p.fg, p.alert, `${label}: drawn in the alert colour, saw ${p.fg} against ${p.alert}`);
  assert.ok(p.ratio >= 4.5, `${label}: alert text reaches 4.5:1, saw ${p.ratio.toFixed(2)} (${p.fg} on ${p.bg})`);
}

try {
  // --- A row of a filtered list opens the detail; the queue is that list ---
  step = "queue from a filtered list";
  await openContext();
  await openList("queue", "?type=business");
  assert.deepEqual(await rows().evaluateAll((els) => els.map((el) => el.dataset.incidentKey)), [KEY1, KEY3], "the business chip");
  await rows().nth(1).locator('[role="cell"]').nth(1).click();
  await eventually(async () => pathOf() === detailPath(KEY3), "the row opens its detail");
  await waitTitle("Synthetic billing incident");
  assert.equal(searchOf().get("type"), "business", "the detail carries the chip");
  assert.deepEqual(await queueNumbers(), ["INC00000001", "INC00000003"], "the queue is the filtered list, in snapshot order");
  assert.equal(await page.locator("[data-incident-queue] > div").first().textContent(), "Fila · 2 incidentes", "queue heading");
  assert.equal(await queueItems().nth(1).getAttribute("aria-current"), "true", "the open incident is current in the queue");
  assert.equal(await position().textContent(), "2 de 2", "position");
  assert.equal(await navButton("Próximo →").isDisabled(), true, "next never wraps past the last");
  assert.equal(await navButton("← Anterior").isDisabled(), false, "previous is open");
  const entry = page.locator('aside[aria-label="Navegação principal"]:visible').getByRole("link", { name: /^Incidentes/ });
  assert.equal(await entry.getAttribute("aria-current"), "page", "the frame's Incidentes entry stays active");
  const historyBefore = await page.evaluate(() => history.length);
  await navButton("← Anterior").click();
  await eventually(async () => pathOf() === detailPath(KEY1), "previous opens the first");
  await waitTitle("Synthetic business incident");
  assert.equal(searchOf().get("type"), "business", "previous keeps the chip");
  assert.equal(await position().textContent(), "1 de 2", "position after previous");
  assert.equal(await navButton("← Anterior").isDisabled(), true, "previous never wraps past the first");
  assert.equal(await page.evaluate(() => history.length), historyBefore, "stepping replaces the history entry");
  await queueItems().nth(1).click();
  await eventually(async () => pathOf() === detailPath(KEY3), "a queue item opens its incident");
  await waitTitle("Synthetic billing incident");
  await openList("queue", "?q=latency");
  await rows().nth(0).locator('[role="cell"]').nth(1).click();
  await waitTitle("Synthetic latency alarm");
  assert.deepEqual(await queueNumbers(), ["INC00000004"], "the queue is the text filter's list");
  assert.equal(await page.locator("[data-incident-queue] > div").first().textContent(), "Fila · 1 incidente", "one incident");
  assert.equal(await position().textContent(), "1 de 1", "alone in its queue");
  assert.equal(await navButton("← Anterior").isDisabled(), true, "nothing before");
  assert.equal(await navButton("Próximo →").isDisabled(), true, "nothing after");

  // --- A pasted link: the queue is every incident when the filter hides it ---
  step = "queue from a pasted link";
  await openDetail("queue", KEY2, "?type=business");
  await waitTitle("Synthetic monitoring incident");
  assert.deepEqual(
    await queueNumbers(),
    ["INC00000001", "INC00000002", "INC00000003", "INC00000004", "INC00000005"],
    "the chip hides the incident, so the queue is every incident",
  );
  assert.equal(await position().textContent(), "2 de 5", "position among every incident");
  await openDetail("queue", KEY1);
  await waitTitle("Synthetic business incident");
  assert.equal(await queueItems().count(), 5, "no filter: every incident");
  assert.equal(await navButton("← Anterior").isDisabled(), true, "first of five");

  // --- Show or hide the queue ---
  step = "queue toggle";
  await navButton("Ocultar fila").click();
  await eventually(async () => (await page.locator("[data-incident-queue]").count()) === 0, "the queue hides");
  await navButton("Próximo →").click();
  await waitTitle("Synthetic monitoring incident");
  assert.equal(await page.locator("[data-incident-queue]").count(), 0, "hidden stays hidden on the next incident");
  await navButton("Mostrar fila").click();
  await page.locator("[data-incident-queue]").waitFor();

  // --- Under 820 px the queue starts hidden; nothing scrolls the page sideways ---
  step = "narrow window";
  await openContext({ width: 819 });
  await openDetail("queue", KEY1);
  await waitTitle("Synthetic business incident");
  assert.equal(await page.locator("[data-incident-queue]").count(), 0, "the queue starts hidden under 820 px");
  await navButton("Mostrar fila").click();
  await page.locator("[data-incident-queue]").waitFor();
  await openContext({ width: 390 });
  await openDetail("queue", KEY3);
  await waitTitle("Synthetic billing incident");
  const sideways = await page.locator(DETAIL_MAIN).evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  assert.ok(sideways.scroll <= sideways.client + 1, `the page area does not scroll sideways at 390, saw ${JSON.stringify(sideways)}`);
  await openContext();

  // --- The header, the attribute strip as exported, the transcript ---
  step = "detail of the sample incident";
  await openDetail("queue", KEY1);
  await waitTitle("Synthetic business incident");
  assert.equal(await page.locator("[data-incident-number]").textContent(), "INC00000001", "number");
  assert.equal(await statusLabel().textContent(), "● Coleta completa", "the source's state");
  assert.equal(await page.locator("[data-incident-times]").textContent(), "Aberto em 18/11/2026 09:00:00 · Atualizado em 19/11/2026 08:45:00", "times as exported");
  assert.deepEqual(
    await page.locator("[data-incident-attributes] [data-attribute]").evaluateAll((els) => els.map((el) => Array.from(el.children, (c) => c.textContent))),
    [["Service", "service-a", "Primary"]],
    "the attribute strip is detail.attributes as exported",
  );
  const link = page.locator("[data-incident-nav]").getByRole("link", { name: "Abrir no ServiceNow ↗", exact: true });
  assert.equal(await link.getAttribute("href"), `https://example.com/incident.do?sys_id=${KEY1}`, "link out");
  assert.equal(await page.locator("[data-incident-description] p").textContent(), "Synthetic incident description.", "description");
  assert.deepEqual(
    await page.locator('[data-incident-pairs="classification"] [data-work-pair]').allTextContents(),
    ["CategoryExample category"],
    "classification pairs",
  );
  assert.equal(await page.locator('[data-incident-pairs="opening"] [data-section-meta]').textContent(), "1 campo útil", "opening meta");
  const transcriptButton = page.locator("[data-incident-transcript] button");
  assert.equal(await transcriptButton.textContent(), "Ver JSON bruto do transcript", "transcript closed");
  assert.equal(await transcriptButton.getAttribute("aria-expanded"), "false", "collapsed");
  assert.equal(await page.locator("[data-incident-transcript] pre").count(), 0, "no transcript until asked");
  await transcriptButton.click();
  await waitTitle("Synthetic business incident");
  assert.equal(await transcriptButton.textContent(), "Ocultar JSON bruto do transcript", "transcript open");
  assert.equal(await page.locator("[data-incident-transcript] pre").textContent(), "Synthetic transcript text.", "the transcript as text");
  assert.deepEqual(
    await page.locator("[data-incident-tasks] th").allTextContents(),
    ["Número", "Descrição", "Estado", "Grupo", "Responsável", "Atualizado em"],
    "the child task columns",
  );
  assert.deepEqual(
    await page.locator("[data-incident-tasks] tbody tr").first().locator("td").allTextContents(),
    ["TASK00000001", "Synthetic incident task", "Open", "Example group", "Example assignee", "19/11/2026 08:30:00"],
    "a child task row",
  );
  assert.equal(await page.locator("[data-incident-notes] [data-section-meta]").textContent(), "1 relevantes · 1 de sistema ou abertura filtradas", "sample notes line");

  // --- No detail of its own: the fallback strip, no transcript, no tasks ---
  step = "an incident with no detail";
  await queueItems().nth(1).click();
  await waitTitle("Synthetic monitoring incident");
  assert.deepEqual(
    await page.locator("[data-incident-attributes] [data-attribute]").evaluateAll((els) => els.map((el) => Array.from(el.children, (c) => c.textContent))),
    [["Tipo", "Monitoração"], ["Estado", "New"], ["Prioridade", "3 - Moderate"], ["Atribuído a", "Example assignee"]],
    "without attributes the strip shows the list record",
  );
  assert.equal(await page.locator("[data-incident-transcript]").count(), 0, "no transcript, no disclosure");
  assert.equal(await page.locator("[data-incident-tasks]").getByText("Nenhuma tarefa vinculada.", { exact: true }).count(), 1, "no task");
  assert.equal(await page.locator("[data-incident-tasks] table").count(), 0, "no task table");
  assert.equal(await page.locator("[data-incident-notes] [data-notes-toggle]").count(), 0, "no hidden note, no toggle");

  // --- Notes counted by hidden, revealed per incident for the page's life ---
  step = "notes";
  await queueItems().nth(2).click();
  await waitTitle("Synthetic billing incident");
  const notesMeta = page.locator("[data-incident-notes] [data-section-meta]");
  const notesToggle = page.locator("[data-incident-notes] [data-notes-toggle]");
  const shownNotes = () => page.locator("[data-incident-notes] [data-note] strong + span").allTextContents();
  assert.equal(await notesMeta.textContent(), "3 relevantes · 1 de sistema ou abertura filtradas", "both numbers count by hidden, not by kind");
  assert.equal(await notesToggle.textContent(), "Mostrar ocultas (1)", "the toggle names the hidden count");
  assert.deepEqual(await shownNotes(), ["Mensagem de sistema", "Mensagem inicial", "Anotações de trabalho"], "hidden notes are hidden by default, whatever their kind");
  await notesToggle.click();
  await eventually(async () => (await page.locator("[data-incident-notes] [data-note]").count()) === 4, "every note once revealed");
  assert.equal(await notesToggle.textContent(), "Ocultar automáticas/iniciais (1)", "the toggle turns");
  assert.equal(await page.locator('[data-note-hidden="true"] p').textContent(), "Synthetic hidden work note.", "the hidden work note shows");
  assert.equal(await page.locator('[data-note-hidden="true"] .font-mono').textContent(), "19/11/2026 08:00:00", "note time in the browser's zone");
  await queueItems().nth(0).click();
  await waitTitle("Synthetic business incident");
  assert.equal(await page.locator("[data-incident-notes] [data-notes-toggle]").textContent(), "Mostrar ocultas (1)", "another incident keeps its own choice");
  await queueItems().nth(2).click();
  await waitTitle("Synthetic billing incident");
  assert.equal(await page.locator("[data-incident-notes] [data-note]").count(), 4, "the choice holds for its incident");
  await page.reload();
  await waitTitle("Synthetic billing incident");
  assert.equal(await page.locator("[data-incident-notes] [data-note]").count(), 3, "a reload starts hidden again");

  // --- Child tasks: the table, the cut list, javascript: links as text ---
  step = "tasks and hostile links";
  assert.equal(await page.locator("[data-incident-tasks] tbody tr").count(), 200, "the reader keeps 200 tasks");
  assert.equal(await page.locator("[data-incident-tasks] [data-section-meta]").textContent(), "200", "task count");
  assert.deepEqual(await page.locator('[data-truncated="tasks"]').allTextContents(), ["Lista truncada"], "a list the reader cut says so");
  const taskCell = (n) => page.locator("[data-incident-tasks] tbody tr").nth(n).locator("td").first();
  assert.equal(await taskCell(0).locator("a").count(), 0, "a javascript: task link the builders refused has no anchor");
  assert.equal(await taskCell(0).textContent(), "TASK00000001", "it renders as text");
  assert.equal(await taskCell(1).locator("a").getAttribute("href"), "https://example.com/incident_task.do?sys_id=00000002", "a passing task link");
  assert.equal(await taskCell(2).locator("a").count(), 0, "a javascript: task link that skipped the builders has no anchor");
  assert.equal(await taskCell(2).textContent(), "TASK00000003", "it renders as text");
  assert.deepEqual(
    await page.locator("[data-incident-tasks] tbody tr").nth(3).locator("td").allTextContents(),
    ["TASK00000004", "Synthetic follow-up 4", "Open", "Example group", "—", "—"],
    "a field the task lacks is a dash",
  );
  const attachments = page.locator("[data-incident-attachments] [data-attachment]");
  assert.equal(await attachments.count(), 3, "three attachments");
  assert.equal(await attachments.nth(0).getByRole("link", { name: "Abrir anexo ↗" }).getAttribute("href"), "https://example.com/sys_attachment.do?sys_id=a", "a passing attachment link");
  assert.equal(await attachments.nth(1).getByText("Abrir anexo ↗").count(), 0, "a refused attachment link offers nothing to open");
  assert.equal(await attachments.nth(2).locator("a").count(), 0, "a javascript: attachment link that skipped the builders has no anchor");
  assert.equal(await attachments.nth(2).getByText("Abrir anexo ↗", { exact: true }).count(), 1, "it renders as text");
  assert.equal(await page.locator("[data-incident-nav]").getByText("Abrir no ServiceNow ↗").count(), 0, "a refused incident link offers no way out");
  assert.equal(await page.locator("[data-incident-transcript]").count(), 0, "no transcript, no disclosure");
  assert.deepEqual(
    await page.locator('[data-incident-pairs="classification"] [data-work-pair] dd').allTextContents(),
    ["Example category", "Example subcategory"],
    "a pair's sub line",
  );
  assert.equal(await page.locator('[data-incident-pairs="opening"] [data-section-meta]').textContent(), "2 campos úteis", "opening meta");
  await queueItems().nth(3).click();
  await waitTitle("Synthetic latency alarm");
  const outLink = page.locator("[data-incident-nav]").getByText("Abrir no ServiceNow ↗", { exact: true });
  assert.equal(await outLink.count(), 1, "a link out that skipped the builders still shows");
  assert.equal(await outLink.evaluate((el) => el.closest("a") === null), true, "and renders as text");
  assert.deepEqual(
    await page.locator("[data-incident-attributes] [data-attribute]").evaluateAll((els) => els.map((el) => Array.from(el.children, (c) => c.textContent))),
    [["Tipo", "Monitoração"], ["Estado", "New"], ["Prioridade", "4 - Low"], ["Atribuído a", "—"]],
    "an empty attribute list falls back to the list record, a missing field is a dash",
  );
  assert.equal(await page.locator('a[href^="javascript:"]').count(), 0, "no javascript: anchor anywhere");

  // --- A key with /, %, ?, # and a space opens through the page ---
  step = "reserved characters in the key";
  await openList("queue");
  state.detailGets = [];
  await rows().nth(4).locator('[role="cell"]').nth(1).click();
  await waitTitle("Synthetic incident with an odd key");
  assert.equal(new URL(page.url()).pathname, "/work/incidents/odd%2Fkey%20%252F%3F%235", "the key travels encoded in the path");
  assert.deepEqual(state.detailGets, [ODD_KEY], "the API route is asked for the key itself");
  assert.equal(await page.locator("[data-incident-number]").textContent(), "INC00000005", "the odd key's incident");
  assert.equal(await position().textContent(), "5 de 5", "found in the queue");
  await page.reload();
  await waitTitle("Synthetic incident with an odd key");
  await openDetail("queue", ODD_KEY, "?q=odd");
  await waitTitle("Synthetic incident with an odd key");
  assert.equal(await position().textContent(), "1 de 1", "a pasted link with the odd key");

  // --- Escape, the way back and the browser's Back: the list, its filter, the row ---
  step = "escape and back";
  await openList("long", "?q=synthetic&type=business");
  const businessCount = await rows().count();
  await rows().nth(businessCount - 1).locator('[role="cell"]').nth(1).click();
  await waitTitle("Synthetic queued incident 40");
  await page.keyboard.press("Escape");
  await eventually(async () => pathOf() === "/work/incidents", "Escape returns to the list");
  assert.equal(searchOf().get("q"), "synthetic", "with its filter");
  assert.equal(searchOf().get("type"), "business", "and its chip");
  await eventually(async () => (await focusedRowKey()) === "long-00000140", "Escape focuses the row that was open");
  await eventually(focusedRowInView, "the focused row is scrolled into view");
  await page.keyboard.press("Enter");
  await waitTitle("Synthetic queued incident 40");
  await navButton("← Anterior").click();
  await waitTitle("Synthetic queued incident 39");
  await navButton("← Voltar para a lista").click();
  await eventually(async () => pathOf() === "/work/incidents" && searchOf().get("type") === "business", "the way back returns to the list");
  await eventually(async () => (await focusedRowKey()) === "long-00000139", "the way back focuses the row open last");
  await eventually(focusedRowInView, "in view");
  await page.keyboard.press("Enter");
  await waitTitle("Synthetic queued incident 39");
  await navButton("Próximo →").click();
  await waitTitle("Synthetic queued incident 40");
  await page.goBack();
  await eventually(async () => pathOf() === "/work/incidents" && searchOf().get("q") === "synthetic", "Back leads to the list after stepping");
  await eventually(async () => (await focusedRowKey()) === "long-00000140", "Back focuses the row open last");

  // --- Escape does nothing while the read-only banner's dialog is open ---
  step = "escape under an overlay";
  state.readOnly = true;
  await openDetail("queue", KEY1, "?type=business");
  await waitTitle("Synthetic business incident");
  await page.getByRole("button", { name: "Read Only Mode", exact: true }).click();
  await page.locator("[data-viewer-dialog]").waitFor();
  await page.keyboard.press("Escape");
  await eventually(async () => (await page.locator("[data-viewer-dialog]").count()) === 0, "Escape closes the dialog");
  assert.equal(pathOf(), detailPath(KEY1), "and leaves the detail open");
  await page.keyboard.press("Escape");
  await eventually(async () => pathOf() === "/work/incidents" && searchOf().get("type") === "business", "the next Escape returns to the list");
  state.readOnly = false;

  // --- A key the snapshot lacks: at open, and after a refetch ---
  // The detail route is held unanswered in both cases: the snapshot alone
  // says the key is gone, and the page must not wait for the 404.
  step = "missing at open";
  await openContext();
  let releaseDetails = holdDetails();
  await openDetail("queue", "no-such-key", "?type=business");
  const missing = page.locator('[data-incident-message="missing"]');
  await eventually(async () => (await missing.count()) === 1, "the missing view shows from the snapshot alone, at open");
  // The view may come before the hook even asks; either way the read is held, never answered.
  await eventually(async () => state.detailGets.includes("no-such-key"), "the detail read, asked and still held");
  assert.equal(await missing.count(), 1, "the missing view stands while the detail read is held");
  releaseDetails();
  assert.deepEqual(
    await missing.locator("p").allTextContents(),
    ["Incidente não encontrado", "O snapshot atual não traz um incidente com esta chave. Volte para a lista para ver os incidentes da coleta."],
    "the missing-incident view",
  );
  assert.doesNotMatch(await page.locator(DETAIL_MAIN).innerText(), /encerrad|fechad|resolvid|cancelad|closed/i, "never says the incident was closed");
  await navButton("← Voltar para a lista").click();
  await eventually(async () => pathOf() === "/work/incidents" && searchOf().get("type") === "business", "the missing view's way back");

  step = "missing after a refetch";
  await openDetail("queue", KEY3);
  await waitTitle("Synthetic billing incident");
  releaseDetails = holdDetails();
  state.day = "vanished";
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await eventually(async () => (await missing.count()) === 1, "the missing view shows from the snapshot alone, after a refetch");
  await eventually(async () => state.detailGets.includes(KEY3), "the new revision's detail read, asked and still held");
  assert.equal(await missing.count(), 1, "the missing view stands while the new detail read is held");
  releaseDetails();
  assert.equal(await heading().count(), 0, "the vanished incident's detail is gone");
  assert.doesNotMatch(await page.locator(DETAIL_MAIN).innerText(), /encerrad|fechad|resolvid|cancelad|closed/i, "never says the incident was closed");

  // --- A new revision: the detail stays until the new read answers ---
  step = "new revision";
  await openDetail("queue", KEY1);
  await waitTitle("Synthetic business incident");
  await page.evaluate(() => {
    window.__detailBlinked = false;
    const observer = new MutationObserver(() => {
      const gone = document.querySelector("[data-incident-header] h1") === null;
      const loading = document.querySelector('[data-incident-message="loading"]') !== null;
      if (gone || loading) window.__detailBlinked = true;
    });
    observer.observe(document.querySelector('main[aria-label="Detalhe do incidente"]'), { childList: true, subtree: true });
  });
  releaseDetails = holdDetails();
  state.day = "updated";
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await eventually(async () => state.detailGets.length === 1, "the new revision asks for the detail again");
  await eventually(async () => (await page.locator('[aria-busy="true"] [data-incident-header]').count()) === 1, "the held detail is marked busy");
  assert.equal(await heading().textContent(), "Synthetic business incident", "the old read stays on screen");
  releaseDetails();
  await waitTitle("Synthetic business incident, updated");
  assert.equal(await page.locator('[aria-busy="true"]').count(), 0, "no longer busy");
  assert.equal(await page.evaluate(() => window.__detailBlinked), false, "never fell back to a loading state");

  // --- The snapshot turns historical: opened before opens, never opened does not ---
  step = "historical";
  state.day = "queue";
  await openDetail("queue", KEY1);
  await waitTitle("Synthetic business incident");
  state.unreadable = true;
  state.detailGets = [];
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await page.locator('[data-work-notice="historical"]').waitFor();
  await eventually(async () => (await statusLabel().textContent()) === "◌ Histórico", "the detail is marked Histórico");
  assert.equal(await page.locator('[data-incident-detail="historical"]').count(), 1, "the detail opened before stays");
  await assertAlertText(page.locator('[data-work-notice="historical"] strong'), "historical banner, light");
  await queueItems().nth(3).click();
  await eventually(async () => pathOf() === detailPath(KEY4), "a never-opened incident");
  const unavailable = page.locator('[data-incident-message="unavailable"]');
  await unavailable.waitFor();
  assert.equal(await unavailable.textContent(), UNAVAILABLE_TEXT, "the unavailable-detail text");
  assert.equal(await heading().count(), 0, "no detail for it");
  await queueItems().nth(0).click();
  await waitTitle("Synthetic business incident");
  assert.equal(await statusLabel().textContent(), "◌ Histórico", "the one opened before opens again, historical");
  assert.deepEqual(state.detailGets, [], "a historical snapshot never asks the server for a detail");
  await page.reload();
  await unavailable.waitFor();
  assert.equal(await unavailable.textContent(), UNAVAILABLE_TEXT, "after a reload nothing was opened before");
  state.unreadable = false;

  // --- Alert text of the header's state, and the banner, in every theme ---
  for (const theme of ["light", "dark", "nord"]) {
    step = `alert contrast ${theme}`;
    await openContext({ theme });
    await openDetail("expired", KEY1);
    await waitTitle("Synthetic business incident");
    assert.equal(await statusLabel().textContent(), "⊘ Sessão expirada", "expired label");
    await assertAlertText(statusLabel(), `expired label, ${theme}`);
    await openDetail("error", KEY1);
    await waitTitle("Synthetic business incident");
    assert.equal(await statusLabel().textContent(), "✕ Erro na coleta", "error label");
    await assertAlertText(statusLabel(), `error label, ${theme}`);
    if (theme !== "light") {
      state.day = "queue";
      await openDetail("queue", KEY1);
      await waitTitle("Synthetic business incident");
      state.unreadable = true;
      await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
      await page.locator('[data-work-notice="historical"]').waitFor();
      await assertAlertText(page.locator('[data-work-notice="historical"] strong'), `historical banner, ${theme}`);
      state.unreadable = false;
    }
  }

  assert.deepEqual(pageErrors, [], "no uncaught page errors");
  console.log("PASS work-incident-detail: queue from a filtered list and a pasted link, no wrapping, Escape and Back to the focused row, Escape under an overlay, missing at open and after a refetch, a new revision kept on screen, the historical cases, notes by hidden, attribute strip and fallback, task table and Lista truncada, transcript disclosure, javascript: links as text, a key with reserved characters, alert contrast in light, dark and nord");
} catch (error) {
  console.error(`FAIL at step "${step}"`);
  throw error;
} finally {
  await browser.close();
}
