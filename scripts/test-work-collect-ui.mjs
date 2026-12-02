// Browser test for the "Atualizar dados" control in the header of the work
// screens, in real Chromium, against a stub collector.
//
// The stub is a local HTTP server on a free loopback port of this script's
// own, stopped in `finally`. The page's two collection calls are intercepted
// and answered by the hub's own proxy logic (lib/work-collect.ts, loaded
// without a build) pointed at the stub with a synthetic token, so the page
// reads exactly the answers the routes give; the routes themselves and the
// seeded token are covered by scripts/test-work-collect.mjs. The snapshot
// summary is built by the app's own reader and summary from days derived from
// scripts/fixtures/snapshot-full.json. The rest of the API is answered by
// scripts/lib/api-responders.mjs and an unplanned request fails by name.
//
// Covers: "Atualizar dados" at rest and "Atualizando..." with a spinner while a
// run is in progress; a status read on mount and on focus, every 2 seconds
// while running and none once the run is over; the first read after mount
// refetching nothing and a later finishedAt refetching the snapshot once; a
// double click and a click while a request is in flight sending one request;
// already_running joining the run; the sentence of a non-zero exit, of
// unauthorized, and of unavailable and not_started (a 404 included); a failed
// status read showing no sentence; two tabs, where a run started in one shows
// as running in the other; the line with the newest success across every
// source, and "Nenhuma coleta concluída"; no button without collect, with the
// line kept; no control on the draft screen.
//
// SCOTTY_TEST_TMP=/tmp/sct-l scripts/with-server.sh 3243 node scripts/test-work-collect-ui.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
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
const { answerCollectCall } = load("work-collect");

const TOKEN = "synthetic-collect-ui-token-0123456789";
const POLL_MS = 2000;
const RUNNING_LINE = "Coleta local em andamento...";
const FAILED_RUN = "A coleta não terminou com sucesso. Confira a situação das fontes.";
const UNAUTHORIZED = "Coleta não autorizada: confira o token.";
const NOT_REQUESTED = "Não foi possível solicitar a coleta local.";

// --- The days, all derived from the sample day ---
const SAMPLE = JSON.parse(fs.readFileSync(new URL("./fixtures/snapshot-full.json", import.meta.url), "utf8"));
const SETTINGS = { serviceNowHost: "example.com", githubOrgs: ["org"] };

function day(mutate) {
  const doc = structuredClone(SAMPLE);
  mutate(doc.sources);
  return doc;
}

const DAYS = {
  // The incident list's own source is the oldest; the newest success is the pipeline's, a
  // source the incident list does not show.
  spread: day((sources) => {
    sources.incidents.last_success_at = "2026-11-18T09:10:30-03:00";
    sources.changes.last_success_at = null;
    sources.changes.status = "partial";
    sources.changes.complete = false;
    sources.pipeline.last_success_at = "2026-11-19T09:12:40-03:00";
  }),
  // What the snapshot holds once the requested run has written a new file.
  afterRun: day((sources) => {
    for (const source of Object.values(sources)) {
      if ("last_success_at" in source) source.last_success_at = "2026-12-01T10:05:30-03:00";
    }
  }),
  never: day((sources) => {
    for (const source of Object.values(sources)) {
      if (!("last_success_at" in source)) continue;
      source.last_success_at = null;
      source.status = "partial";
      source.complete = false;
    }
  }),
};

function summaryOf(name) {
  const parsed = readSnapshotDocument(DAYS[name]);
  assert.ok(parsed.ok, `day ${name} parses: ${parsed.reason}`);
  const summary = summarizeSnapshot(parsed.snapshot, SETTINGS);
  return JSON.parse(JSON.stringify({
    available: true,
    pathId: "path-collect",
    revision: `rev-${name}`,
    generatedAt: summary.generatedAt,
    sources: summary.sources,
    comparison: summary.comparison,
  }));
}

// --- The stub collector ---
const iso = (minute) => `2026-12-01T13:${String(minute).padStart(2, "0")}:00Z`;
let minute = 0;
const nextInstant = () => iso(++minute);

const stub = {
  status: { running: false, run_id: 7, started_at: iso(0), finished_at: iso(0), exit_code: 0, next_run_at: null },
  startMode: "start",
  statusMode: "ok",
  hold: null,
  posts: 0,
  calls: [],
};

