// Browser test for `/` (Início, the home page) in real Chromium.
//
// Builds snapshot summaries through the app's own reader and summary
// (lib/snapshot-format.ts, lib/work-summary.ts) from scripts/fixtures/snapshot-full.json
// and days derived from it here: complete (2 new incidents and 1 new incident),
// auth_expired, not_collected, partial_first, partial_historical, error,
// historical snapshot (becomes unreadable while holding a complete reading),
// no comparison reference, and stale/late daily load.
//
// Also tests "Tarefas" across projects (in_progress + hooked, excluding epics
// and archived, next ready bead in board priority order ignoring blocked and
// deferred, dashed style, opening /all?bead=<namespaced-id> through a client-side
// Next.js Link with the drawer open), incomplete-project notice while still naming next, work=false
// (only Tarefas, zero snapshot requests), empty registry linking to Ajustes,
// responsive 1150px layout, hostile text safety, and deletion of launcher.tsx.
//
// SCOTTY_TEST_TMP=/tmp/sct-f scripts/with-server.sh 3231 node scripts/test-home.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";
import { chromium } from "playwright";
import { answerShared, failUnknown } from "./lib/api-responders.mjs";

const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, "Set SCOTTY_TEST_URL to an isolated server started from the current build");

assert.equal(
  fs.existsSync(new URL("../components/launcher.tsx", import.meta.url)),
  false,
  "components/launcher.tsx must not exist",
);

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
const { buildPipelineView, pipelineHomeCounts } = load("work-pipeline");

const SETTINGS = { serviceNowHost: "example.com", githubOrgs: ["org"] };
const DASH = "—";
const MORNING = "2026-11-19T09:13:00-03:00";
const EARLIER = "2026-11-18T09:10:30-03:00";
const HOSTILE = '<img src=x onerror="window.__homeHostile=1">';
const SAMPLE = JSON.parse(fs.readFileSync(new URL("./fixtures/snapshot-full.json", import.meta.url), "utf8"));
const KEY1 = "00000000000000000000000000000101";
const KEY2 = "00000000000000000000000000000102";

function day(mutate) {
  const doc = structuredClone(SAMPLE);
  // Add a second waiting run, a recent failure, an old (>14d) failure, a
  // non-anomalous PR and a successful run with existing_prs so Esteira's
  // three home counts are distinct and exercise every panel boundary.
  doc.sources.pipeline.records.push(
    {
      key: "run:org/repo-a:103",
      kind: "run",
      repo: "org/repo-a",
      id: 103,
      created_at: "2026-11-19T08:30:00-03:00",
      status: "waiting",
      conclusion: null,
      head: "release/example-b",
      changes: [],
      existing_prs: [],
      annotations_complete: true,
      gates: [],
      scheduled_for: [],
      known_warning: false,
    },
    {
      key: "run:org/repo-a:104",
      kind: "run",
      repo: "org/repo-a",
      id: 104,
      created_at: "2026-11-18T12:00:00-03:00",
      status: "completed",
      conclusion: "failure",
      head: "release/example-c",
      gates: ["gate-a"],
      annotations_complete: true,
      known_warning: false,
    },
    {
      key: "run:org/repo-a:105",
      kind: "run",
      repo: "org/repo-a",
      id: 105,
      created_at: "2026-10-01T12:00:00-03:00",
      status: "completed",
      conclusion: "failure",
      head: "release/old-failure",
      gates: ["gate-old"],
      annotations_complete: true,
      known_warning: false,
    },
    {
      key: "run:org/repo-a:106",
      kind: "run",
      repo: "org/repo-a",
      id: 106,
      created_at: "2026-11-19T06:00:00-03:00",
      status: "completed",
      conclusion: "success",
      head: "release/existing-pr",
      existing_prs: [201],
    },
    {
      key: "run:org/repo-a:107",
      kind: "run",
      repo: "org/repo-a",
      id: 107,
      created_at: "2026-11-19T06:30:00-03:00",
      status: "completed",
      conclusion: "success",
      head: "release/existing-pr-2",
      existing_prs: [203],
    },
    {
      key: "pr:org/repo-b:202",
      kind: "pr",
      repo: "org/repo-b",
      number: 202,
      base: "main",
      head: "feature/clean",
      anomalies: [],
      author: "human",
      created_at: "2026-11-19T07:00:00-03:00",
    },
    {
      key: "pr:org/repo-b:203",
      kind: "pr",
      repo: "org/repo-b",
      number: 203,
      base: "main",
      head: "dependabot/pkg",
      anomalies: ["dependabot_main"],
      author: "dependabot",
      created_at: "2026-11-19T07:10:00-03:00",
    },
    {
      key: "pr:org/repo-b:204",
      kind: "pr",
      repo: "org/repo-b",
      number: 204,
      base: "main",
      head: "release/dup",
      anomalies: ["multiple_main"],
      author: "human",
      created_at: "2026-11-19T07:20:00-03:00",
    },
  );
  if (mutate) mutate(doc);
  return doc;
}