function startRun() {
  stub.status = { ...stub.status, running: true, run_id: stub.status.run_id + 1, started_at: nextInstant(), finished_at: null, exit_code: null };
}

function finishRun(exitCode) {
  stub.status = { ...stub.status, running: false, finished_at: nextInstant(), exit_code: exitCode };
}

function sendJson(res, code, value) {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(value));
}

async function answerStart(res) {
  stub.posts += 1;
  if (stub.hold) await stub.hold.promise;
  if (stub.startMode === "forbid") return sendJson(res, 403, {});
  if (stub.startMode === "fail") return sendJson(res, 500, {});
  if (stub.startMode === "refuse" || stub.status.running) return sendJson(res, 200, stub.status);
  startRun();
  return sendJson(res, 202, stub.status);
}

const collector = http.createServer((req, res) => {
  req.resume();
  req.on("end", () => {
    stub.calls.push({ method: req.method, url: req.url, token: req.headers["x-houston-token"] });
    if (req.method === "POST" && req.url === "/api/collect") return void answerStart(res);
    if (req.method === "GET" && req.url === "/api/collect/status") {
      return stub.statusMode === "forbid" ? sendJson(res, 403, {}) : sendJson(res, 200, stub.status);
    }
    return sendJson(res, 404, {});
  });
});
await new Promise((resolve) => collector.listen(0, "127.0.0.1", resolve));
const collectorOrigin = `http://127.0.0.1:${collector.address().port}`;

function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

// --- The hub as the page sees it ---
const hub = {
  collect: true,
  // Without the token the proxy answers 404, as it does while `collect` is off on the server.
  settings: { workDashboardUrl: `${collectorOrigin}/`, workDashboardToken: TOKEN },
  day: "spread",
};

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: "America/Sao_Paulo", locale: "pt-BR" });
let step = "start";
const pageErrors = [];
const open = [];

// `holdReads`, while set, keeps every status read of the tab unanswered until it is resolved.
async function openTab(path, { holdReads = false } = {}) {
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const tab = { page, snapshotGets: 0, reads: [], starts: [], holdReads: holdReads ? deferred() : null };
  page.on("pageerror", (error) => pageErrors.push(`${step}: ${error.message}`));
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const method = request.method();
    const pathname = new URL(request.url()).pathname;
    if (method === "GET" && pathname === "/api/work/snapshot") {
      tab.snapshotGets += 1;
      return route.fulfill({ json: summaryOf(hub.day) });
    }
    const call = method === "POST" && pathname === "/api/work/collect" ? "start"
      : method === "GET" && pathname === "/api/work/collect/status" ? "status" : null;
    if (call !== null) {
      const entry = { at: Date.now(), answer: null };
      (call === "start" ? tab.starts : tab.reads).push(entry);
      if (!hub.collect) return failUnknown(route);
      if (call === "status" && tab.holdReads) await tab.holdReads.promise;
      const answer = await answerCollectCall(call, hub.settings, new Request(request.url(), { method }));
      entry.answer = answer.body;
      return route.fulfill({ status: answer.httpStatus, json: answer.body }).catch(() => {});
    }
    if (await answerShared(route, { capabilities: { work: true, collect: hub.collect }, readOnly: false })) return;
    return failUnknown(route);
  });
  open.push(page);
  await page.goto(`${base}${path}`);
  return tab;
}