const DAYS = {
  twoNew: day((doc) => {
    doc.comparison.sources.incidents.records[KEY2] = { kind: "new", changed: [], chronic: false };
    doc.sources.changes.records = [];
  }),
  oneNew: day(),
  expired: day((doc) => {
    for (const key of ["incidents", "approvals", "changes", "daily_load"]) {
      const src = doc.sources[key];
      src.status = "auth_expired";
      src.complete = false;
      src.error = "Synthetic session expiry";
      src.last_success_at = EARLIER;
    }
  }),
  notCollected: day((doc) => {
    for (const src of Object.values(doc.sources)) {
      if (!src || typeof src !== "object") continue;
      src.status = "not_collected";
      src.complete = false;
      src.last_attempt_at = null;
      src.last_success_at = null;
      src.error = null;
      if (Array.isArray(src.records)) src.records = [];
      if ("summary" in src) delete src.summary;
      if ("days" in src) src.days = [];
    }
  }),
  partialFirst: day((doc) => {
    for (const key of ["incidents", "approvals", "changes", "pipeline"]) {
      doc.sources[key].status = "partial";
      doc.sources[key].complete = false;
      doc.sources[key].last_success_at = null;
    }
  }),
  partialHistorical: day((doc) => {
    for (const key of ["incidents", "approvals", "changes", "pipeline"]) {
      doc.sources[key].status = "partial";
      doc.sources[key].complete = false;
      doc.sources[key].last_success_at = EARLIER;
    }
  }),
  errored: day((doc) => {
    doc.sources.incidents.status = "error";
    doc.sources.incidents.complete = false;
    doc.sources.incidents.error = "Synthetic error";
    doc.sources.pipeline.status = "error";
    doc.sources.pipeline.complete = false;
    doc.sources.pipeline.error = "Synthetic error";
  }),
  noReference: day((doc) => {
    doc.comparison = {
      snapshot_at: doc.generated_at,
      reference: null,
      sources: { incidents: { available: true, records: { [KEY1]: { kind: "new", changed: [], chronic: false } }, left: [] } },
    };
  }),
  lateLoad: day((doc) => {
    doc.sources.daily_load.summary.day_status = "late";
  }),
  staleLoad: day((doc) => {
    doc.sources.daily_load.summary.date = "2026-11-18";
  }),
};

function summaryOf(name) {
  const parsed = readSnapshotDocument(DAYS[name]);
  assert.ok(parsed.ok, `day ${name} parses: ${parsed.reason}`);
  const summary = summarizeSnapshot(parsed.snapshot, SETTINGS);
  return JSON.parse(
    JSON.stringify({
      available: true,
      pathId: "path-home",
      revision: `rev-${name}`,
      generatedAt: summary.generatedAt,
      sources: summary.sources,
      comparison: summary.comparison,
    }),
  );
}

const EXPECTED_PIPELINE_COUNTS = (() => {
  const s = summaryOf("twoNew");
  return pipelineHomeCounts(buildPipelineView(s.sources.pipeline, s.generatedAt));
})();
assert.deepEqual(
  EXPECTED_PIPELINE_COUNTS,
  { waiting: 2, anomalies: 3, failures: 1 },
  "fixture pipeline counts match the first three panels of lib/work-pipeline.ts",
);

// --- Beads fixtures across two projects ---
const T1 = "2026-11-18T10:00:00Z";
const T2 = "2026-11-19T08:00:00Z";
const ALPHA = { id: "alpha", name: "Alpha App", kind: "br" };
const BETA = { id: "beta", name: "Beta Tools", kind: "br" };

function mergedBead(project, localId, title, extra = {}) {
  return {
    id: `${project.id}:${localId}`,
    local_id: localId,
    project: { id: project.id, name: project.name },
    title,
    description: "",
    status: "open",
    priority: 2,
    issue_type: "task",
    assignee: "",
    labels: [],
    comments: [],
    dependencies: [],
    created_by: "reviewer",
    created_at: T1,
    updated_at: T1,
    ...extra,
  };
}