async function eventually(check, label, timeout = 10_000) {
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

// An absence has no state to wait for: watch a count for one poll period and a margin, and
// fail the moment it moves.
async function quietFor(ms, read, label) {
  const before = read();
  const until = Date.now() + ms;
  while (Date.now() < until) {
    assert.equal(read(), before, `${step}: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

const control = (tab) => tab.page.locator("[data-work-refresh]");
const line = (tab) => tab.page.locator("[data-work-updated]");
const focus = (tab) => tab.page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));

// Read in one evaluation, so the button and the line always come from the same render.
async function controlState(tab) {
  return tab.page.evaluate(() => {
    const buttons = document.querySelectorAll("[data-work-refresh]");
    const lines = document.querySelectorAll("[data-work-updated]");
    const button = buttons.length === 1 ? buttons[0] : null;
    const line = lines.length === 1 ? lines[0] : null;
    return {
      count: buttons.length,
      name: button ? button.textContent : null,
      state: button ? button.getAttribute("data-work-refresh") : null,
      spinners: document.querySelectorAll("[data-work-refresh-spinner]").length,
      line: line ? line.textContent : null,
      tone: line ? line.getAttribute("data-tone") : null,
    };
  });
}

async function expectControl(tab, expected, label) {
  const deadline = Date.now() + 10_000;
  let seen;
  while (Date.now() < deadline) {
    seen = await controlState(tab).catch(() => seen);
    if (seen && Object.entries(expected).every(([key, value]) => seen[key] === value)) return;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  assert.fail(`${step}: ${label}: expected ${JSON.stringify(expected)}, saw ${JSON.stringify(seen)}`);
}

// A start request in flight shows the same state as a run, so a state that has to come from the
// request's answer is held for a while after that answer.
async function keepsControl(tab, expected, ms, label) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const seen = await controlState(tab);
    const same = Object.entries(expected).every(([key, value]) => seen[key] === value);
    assert.ok(same, `${step}: ${label}: expected ${JSON.stringify(expected)}, saw ${JSON.stringify(seen)}`);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

const atRest = (lineText) => ({ count: 1, name: "Atualizar dados", state: "idle", spinners: 0, line: lineText, tone: "rest" });
const running = { count: 1, name: "Atualizando...", state: "busy", spinners: 1, line: RUNNING_LINE, tone: "busy" };
const sentence = (text) => ({ count: 1, name: "Atualizar dados", state: "idle", spinners: 0, line: text, tone: "alert" });
const SPREAD_LINE = "Atualizado 19/11/2026, 09:12";
const AFTER_RUN_LINE = "Atualizado 01/12/2026, 10:05";

async function closeTabs() {
  for (const page of open.splice(0)) await page.close().catch(() => {});
}

// Click and wait for the hub to have answered that start request.
async function clickAndAnswer(tab) {
  const before = tab.starts.length;
  await control(tab).click();
  await eventually(() => tab.starts.length === before + 1 && tab.starts[before].answer !== null, "the hub answered the start request");
  return tab.starts[before].answer;
}

// Snapshot reads are counted exactly. Each count spans a few seconds that start at a
// snapshot read, which restarts the snapshot's own 30-second poll, so that poll never lands in one.
try {
  // --- Without collect: no button, the line stays ---
  step = "collect off";
  hub.collect = false;
  hub.day = "spread";
  let tab = await openTab("/work/incidents");
  await expectControl(tab, { count: 0, line: SPREAD_LINE, tone: "rest" }, "no button, the newest success across every source");
  assert.equal(await tab.page.getByRole("button", { name: "Atualizar dados" }).count(), 0, "no Atualizar dados button without collect");
  assert.equal(tab.reads.length + tab.starts.length, 0, "no collection request without collect");
  await closeTabs();
  hub.collect = true;

  // --- No source has ever succeeded ---
  step = "never collected";
  hub.day = "never";
  tab = await openTab("/work/incidents");
  await expectControl(tab, atRest("Nenhuma coleta concluída"), "no completed collection");
  await closeTabs();

  // --- Rest, the first read, a run and its end ---
  step = "first read records";
  hub.day = "spread";
  const a = await openTab("/work/incidents", { holdReads: true });
  await expectControl(a, atRest(SPREAD_LINE), "at rest");
  await eventually(() => a.reads.length === 1, "a status read on mount");
  const loadGets = a.snapshotGets;
  a.holdReads.resolve();
  a.holdReads = null;
  await eventually(() => a.reads[0].answer !== null, "the mount read answered");
  assert.equal(a.reads[0].answer.outcome, "not_started", "no run in progress at mount");

  step = "a run";
  assert.equal((await clickAndAnswer(a)).outcome, "started", "the click starts a run");
  await expectControl(a, running, "running");
  const startedAt = a.starts[0].at;
  await eventually(() => a.reads.filter((r) => r.at > startedAt).length >= 3, "three polls while running", 15_000);
  const polls = a.reads.filter((r) => r.at > startedAt).map((r) => r.at);
  const gaps = [polls[0] - startedAt, ...polls.slice(1).map((at, i) => at - polls[i])];
  assert.ok(gaps.every((gap) => gap >= 1700), `polls no faster than every 2 seconds, gaps ${gaps.join(", ")} ms`);
  assert.ok(Math.min(...gaps) <= POLL_MS + 1200, `polls every 2 seconds, gaps ${gaps.join(", ")} ms`);
  assert.equal(a.snapshotGets, loadGets, "the first status read after mount refetched nothing, and neither did the polls");
  await a.page.getByRole("button", { name: "Atualizando...", exact: true }).click();

  step = "the run ends";
  hub.day = "afterRun";
  finishRun(0);
  await expectControl(a, atRest(AFTER_RUN_LINE), "back at rest with the new snapshot");
  assert.equal(a.snapshotGets, loadGets + 1, "a different finishedAt refetches the snapshot once");
  assert.equal(a.starts.length, 1, "a click while the run is in progress sent nothing");
  const readsAfterRun = a.reads.length;
  await quietFor(POLL_MS + 600, () => `${a.reads.length} reads, ${a.snapshotGets} snapshot reads`, "no poll and no second refetch once the run is over");

  step = "focus";
  await focus(a);
  await eventually(() => a.reads.length === readsAfterRun + 1 && a.reads.at(-1).answer !== null, "a status read on focus");
  await eventually(() => a.snapshotGets === loadGets + 2, "the snapshot's own read on focus");
  await quietFor(POLL_MS + 600, () => a.snapshotGets, "the same finishedAt refetches nothing");
  await expectControl(a, atRest(AFTER_RUN_LINE), "still at rest");

  // --- A double click, and a click while the request is in flight ---
  step = "double click";
  stub.hold = deferred();
  const postsBefore = stub.posts;
  await control(a).dblclick();
  await eventually(() => stub.posts === postsBefore + 1, "the collector received exactly one start");
  await expectControl(a, running, "busy while the request is in flight");
  await a.page.getByRole("button", { name: "Atualizando...", exact: true }).click();
  stub.hold.resolve();
  stub.hold = null;
  await eventually(() => a.starts.length === 2 && a.starts[1].answer !== null, "the held start answered");
  assert.equal(a.starts[1].answer.outcome, "started", "the held start started a run");
  await eventually(() => a.reads.at(-1).at > a.starts[1].at && a.reads.at(-1).answer?.outcome === "already_running", "a poll after the start");

  step = "a non-zero exit";
  const getsBeforeFailure = a.snapshotGets;
  finishRun(1);
  await expectControl(a, sentence(FAILED_RUN), "the sentence of a non-zero exit");
  assert.equal(a.snapshotGets, getsBeforeFailure + 1, "a failed run's end refetches the snapshot once too");
  assert.equal(a.starts.length, 2, "the double click and the click in flight sent one request");
  assert.equal(stub.posts, postsBefore + 1, "the collector received one start");
  const alert = await line(a).evaluate((el) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--alert)";
    el.parentElement.appendChild(probe);
    const want = getComputedStyle(probe).color;
    probe.remove();
    return { got: getComputedStyle(el).color, want };
  });
  assert.equal(alert.got, alert.want, "the sentence is drawn in the alert colour");

  // --- Two tabs: a run started in one shows as running in the other ---
  step = "two tabs";
  const b = await openTab("/work/incidents");
  await expectControl(b, atRest(AFTER_RUN_LINE), "the second tab at rest");
  await eventually(() => b.reads.length === 1 && b.reads[0].answer !== null, "the second tab's mount read");
  assert.equal((await clickAndAnswer(a)).outcome, "started", "the first tab starts a run");
  await expectControl(a, running, "running in the first tab");
  const bGetsBefore = b.snapshotGets;
  await focus(b);
  await expectControl(b, running, "running in the second tab");
  assert.equal(b.starts.length, 0, "the second tab sent no start");
  await eventually(() => b.snapshotGets === bGetsBefore + 1, "the second tab's snapshot read on focus");
  const aGets = a.snapshotGets;
  const bGets = b.snapshotGets;
  finishRun(0);
  await expectControl(a, atRest(AFTER_RUN_LINE), "the first tab back at rest");
  await expectControl(b, atRest(AFTER_RUN_LINE), "the second tab back at rest");
  assert.equal(a.snapshotGets, aGets + 1, "the first tab refetched once");
  assert.equal(b.snapshotGets, bGets + 1, "the second tab refetched once");
  await b.page.close();

  // --- already_running joins the run in progress ---
  step = "already running";
  // With the status reads held, only the start request's answer can show the run.
  await eventually(() => a.reads.every((read) => read.answer !== null), "no status read in flight");
  a.holdReads = deferred();
  startRun();
  const runId = stub.status.run_id;
  assert.equal((await clickAndAnswer(a)).outcome, "already_running", "the collector was already running");
  await expectControl(a, running, "the tab joins the run in progress");
  await keepsControl(a, running, 1000, "the tab stays in the run once the answer is in");
  a.holdReads.resolve();
  a.holdReads = null;
  assert.equal(stub.status.run_id, runId, "no second run was started");
  finishRun(0);
  await expectControl(a, atRest(AFTER_RUN_LINE), "back at rest after the joined run");

  // --- Each failure sentence of a start request ---
  for (const [mode, outcome, text] of [
    ["forbid", "unauthorized", UNAUTHORIZED],
    ["refuse", "not_started", NOT_REQUESTED],
    ["fail", "unavailable", NOT_REQUESTED],
  ]) {
    step = `start answered ${outcome}`;
    stub.startMode = mode;
    assert.equal((await clickAndAnswer(a)).outcome, outcome, `the hub answered ${outcome}`);
    await expectControl(a, sentence(text), outcome);
  }
  stub.startMode = "start";

  step = "start answered 404";
  hub.settings = { workDashboardUrl: `${collectorOrigin}/` };
  await control(a).click();
  await eventually(() => a.starts.at(-1).answer?.code === "collect_unconfigured", "the hub answered 404");
  await expectControl(a, sentence(NOT_REQUESTED), "a 404 reads as unavailable");
  hub.settings = { workDashboardUrl: `${collectorOrigin}/`, workDashboardToken: TOKEN };
  await closeTabs();

  // --- A status read that fails shows no sentence ---
  step = "status read unauthorized";
  stub.statusMode = "forbid";
  tab = await openTab("/work/incidents");
  await eventually(() => tab.reads.length === 1 && tab.reads[0].answer !== null, "the mount read");
  assert.equal(tab.reads[0].answer.outcome, "unauthorized", "the status read was refused");
  await expectControl(tab, atRest(AFTER_RUN_LINE), "no sentence for a status read");
  await quietFor(POLL_MS + 600, () => tab.reads.length, "no poll after a refused status read");
  await expectControl(tab, atRest(AFTER_RUN_LINE), "still no sentence");
  stub.statusMode = "ok";
  await closeTabs();

  // --- The draft screen has no control ---
  step = "draft screen";
  tab = await openTab("/work/draft");
  await tab.page.locator('main[lang="pt-BR"][aria-label="Preparar item"]').waitFor();
  await tab.page.locator('[data-screen-label="Preparar item"]').waitFor();
  assert.equal(await control(tab).count(), 0, "no refresh control on the draft screen");
  assert.equal(await tab.page.getByRole("button", { name: "Atualizar dados" }).count(), 0, "no Atualizar dados button on the draft screen");
  assert.equal(tab.reads.length + tab.starts.length, 0, "the draft screen asks nothing of the collector");
  await closeTabs();

  assert.ok(stub.calls.length > 0, "the collector was called");
  assert.ok(stub.calls.every((call) => call.token === TOKEN), "every call carried the token");
  assert.deepEqual(pageErrors, [], "no uncaught page errors");
  console.log(`PASS work-collect-ui: ${stub.calls.length} collector calls; rest, running with a spinner, polls every 2 s, the first read refetching nothing and a finish refetching once, a double click and a click in flight, two tabs, already_running, every sentence, no button without collect, none on the draft screen`);
} catch (error) {
  console.error(`FAIL at step "${step}"`);
  throw error;
} finally {
  await browser.close();
  collector.closeAllConnections();
  await new Promise((resolve) => collector.close(resolve));
}