const FULL_BEADS = [
  mergedBead(ALPHA, "a-wip", "Alpha in progress task", { status: "in_progress", priority: 2, updated_at: T2 }),
  mergedBead(BETA, "b-hooked", "Beta hooked task", { status: "hooked", priority: 1, updated_at: T1 }),
  mergedBead(ALPHA, "a-epic-wip", "Epic in progress excluded", { status: "in_progress", priority: 0, issue_type: "epic" }),
  mergedBead(BETA, "b-arch-wip", "Archived in progress excluded", { status: "in_progress", priority: 0, labels: ["archived"] }),
  mergedBead(ALPHA, "a-epic-open", "Open epic excluded", { status: "open", priority: 0, issue_type: "epic" }),
  mergedBead(ALPHA, "a-arch-open", "Archived open excluded", { status: "open", priority: 0, labels: ["archived"] }),
  mergedBead(ALPHA, "a-deferred", "Deferred excluded", { status: "deferred", priority: 0 }),
  mergedBead(ALPHA, "a-blocked", "Blocked P0 excluded from next", {
    status: "open",
    priority: 0,
    dependencies: [{ issue_id: "alpha:a-blocked", depends_on_id: "alpha:a-wip", type: "blocks" }],
  }),
  mergedBead(BETA, "b-closed", "Closed blocker", { status: "closed", priority: 3 }),
  mergedBead(BETA, "b-ready-p1", "Beta next ready P1", {
    status: "open",
    priority: 1,
    dependencies: [{ issue_id: "beta:b-ready-p1", depends_on_id: "beta:b-closed", type: "blocks" }],
  }),
  mergedBead(ALPHA, "a-ready-p2", "Alpha ready P2", { status: "open", priority: 2 }),
];

const PROJECTS_META = [
  { id: ALPHA.id, name: ALPHA.name, kind: ALPHA.kind, count: FULL_BEADS.filter((b) => b.project.id === ALPHA.id).length },
  { id: BETA.id, name: BETA.name, kind: BETA.kind, count: FULL_BEADS.filter((b) => b.project.id === BETA.id).length },
];

const browser = await chromium.launch();
let context;
let page;
let step = "start";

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

async function openScenario({
  width = 1440,
  work = true,
  collect = false,
  snapshotPayload = null,
  beads = FULL_BEADS,
  projects = PROJECTS_META,
  failed = [],
  timeZone = "Asia/Tokyo",
} = {}) {
  if (context) {
    try {
      await context.close();
    } catch {}
  }
  context = await browser.newContext({
    viewport: { width, height: 1000 },
    timezoneId: timeZone,
  });
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  await page.clock.setFixedTime(new Date(MORNING));

  const state = {
    errors: [],
    snapshotGets: 0,
    snapshotResponse: snapshotPayload,
  };
  page.on("pageerror", (error) => state.errors.push(`${step}: ${error.message}`));

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const method = request.method();
    const pathname = new URL(request.url()).pathname;

    if (pathname === "/api/work/snapshot" && method === "GET") {
      state.snapshotGets += 1;
      const body = state.snapshotResponse ?? { available: false, pathId: null, reason: "unconfigured" };
      const headers = body.available ? { ETag: `"${body.revision}"` } : {};
      return route.fulfill({ headers, json: body });
    }
    if (pathname === "/api/work/collect/status" && method === "GET") {
      return route.fulfill({ json: { outcome: "unavailable", status: null } });
    }
    if (pathname === "/api/projects" && method === "GET") {
      return route.fulfill({
        json: {
          projects: projects.map((p) => ({ id: p.id, name: p.name, path: `/fixture/${p.id}`, hasBeads: true })),
        },
      });
    }
    if (pathname === "/api/all/beads/stream") return route.abort();
    if (pathname.endsWith("/beads/stream")) return route.abort();
    if (pathname.endsWith("/order")) return route.fulfill({ json: { orders: {} } });
    if (pathname.endsWith("/activity")) return route.fulfill({ json: { items: [] } });
    if (pathname.endsWith("/chain")) return route.fulfill({ json: { available: false } });
    if (
      await answerShared(route, {
        readOnly: false,
        capabilities: { work, collect, humanActor: "reviewer" },
        allBeads: { beads, projects, failed, readOnly: false },
      })
    ) {
      return;
    }
    return failUnknown(route);
  });

  await page.goto(`${base}/`);
  await page.locator('main[aria-label="Início"]').waitFor();
  return state;
}

const main = () => page.locator('main[aria-label="Início"]');
const overnightStrip = () => page.locator("[data-home-overnight]");
const overnightLoad = () => page.locator("[data-home-overnight-load]");
const overnightNew = () => page.locator("[data-home-overnight-new]");
const card = (id) => page.locator(`[data-home-card="${id}"]`);
const cardStatus = (id) => page.locator(`[data-home-card-status="${id}"]`);
const row = (id) => page.locator(`[data-home-row="${id}"]`);
const rowCount = (id) => page.locator(`[data-home-row-count="${id}"]`);
const rowBadge = (id) => page.locator(`[data-home-row-badge="${id}"]`);
const taskRows = () => page.locator("[data-home-task]");

try {
  // --- 1. Complete fixture (2 new incidents), tasks across projects, 1440px two-column layout ---
  step = "complete fixture with 2 new incidents and cross-project tasks";
  let state = await openScenario({ snapshotPayload: summaryOf("twoNew"), width: 1440 });
  assert.equal(await main().getAttribute("lang"), "pt-BR", "main carries lang=pt-BR");
  await page.getByRole("heading", { name: "Início", exact: true }).waitFor();
  assert.equal((await page.locator("[data-home-date]").innerText()).trim(), "Quinta-feira, 19 de novembro", "header date in São Paulo Portuguese");
  await page.locator("[data-work-updated]").waitFor();
  assert.match(await page.locator("[data-work-updated]").innerText(), /^Atualizado /, "header updated line shows");
  assert.equal(await page.locator("[data-work-refresh]").count(), 0, "no refresh button when collect is false");
  assert.equal(await page.locator("[data-work-footer]").count(), 1, "work footer shows when work is on");

  // Overnight strip
  await overnightStrip().waitFor();
  assert.equal(await overnightStrip().getAttribute("href"), "/overnight", "overnight strip targets /overnight");
  assert.equal((await overnightLoad().innerText()).trim(), "Carga ✓", "overnight strip shows ok load glyph");
  assert.equal(await overnightLoad().getAttribute("data-overnight-tone"), "text", "ok load uses text tone");
  assert.equal((await overnightNew().innerText()).trim(), "2 incidentes novos", "overnight strip shows 2 new incidents");

  // ServiceNow card (complete: no state label, 2 novos badge, confirmed zero on CHGs)
  assert.equal(await cardStatus("servicenow").count(), 0, "ServiceNow hides state when complete");
  assert.equal((await rowCount("incidents").innerText()).trim(), "2", "Incidentes count");
  assert.equal((await rowBadge("incidents").innerText()).trim(), "2 novos", "Incidentes new badge");
  assert.equal((await rowCount("approvals").innerText()).trim(), "1", "Aprovações count");
  assert.equal((await rowCount("changes").innerText()).trim(), "0", "CHGs confirmed zero");
  assert.equal(await row("incidents").getAttribute("href"), "/work/incidents", "Incidentes href");
  assert.equal(await row("approvals").getAttribute("href"), "/work/approvals", "Aprovações href");
  assert.equal(await row("changes").getAttribute("href"), "/work/changes", "CHGs href");

  // Esteira card (complete: no state label, matches pipelineHomeCounts)
  assert.equal(await cardStatus("pipeline").count(), 0, "Esteira hides state when complete");
  assert.equal((await rowCount("waiting").innerText()).trim(), String(EXPECTED_PIPELINE_COUNTS.waiting), "Runs em waiting count");
  assert.equal((await rowCount("anomalies").innerText()).trim(), String(EXPECTED_PIPELINE_COUNTS.anomalies), "PRs com anomalia count");
  assert.equal((await rowCount("failures").innerText()).trim(), String(EXPECTED_PIPELINE_COUNTS.failures), "Falhas recentes count");
  for (const id of ["waiting", "anomalies", "failures"]) {
    assert.equal(await row(id).getAttribute("href"), "/work/pipeline", `${id} href targets /work/pipeline`);
  }

  // Tarefas block: in_progress + hooked, excluding epic/archived/blocked/deferred, next drawn dashed
  await eventually(async () => (await taskRows().count()) === 3, "three task rows (2 in progress + 1 next)");
  const renderedTasks = await taskRows().evaluateAll((els) =>
    els.map((el) => ({
      id: el.getAttribute("data-home-task"),
      kind: el.getAttribute("data-home-task-kind"),
      href: el.getAttribute("href"),
      label: el.querySelector("[data-home-task-label]")?.textContent?.trim(),
      title: el.querySelector("[data-home-task-title]")?.textContent?.trim(),
      meta: el.querySelector("[data-home-task-meta]")?.textContent?.trim(),
      borderStyle: getComputedStyle(el).borderTopStyle,
    })),
  );
  assert.deepEqual(
    renderedTasks,
    [
      {
        id: "beta:b-hooked",
        kind: "in_progress",
        href: "/all?bead=beta%3Ab-hooked",
        label: "Em andamento",
        title: "Beta hooked task",
        meta: "b-hooked · P1",
        borderStyle: "solid",
      },
      {
        id: "alpha:a-wip",
        kind: "in_progress",
        href: "/all?bead=alpha%3Aa-wip",
        label: "Em andamento",
        title: "Alpha in progress task",
        meta: "a-wip · P2",
        borderStyle: "solid",
      },
      {
        id: "beta:b-ready-p1",
        kind: "next",
        href: "/all?bead=beta%3Ab-ready-p1",
        label: "Próxima",
        title: "Beta next ready P1",
        meta: "b-ready-p1 · P1",
        borderStyle: "dashed",
      },
    ],
    "Tarefas lists hooked + in_progress in priority order and the first Ready bead drawn dashed",
  );
  assert.equal(await page.locator("[data-home-tasks-incomplete]").count(), 0, "no incomplete notice when every project loaded");

  // Layout at 1440px (>= 1150px): cards are a 296px right column, zero doc overflow
  const layout1440 = await page.evaluate(() => {
    const tasks = document.querySelector('[data-home-section="tasks"]').getBoundingClientRect();
    const cards = document.querySelector("[data-home-cards]").getBoundingClientRect();
    return {
      tasksRight: tasks.right,
      cardsLeft: cards.left,
      cardsWidth: Math.round(cards.width),
      docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  assert.equal(layout1440.cardsWidth, 296, `cards column is 296px at 1440px, saw ${layout1440.cardsWidth}`);
  assert.ok(layout1440.cardsLeft >= layout1440.tasksRight - 1, "cards sit to the right of Tarefas at 1440px");
  assert.ok(layout1440.docOverflow <= 1, `no horizontal overflow at 1440px, saw ${layout1440.docOverflow}`);

  // Navigation targets: clicking a task row opens /all?bead=<id> with that bead's drawer open
  step = "clicking a task row opens /all?bead=<id> with the drawer open";
  await page.evaluate(() => { window.__navigationMarker = "same document"; });
  await page.locator('[data-home-task="beta:b-hooked"]').click();
  await page.waitForURL((url) => url.pathname === "/all" && url.searchParams.get("bead") === "beta:b-hooked");
  assert.equal(
    await page.evaluate(() => window.__navigationMarker),
    "same document",
    "task row navigates client-side (a Next.js Link keeps the document), not with a full page load",
  );
  const drawer = page.locator("[data-bead-drawer]");
  await drawer.waitFor();
  await drawer.getByRole("heading", { name: "Beta hooked task", exact: true }).waitFor();

  // The race the old seed lost, made certain: hold the browser's pushState back, so
  // window.location still shows "/" while the incoming route renders. A trail seeded
  // from window.location would start empty and never open the drawer.
  step = "a client navigation opens the drawer even before the address updates";
  await page.goto(`${base}/`);
  await page.evaluate(() => {
    const push = history.pushState.bind(history);
    history.pushState = (...args) => { setTimeout(() => push(...args), 400); };
  });
  await page.locator('[data-home-task="beta:b-hooked"]').click();
  await page.waitForURL((url) => url.pathname === "/all" && url.searchParams.get("bead") === "beta:b-hooked");
  await drawer.getByRole("heading", { name: "Beta hooked task", exact: true }).waitFor();

  // Clicking the next ready row opens its drawer too
  await page.goto(`${base}/`);
  await page.evaluate(() => { window.__navigationMarker = "same document"; });
  await page.locator('[data-home-task="beta:b-ready-p1"]').click();
  await page.waitForURL((url) => url.pathname === "/all" && url.searchParams.get("bead") === "beta:b-ready-p1");
  assert.equal(
    await page.evaluate(() => window.__navigationMarker),
    "same document",
    "next ready row navigates client-side too",
  );
  await drawer.getByRole("heading", { name: "Beta next ready P1", exact: true }).waitFor();

  // Clicking Ver todos, Overnight strip, ServiceNow rows, and Esteira rows reaches each screen
  step = "row navigation targets";
  for (const [label, selector, expectedPath] of [
    ["Ver todos", "[data-home-view-all]", "/all"],
    ["Madrugada strip", "[data-home-overnight]", "/overnight"],
    ["Incidentes", '[data-home-row="incidents"]', "/work/incidents"],
    ["Aprovações", '[data-home-row="approvals"]', "/work/approvals"],
    ["CHGs", '[data-home-row="changes"]', "/work/changes"],
    ["Runs em waiting", '[data-home-row="waiting"]', "/work/pipeline"],
    ["PRs com anomalia", '[data-home-row="anomalies"]', "/work/pipeline"],
    ["Falhas recentes", '[data-home-row="failures"]', "/work/pipeline"],
  ]) {
    step = `row navigation: ${label}`;
    await page.goto(`${base}/`);
    await page.locator(selector).waitFor();
    await page.locator(selector).click();
    await page.waitForURL((url) => url.pathname === expectedPath);
  }
  assert.deepEqual(state.errors, [], "no page errors in complete navigation flow");

  // --- 2. Singular new incident wording (1 incidente novo / 1 novo) ---
  step = "singular new incident wording";
  state = await openScenario({ snapshotPayload: summaryOf("oneNew") });
  await overnightNew().waitFor();
  assert.equal((await overnightNew().innerText()).trim(), "1 incidente novo", "singular strip wording");
  assert.equal((await rowBadge("incidents").innerText()).trim(), "1 novo", "singular card badge wording");
  assert.equal((await rowCount("changes").innerText()).trim(), "1", "non-zero CHGs count");
  assert.deepEqual(state.errors, [], "no page errors on singular day");

  // --- 3. Historical snapshot: banner, Carga ⊘, new-incident count hidden, held counts kept ---
  step = "historical snapshot hides new count and marks cards Histórico";
  state = await openScenario({ snapshotPayload: summaryOf("twoNew") });
  await overnightNew().waitFor();
  assert.equal((await rowBadge("incidents").innerText()).trim(), "2 novos", "new badge present before failure");
  state.snapshotResponse = { available: false, pathId: "path-home", reason: "unreadable" };
  const beforeGets = state.snapshotGets;
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await eventually(async () => state.snapshotGets > beforeGets, "snapshot refetched on focus");
  await page.locator('[data-work-notice="historical"]').waitFor();
  assert.equal((await overnightLoad().innerText()).trim(), "Carga ⊘", "historical strip shows Carga ⊘");
  assert.equal(await overnightLoad().getAttribute("data-overnight-tone"), "alert", "historical load tone is alert");
  assert.equal(await overnightNew().count(), 0, "overnight strip hides new incidents while historical");
  assert.equal(await rowBadge("incidents").count(), 0, "ServiceNow card hides new-incident count while historical");
  assert.equal((await cardStatus("servicenow").innerText()).trim(), "◌ Histórico", "ServiceNow card shows Histórico");
  assert.equal((await cardStatus("pipeline").innerText()).trim(), "◌ Histórico", "Esteira card shows Histórico");
  assert.equal((await rowCount("incidents").innerText()).trim(), "2", "held Incidentes count kept");
  assert.equal((await rowCount("approvals").innerText()).trim(), "1", "held Aprovações count kept");
  assert.equal((await rowCount("waiting").innerText()).trim(), "2", "held Esteira count kept");
  assert.deepEqual(state.errors, [], "no page errors in historical state");

  // --- 4. Auth expired: ServiceNow shows Sessão expirada + dashes, Esteira stays complete ---
  step = "auth_expired fixture";
  state = await openScenario({ snapshotPayload: summaryOf("expired") });
  await cardStatus("servicenow").waitFor();
  assert.equal((await overnightLoad().innerText()).trim(), "Carga ⊘", "expired load shows Carga ⊘");
  assert.equal(await overnightNew().count(), 0, "no new-incident count when expired");
  assert.equal((await cardStatus("servicenow").innerText()).trim(), "⊘ Sessão expirada", "ServiceNow shows Sessão expirada");
  assert.equal(await rowBadge("incidents").count(), 0, "no new badge when expired");
  for (const id of ["incidents", "approvals", "changes"]) {
    assert.equal((await rowCount(id).innerText()).trim(), DASH, `${id} shows dash when auth_expired`);
  }
  assert.equal(await cardStatus("pipeline").count(), 0, "Esteira stays complete when only ServiceNow expired");
  assert.equal((await rowCount("waiting").innerText()).trim(), "2", "Esteira waiting count intact");
  assert.deepEqual(state.errors, [], "no page errors on expired fixture");

  // --- 5. Not collected: Nenhuma coleta concluída, Carga —, Não coletado + dashes ---
  step = "not_collected fixture";
  state = await openScenario({ snapshotPayload: summaryOf("notCollected") });
  await cardStatus("servicenow").waitFor();
  assert.equal((await page.locator("[data-work-updated]").innerText()).trim(), "Nenhuma coleta concluída");
  assert.equal((await overnightLoad().innerText()).trim(), `Carga ${DASH}`, "not collected load shows dash");
  assert.equal(await overnightNew().count(), 0, "no new-incident count when not collected");
  assert.equal((await cardStatus("servicenow").innerText()).trim(), "○ Não coletado");
  assert.equal((await cardStatus("pipeline").innerText()).trim(), "○ Não coletado");
  for (const id of ["incidents", "approvals", "changes", "waiting", "anomalies", "failures"]) {
    assert.equal((await rowCount(id).innerText()).trim(), DASH, `${id} shows dash when not_collected`);
  }
  assert.deepEqual(state.errors, [], "no page errors on not_collected fixture");

  // --- 6. Partial first attempt (N+) vs partial historical (—) vs error (—) ---
  step = "partial_first shows minimum counts N+";
  state = await openScenario({ snapshotPayload: summaryOf("partialFirst") });
  await cardStatus("servicenow").waitFor();
  assert.equal((await cardStatus("servicenow").innerText()).trim(), "◐ Coleta parcial");
  assert.equal((await cardStatus("pipeline").innerText()).trim(), "◐ Coleta parcial");
  assert.equal(await rowBadge("incidents").count(), 0, "no new badge on partial source");
  assert.equal((await rowCount("incidents").innerText()).trim(), "2+", "incidents N+ on partial_first");
  assert.equal((await rowCount("approvals").innerText()).trim(), "1+", "approvals N+ on partial_first");
  assert.equal((await rowCount("changes").innerText()).trim(), "1+", "changes N+ on partial_first");
  assert.equal((await rowCount("waiting").innerText()).trim(), "2+", "waiting N+ on partial_first");
  assert.equal((await rowCount("anomalies").innerText()).trim(), "3+", "anomalies N+ on partial_first");
  assert.equal((await rowCount("failures").innerText()).trim(), "1+", "failures N+ on partial_first");

  step = "partial_historical shows dashes";
  state = await openScenario({ snapshotPayload: summaryOf("partialHistorical") });
  await cardStatus("servicenow").waitFor();
  assert.equal((await cardStatus("servicenow").innerText()).trim(), "◐ Coleta parcial");
  for (const id of ["incidents", "approvals", "changes", "waiting", "anomalies", "failures"]) {
    assert.equal((await rowCount(id).innerText()).trim(), DASH, `${id} shows dash on partial_historical`);
  }

  step = "error shows Erro na coleta and dashes";
  state = await openScenario({ snapshotPayload: summaryOf("errored") });
  await cardStatus("servicenow").waitFor();
  assert.equal((await cardStatus("servicenow").innerText()).trim(), "✕ Erro na coleta");
  assert.equal((await cardStatus("pipeline").innerText()).trim(), "✕ Erro na coleta");
  assert.equal((await rowCount("incidents").innerText()).trim(), DASH, "incidents dash on error");
  assert.equal((await rowCount("waiting").innerText()).trim(), DASH, "waiting dash on error");

  // --- 7. No comparison reference, late load, stale load ---
  step = "no comparison reference hides new count";
  state = await openScenario({ snapshotPayload: summaryOf("noReference") });
  await overnightStrip().waitFor();
  assert.equal(await overnightNew().count(), 0, "strip hides new incidents without reference");
  assert.equal(await rowBadge("incidents").count(), 0, "card hides new badge without reference");

  step = "late load shows ! and stale load shows ⊘";
  state = await openScenario({ snapshotPayload: summaryOf("lateLoad") });
  await overnightLoad().waitFor();
  assert.equal((await overnightLoad().innerText()).trim(), "Carga !", "late load shows !");

  state = await openScenario({ snapshotPayload: summaryOf("staleLoad") });
  await overnightLoad().waitFor();
  assert.equal((await overnightLoad().innerText()).trim(), "Carga ⊘", "yesterday's load shows ⊘");

  // --- 8. Incomplete projects line while still naming next ready bead ---
  step = "one project failing to load shows incomplete line and still names next bead";
  state = await openScenario({
    snapshotPayload: summaryOf("oneNew"),
    failed: [{ id: "gamma", name: "Gamma", error: "unreadable" }],
  });
  const incomplete = page.locator("[data-home-tasks-incomplete]");
  await incomplete.waitFor();
  assert.equal(
    (await incomplete.innerText()).trim(),
    "1 projeto(s) não lido(s): a lista pode estar incompleta",
    "exact incomplete projects wording",
  );
  const nextRow = page.locator('[data-home-task-kind="next"]');
  await nextRow.waitFor();
  assert.equal(await nextRow.getAttribute("data-home-task"), "beta:b-ready-p1", "next bead still named among read projects");
  assert.deepEqual(state.errors, [], "no page errors with failed project");

  // --- 9. Without snapshotPath (work=false): only Tarefas renders, zero snapshot requests ---
  step = "without snapshotPath only Tarefas renders";
  state = await openScenario({ work: false });
  await eventually(async () => (await taskRows().count()) === 3, "Tarefas still renders without work");
  assert.equal(state.snapshotGets, 0, "zero snapshot requests without snapshotPath");
  assert.equal(await overnightStrip().count(), 0, "no overnight strip without snapshotPath");
  assert.equal(await card("servicenow").count(), 0, "no ServiceNow card without snapshotPath");
  assert.equal(await card("pipeline").count(), 0, "no Esteira card without snapshotPath");
  assert.equal(await page.locator("[data-work-footer]").count(), 0, "no work footer without snapshotPath");
  assert.equal(await page.locator("[data-work-updated]").count(), 0, "no updated line without snapshotPath");
  assert.deepEqual(state.errors, [], "no page errors without snapshotPath");

  // --- 10. No project registered: says so and links to Ajustes ---
  step = "no project registered says so and links to Ajustes";
  state = await openScenario({ work: false, beads: [], projects: [], failed: [] });
  const noProjects = page.locator('[data-home-tasks-state="no-projects"]');
  await noProjects.waitFor();
  assert.match(await noProjects.innerText(), /Nenhum projeto cadastrado/, "says no project is registered");
  const ajustesLink = noProjects.getByRole("link", { name: "Ajustes", exact: true });
  assert.equal(await ajustesLink.count(), 1, "links to Ajustes");
  assert.equal(await ajustesLink.getAttribute("href"), "/settings", "Ajustes link targets /settings");
  await ajustesLink.click();
  await page.waitForURL((url) => url.pathname === "/settings");
  assert.deepEqual(state.errors, [], "no page errors with empty registry");

  // --- 11. Responsive breakpoint (< 1150px stacks into one column) & hostile text safety ---
  step = "below 1150px stacks into one column and renders hostile text safely";
  const hostileBeads = [
    mergedBead(ALPHA, "a-xss", HOSTILE, { status: "in_progress", priority: 1 }),
  ];
  for (const width of [1149, 390]) {
    state = await openScenario({
      width,
      snapshotPayload: summaryOf("oneNew"),
      beads: hostileBeads,
      projects: [{ id: ALPHA.id, name: ALPHA.name, kind: ALPHA.kind, count: 1 }],
    });
    await page.locator('[data-home-task="alpha:a-xss"]').waitFor();
    const stacked = await page.evaluate(() => {
      const tasks = document.querySelector('[data-home-section="tasks"]').getBoundingClientRect();
      const cards = document.querySelector("[data-home-cards]").getBoundingClientRect();
      return {
        cardsTop: cards.top,
        tasksBottom: tasks.bottom,
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        hostileRan: Boolean(window.__homeHostile),
      };
    });
    assert.ok(stacked.cardsTop >= stacked.tasksBottom - 1, `cards stack below Tarefas at ${width}px`);
    assert.ok(stacked.docOverflow <= 1, `no horizontal overflow at ${width}px, saw ${stacked.docOverflow}`);
    assert.equal(stacked.hostileRan, false, `hostile title never executes at ${width}px`);
    assert.equal(
      (await page.locator('[data-home-task="alpha:a-xss"] [data-home-task-title]').innerText()).trim(),
      HOSTILE,
      "hostile title renders as literal text",
    );
    assert.deepEqual(state.errors, [], `no page errors at ${width}px`);
  }

  console.log(
    "PASS home: Início header, overnight strip, Tarefas (in_progress/hooked + dashed next + /all?bead drawer + incomplete line + empty registry -> Ajustes), ServiceNow and Esteira cards over all Table A states and historical snapshot, work=false, responsive 1150px layout, launcher deleted",
  );
} catch (error) {
  const body = page ? await page.locator("body").innerText().catch(() => "") : "";
  console.error(`FAIL at step "${step}": ${error.stack ?? error}\nURL: ${page?.url()}\nBODY:\n${body.slice(0, 3000)}`);
  process.exitCode = 1;
} finally {
  try {
    await context?.close();
  } catch {}
  await browser.close();
}
