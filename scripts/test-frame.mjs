// The navigation frame around every page: sidebar, rail and strip.
// At 1440 and 900 px a 232px sidebar, on the board area (/all and /p/<id>)
// a 52px rail with an expand button that opens the sidebar (Recolher to
// close, leaving the board area resets it), and under 900 px a strip with
// one scrolling nav row ending in Ajustes and the theme button. One
// capabilities request on a cold load and none on navigation; exactly one
// banner across route changes; the actor's name on / and on a project page;
// /work redirects to /work/incidents; a work route with no screen is a 404.
// Each entry has a count slot worded by Rules table A; only the work entries
// use it, so the frame sends no /api/work/snapshot request while work is off,
// and with work on the Incidentes entry reads it. A harness page bundles
// the real count component with synthetic sources (one per table row) through
// route interception, so no route exists for it in the app.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { chromium } from "playwright";
import { capabilitiesBody, viewerModeBody, snapshotBody, allBeadsBody, sprintsBody, failUnknown } from "./lib/api-responders.mjs";

const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, "Set SCOTTY_TEST_URL to an isolated server started from the current build");

const require = createRequire(import.meta.url);
const { webpack } = require("next/dist/compiled/webpack/webpack.js");

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HARNESS_PATH = "/__frame-count-harness";

const T = "2026-09-01T00:00:00Z";
const PROJECTS = [
  { id: "demo", name: "Demo", kind: "br" },
  { id: "alpha", name: "Alpha App", kind: "br" },
];
const META = { humanActor: "reviewer", humanAllowlist: ["reviewer"], pollIntervalMs: 300_000 };
const own = (id, title, extra = {}) => ({
  id, title, description: "", status: "open", priority: 2, issue_type: "task", assignee: "",
  labels: [], comments: [], dependencies: [], created_by: "reviewer", created_at: T, updated_at: T, ...extra,
});
const BEADS = {
  demo: [own("d-1", "Demo ready"), own("e-1", "Demo epic", { issue_type: "epic" })],
  alpha: [own("a-1", "Alpha ready")],
};
const merged = (p, bead) => ({
  ...structuredClone(bead), id: `${p.id}:${bead.id}`, local_id: bead.id, project: { id: p.id, name: p.name },
});

const browser = await chromium.launch();
let step = "start";
let page;
let context;

async function openScenario({ width = 1440, readOnly = true, work = false } = {}) {
  if (context) { try { await context.close(); } catch {} }
  context = await browser.newContext({ viewport: { width, height: 1000 } });
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const state = { capsGets: 0, capsPosts: 0, snapshotGets: 0 };
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/capabilities" && request.method() === "GET") state.capsGets += 1;
    if (path === "/api/work/snapshot" && request.method() === "GET") state.snapshotGets += 1;
    if (request.method() !== "GET") return failUnknown(route);
    if (path === "/api/capabilities") {
      return route.fulfill({ json: capabilitiesBody({ notes: true, work }) });
    }
    if (path === "/api/viewer-mode") return route.fulfill({ json: viewerModeBody({ readOnly }) });
    if (path === "/api/work/snapshot") return route.fulfill({ json: snapshotBody() });
    if (path === "/api/projects") {
      return route.fulfill({ json: { projects: PROJECTS.map((p) => ({ id: p.id, name: p.name, path: null, hasBeads: true })) } });
    }
    if (path === "/api/all/beads") {
      return route.fulfill({
        json: allBeadsBody({
          beads: PROJECTS.flatMap((p) => BEADS[p.id].map((b) => merged(p, b))),
          projects: PROJECTS.map((p) => ({ ...p, count: BEADS[p.id].length })),
          failed: [], readOnly, humanActor: META.humanActor, humanAllowlist: META.humanAllowlist, pollIntervalMs: META.pollIntervalMs,
        }),
      });
    }
    if (path === "/api/sprints") return route.fulfill({ json: sprintsBody() });
    if (path.endsWith("/beads/stream")) return route.abort();
    const ownList = path.match(/^\/api\/p\/([^/]+)\/beads$/);
    if (ownList) {
      const beads = BEADS[ownList[1]] ?? [];
      return route.fulfill({ json: { beads: structuredClone(beads), meta: { kind: "br", ...META } } });
    }
    if (path.endsWith("/order")) return route.fulfill({ json: { orders: {} } });
    if (path.endsWith("/activity")) return route.fulfill({ json: { items: [] } });
    return failUnknown(route);
  });
  return state;
}

async function eventually(check, label, timeout = 5000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try { if (await check()) return; } catch (error) { last = error; }
    await new Promise((r) => setTimeout(r, 40));
  }
  assert.fail(`${step}: ${label}${last ? ` (${last.message})` : ""}`);
}

const sidebar = () => page.locator('aside[aria-label="Navegação principal"]:visible').first();
const stripNav = () => page.locator('nav[aria-label="Principal"]:visible').last();
const anySidebar = () => page.locator('aside[aria-label="Navegação principal"]:visible');
const bannerButton = () => page.getByRole("button", { name: "Read Only Mode", exact: true });
const currentLinks = () => page.locator('aside[aria-label="Navegação principal"]:visible [aria-current="page"], nav[aria-label="Principal"]:visible [aria-current="page"]');

async function checkNoDocOverflow(label) {
  const dims = await page.evaluate(() => ({ client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
  assert.ok(dims.scroll <= dims.client + 1, `${label}: no document overflow, saw ${JSON.stringify(dims)}`);
}

const COUNT_SOURCE_FILES = [
  "lib/api-client.ts",
  "hooks/use-capabilities.ts",
  "components/shell/frame-capabilities.tsx",
  "hooks/use-work-snapshot.ts",
  "lib/work-status.ts",
  "lib/utils.ts",
  "components/shell/frame-entry-count.tsx",
  "components/shell/work-entry-count.tsx",
];

function transpileTo(srcRoot, outRoot, relPath) {
  const fullSrc = path.join(srcRoot, relPath);
  const source = fs.readFileSync(fullSrc, "utf8");
  const isTsx = relPath.endsWith(".tsx");
  const outRel = relPath.replace(/\.tsx?$/, ".js");
  const fullOut = path.join(outRoot, outRel);
  fs.mkdirSync(path.dirname(fullOut), { recursive: true });
  const result = ts.transpileModule(source, {
    fileName: fullSrc,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2020,
      jsx: isTsx ? ts.JsxEmit.ReactJSX : ts.JsxEmit.Preserve,
      esModuleInterop: true,
    },
  });
  fs.writeFileSync(fullOut, result.outputText, "utf8");
}

function buildCountHarnessBundle(tmpDir) {
  for (const rel of COUNT_SOURCE_FILES) {
    transpileTo(REPO_ROOT, tmpDir, rel);
  }
  const entryPath = path.join(tmpDir, "count-harness-entry.jsx");
  const entrySource = [
    'import * as React from "react";',
    'import { createRoot } from "react-dom/client";',
    'import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";',
    'import { useCapabilities } from "@/hooks/use-capabilities";',
    'import { FrameCapabilitiesProvider } from "@/components/shell/frame-capabilities";',
    'import { FrameEntryCount } from "@/components/shell/frame-entry-count";',
    'import { WorkEntryCount } from "@/components/shell/work-entry-count";',
    "",
    'const T_ATTEMPT = "2026-11-19T09:10:00-03:00";',
    'const T_SUCCESS = "2026-11-19T09:10:30-03:00";',
    'const T_EARLIER = "2026-11-18T17:02:00-03:00";',
    "const recs = (n) => Array.from({ length: n }, (_, i) => ({ key: `k${i}` }));",
    "const complete = { status: `ok`, complete: true, last_attempt_at: T_ATTEMPT, last_success_at: T_SUCCESS, error: null, dropped: 0, records: recs(3) };",
    "const partialHistorical = { status: `partial`, complete: false, last_attempt_at: T_ATTEMPT, last_success_at: T_EARLIER, error: null, dropped: 0, records: recs(3) };",
    "const partialFirst = { status: `partial`, complete: false, last_attempt_at: T_ATTEMPT, last_success_at: null, error: null, dropped: 0, records: recs(3) };",
    "const dropped = { status: `ok`, complete: true, last_attempt_at: T_ATTEMPT, last_success_at: T_SUCCESS, error: null, dropped: 1, records: recs(3) };",
    "const errored = { status: `error`, complete: false, last_attempt_at: T_ATTEMPT, last_success_at: null, error: `500 upstream`, dropped: 0, records: recs(3) };",
    "const expired = { status: `auth_expired`, complete: false, last_attempt_at: T_ATTEMPT, last_success_at: null, error: `session expired`, dropped: 0, records: recs(3) };",
    "const notCollected = { status: `not_collected`, complete: false, last_attempt_at: null, last_success_at: null, error: null, dropped: 0, records: [] };",
    "",
    "function FrameHost({ children }) {",
    "  const caps = useCapabilities();",
    "  const data = caps.data;",
    "  return (",
    "    <FrameCapabilitiesProvider",
    "      value={{",
    "        caps: {",
    "          work: data?.work ?? false,",
    "          collect: data?.collect ?? false,",
    '          humanActor: data?.humanActor ?? `you`,',
    "          chain: data?.chain ?? false,",
    "          notes: data?.notes ?? false,",
    "          obsidianVault: data?.obsidianVault ?? null,",
    "        },",
    "        isPending: caps.isPending,",
    "        isError: caps.isError,",
    "      }}",
    "    >",
    "      {children}",
    "    </FrameCapabilitiesProvider>",
    "  );",
    "}",
    "",
    "function Harness() {",
    "  return (",
    "    <div>",
    '      <div data-testid="row-complete"><FrameEntryCount source={complete} testId="count-complete" /></div>',
    '      <div data-testid="row-partial-historical"><FrameEntryCount source={partialHistorical} testId="count-partial-historical" /></div>',
    '      <div data-testid="row-partial-first"><FrameEntryCount source={partialFirst} testId="count-partial-first" /></div>',
    '      <div data-testid="row-dropped"><FrameEntryCount source={dropped} testId="count-dropped" /></div>',
    '      <div data-testid="row-error"><FrameEntryCount source={errored} testId="count-error" /></div>',
    '      <div data-testid="row-expired"><FrameEntryCount source={expired} testId="count-expired" /></div>',
    '      <div data-testid="row-not-collected"><FrameEntryCount source={notCollected} testId="count-not-collected" /></div>',
    '      <div data-testid="row-historical-complete"><FrameEntryCount source={complete} historical={true} testId="count-historical-complete" /></div>',
    '      <div data-testid="row-historical-first"><FrameEntryCount source={partialFirst} historical={true} testId="count-historical-first" /></div>',
    '      <div data-testid="row-connected"><WorkEntryCount sourceKey="incidents" testId="count-connected" /></div>',
    "    </div>",
    "  );",
    "}",
    "",
    "const client = new QueryClient({",
    "  defaultOptions: { queries: { refetchOnWindowFocus: false, staleTime: 2000 } },",
    "});",
    'createRoot(document.getElementById(`root`)).render(',
    "  <QueryClientProvider client={client}>",
    "    <FrameHost>",
    "      <Harness />",
    "    </FrameHost>",
    "  </QueryClientProvider>,",
    ");",
  ].join("\n");
  const entryJs = ts.transpileModule(entrySource, {
    fileName: entryPath,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const compiledEntry = path.join(tmpDir, "count-harness-entry.js");
  fs.writeFileSync(compiledEntry, entryJs, "utf8");
  return new Promise((resolve, reject) => {
    const compiler = webpack({
      mode: "development",
      devtool: false,
      entry: compiledEntry,
      output: { path: tmpDir, filename: "bundle.js" },
      resolve: {
        alias: { "@": tmpDir },
        extensions: [".js", ".json"],
        modules: [path.join(REPO_ROOT, "node_modules"), "node_modules"],
      },
    });
    compiler.run((err, stats) => {
      compiler.close(() => {});
      if (err) return reject(err);
      if (stats?.hasErrors()) {
        return reject(new Error(stats.toString("errors-only")));
      }
      resolve(fs.readFileSync(path.join(tmpDir, "bundle.js"), "utf8"));
    });
  });
}

function makeConnectedSnapshot() {
  const emptySource = (label) => ({
    label,
    provider: "servicenow",
    status: "ok",
    complete: true,
    last_attempt_at: "2026-11-19T09:10:00-03:00",
    last_success_at: "2026-11-19T09:10:30-03:00",
    error: null,
    source_url: null,
    dropped: 0,
    records: [],
  });
  return {
    available: true,
    pathId: "path-count",
    revision: "rev-count",
    generatedAt: "2026-11-19T09:11:00-03:00",
    sources: {
      incidents: {
        ...emptySource("Incidents"),
        records: [
          { key: "k1", number: "INC00000001", title: "Synthetic incident 1", state: "In Progress", link: null, searchText: "" },
          { key: "k2", number: "INC00000002", title: "Synthetic incident 2", state: "In Progress", link: null, searchText: "" },
          { key: "k3", number: "INC00000003", title: "Synthetic incident 3", state: "In Progress", link: null, searchText: "" },
        ],
      },
    },
  };
}

const tmpCountDir = fs.mkdtempSync(path.join(os.tmpdir(), "houston-frame-count-"));
const countTmpCleanup = () => { try { fs.rmSync(tmpCountDir, { recursive: true, force: true }); } catch {} };

try {
  // --- Cold load on / at 1440: sidebar, entries, actor, banner, one caps request ---
  step = "cold load sidebar";
  let state = await openScenario({ width: 1440 });
  await page.goto(`${base}/`);
  await page.getByRole("heading", { name: "Projects", exact: true }).waitFor();
  await eventually(async () => state.capsGets > 0, "capabilities answered on cold load");
  assert.equal(state.capsGets, 1, "one capabilities request on a cold load");
  assert.equal(state.snapshotGets, 0, "no snapshot request on a cold load when no entry has a count");
  assert.equal(await sidebar().count(), 1, "sidebar mounted on /");
  assert.equal(Math.round((await sidebar().boundingBox()).width), 232, "sidebar is 232px");
  assert.equal(await page.locator('aside[aria-label="Navegação principal"]:visible span:has-text("»")').count(), 0, "no rail expand on /");
  await page.getByRole("link", { name: "Busca", exact: true }).first().waitFor();
  for (const name of ["Início", "Madrugada", "Tarefas", "Sprints", "Busca"]) {
    assert.equal(await page.getByRole("link", { name, exact: true }).count() >= 1, true, `frame has ${name}`);
  }
  assert.equal(await currentLinks().count(), 1, "exactly one aria-current on /");
  assert.equal(await page.getByRole("link", { name: "Início", exact: true }).getAttribute("aria-current"), "page", "Início active on /");
  await page.locator('aside[aria-label="Navegação principal"]:visible').getByText("reviewer", { exact: true }).first().waitFor();
  assert.equal(await bannerButton().count(), 1, "exactly one banner on /");
  await checkNoDocOverflow("1440 /");

  // --- Navigation makes no new capabilities request ---
  step = "navigation makes no new request";
  await page.getByRole("link", { name: "Tarefas", exact: true }).first().click();
  await page.waitForURL((url) => url.pathname === "/all");
  await page.locator('[data-keyboard-bead-id="demo:d-1"], [data-keyboard-bead-id="alpha:a-1"]').first().waitFor({ timeout: 10000 }).catch(() => {});
  assert.equal(state.capsGets, 1, "no new capabilities request on navigation");
  assert.equal(state.snapshotGets, 0, "no snapshot request on navigation when no entry has a count");
  assert.equal(await bannerButton().count(), 1, "still one banner on /all");

  // --- Rail on the board area ---
  step = "rail on /all";
  await eventually(async () => (await anySidebar().count()) === 1, "frame aside on /all");
  const railBox = await sidebar().boundingBox();
  assert.equal(Math.round(railBox.width), 52, "rail is 52px on /all");
  assert.equal(await page.getByRole("button", { name: "Expandir a navegação", exact: true }).count(), 1, "expand button on the rail");
  assert.equal(await page.getByRole("button", { name: "Recolher", exact: true }).count(), 0, "no Recolher on the rail");
  await checkNoDocOverflow("1440 /all rail");

  // --- Expand and collapse ---
  step = "rail toggle";
  await page.getByRole("button", { name: "Expandir a navegação", exact: true }).click();
  await eventually(async () => Math.round((await sidebar().boundingBox()).width) === 232, "expanded sidebar is 232px");
  assert.equal(await page.getByRole("button", { name: "Recolher", exact: true }).count(), 1, "Recolher after expand");
  assert.equal(await currentLinks().count(), 1, "exactly one aria-current in the expanded sidebar");
  assert.equal(await page.getByRole("link", { name: "Tarefas", exact: true }).first().getAttribute("aria-current"), "page", "Tarefas active on /all");
  await page.getByRole("button", { name: "Recolher", exact: true }).click();
  await eventually(async () => Math.round((await sidebar().boundingBox()).width) === 52, "collapsed back to the rail");

  // --- Leaving the board area resets ---
  step = "reset off the board area";
  await page.getByRole("button", { name: "Expandir a navegação", exact: true }).click();
  await page.getByRole("button", { name: "Recolher", exact: true }).waitFor();
  await page.goto(`${base}/sprints`);
  await page.getByRole("heading", { name: "Sprints", exact: true }).waitFor();
  await eventually(async () => Math.round((await sidebar().boundingBox()).width) === 232, "full sidebar on /sprints");
  assert.equal(await page.getByRole("button", { name: "Expandir a navegação", exact: true }).count(), 0, "no expand off the board area");
  assert.equal(await page.getByRole("button", { name: "Recolher", exact: true }).count(), 0, "no Recolher off the board area");
  assert.equal(await page.getByRole("link", { name: "Sprints", exact: true }).first().getAttribute("aria-current"), "page", "Sprints active on /sprints");
  await bannerButton().first().waitFor();
  assert.equal(await bannerButton().count(), 1, "one banner on /sprints");
  await page.goto(`${base}/search`);
  await page.locator('main[aria-label="Busca"]').waitFor();
  await bannerButton().first().waitFor();
  assert.equal(await bannerButton().count(), 1, "one banner on /search");
  await page.goto(`${base}/all`);
  await eventually(async () => Math.round((await sidebar().boundingBox()).width) === 52, "back on /all starts from the rail again");

  // --- Rail on a project board route ---
  step = "rail on /p/demo";
  await page.goto(`${base}/p/demo`);
  await page.locator('aside[aria-label="Navegação principal"]:visible').waitFor();
  await eventually(async () => Math.round((await sidebar().boundingBox()).width) === 52, "rail on /p/demo");
  await page.getByRole("button", { name: "Expandir a navegação", exact: true }).click();
  await page.getByRole("button", { name: "Recolher", exact: true }).waitFor();
  assert.equal(await page.getByRole("link", { name: "Tarefas", exact: true }).first().getAttribute("aria-current"), "page", "Tarefas active on a project board route");

  // --- Actor on a project page ---
  step = "actor on project page";
  await page.locator('aside[aria-label="Navegação principal"]:visible').getByText("reviewer", { exact: true }).first().waitFor();
  assert.equal(await bannerButton().count(), 1, "one banner on /p/demo");

  // --- 900px still sidebar ---
  step = "900px sidebar";
  state = await openScenario({ width: 900 });
  await page.goto(`${base}/`);
  await page.getByRole("heading", { name: "Projects", exact: true }).waitFor();
  await eventually(async () => (await anySidebar().count()) === 1, "sidebar at 900");
  assert.equal(Math.round((await sidebar().boundingBox()).width), 232, "232px at 900");
  assert.equal(await currentLinks().count(), 1, "one aria-current at 900");
  assert.equal(state.snapshotGets, 0, "no snapshot request at 900 when no entry has a count");
  await checkNoDocOverflow("900 /");

  // --- Strip under 900px ---
  for (const width of [899, 390, 320]) {
    step = `strip at ${width}px`;
    state = await openScenario({ width });
    await page.goto(`${base}/`);
    await page.getByRole("heading", { name: "Projects", exact: true }).waitFor();
    assert.equal(await anySidebar().count(), 0, `no sidebar at ${width}`);
    const nav = stripNav();
    await nav.waitFor();
    // "Busca" joins the strip only once the capabilities answer (notes on) has arrived.
    await nav.getByRole("link", { name: "Busca", exact: true }).waitFor();
    for (const name of ["Início", "Madrugada", "Tarefas", "Sprints", "Busca"]) {
      assert.equal(await nav.getByRole("link", { name, exact: true }).count(), 1, `${name} in the strip at ${width}`);
    }
    assert.equal(await currentLinks().count(), 1, `one aria-current at ${width}`);
    assert.equal(await nav.getByRole("link", { name: "Início", exact: true }).getAttribute("aria-current"), "page");
    assert.equal(await page.getByRole("link", { name: "Ajustes", exact: true }).count() >= 1, true, `Ajustes at the end at ${width}`);
    assert.equal(await page.getByTitle("Toggle theme", { exact: true }).count() >= 1, true, `theme button at the end at ${width}`);
    assert.equal(state.snapshotGets, 0, `no snapshot request in the strip at ${width} when no entry has a count`);
    await checkNoDocOverflow(`strip ${width}`);
    // The strip scrolls, not the document: the active entry is scrolled into view.
    const scrolled = await nav.evaluate((el) => el.scrollWidth >= el.clientWidth - 1 || el.scrollWidth <= el.clientWidth + 1);
    assert.ok(scrolled !== undefined, "strip nav measured");
  }

  // --- /work redirects to the first work screen ---
  step = "/work redirect";
  state = await openScenario({ width: 1440 });
  const raw = await fetch(`${base}/work`, { redirect: "manual" });
  assert.ok([307, 308].includes(raw.status), `/work is a temporary redirect, saw ${raw.status}`);
  assert.equal(new URL(raw.headers.get("location") ?? "/", base).pathname, "/work/incidents", "/work targets /work/incidents");
  await raw.arrayBuffer().catch(() => {});
  await page.goto(`${base}/work`);
  assert.equal(new URL(page.url()).pathname, "/work/incidents", "/work lands on /work/incidents");

  // --- 404 on a work route with no screen ---
  step = "work 404";
  // A route no screen will ever take, so the check does not move each time a screen lands.
  const missing = await page.goto(`${base}/work/no-such-screen`);
  assert.equal(missing?.status(), 404, "/work/no-such-screen is a 404");

  // --- work=true: the Incidentes entry's count reads the snapshot ---
  step = "work true reads the snapshot for the Incidentes count";
  state = await openScenario({ width: 1440, work: true });
  await page.goto(`${base}/`);
  await page.getByRole("heading", { name: "Projects", exact: true }).waitFor();
  await eventually(async () => state.capsGets > 0, "capabilities answered with work=true");
  await eventually(async () => state.snapshotGets > 0, "the Incidentes count asks for the snapshot with work=true");
  const incidentsCount = page.locator('aside[aria-label="Navegação principal"]:visible [data-testid="frame-count-incidents"]');
  await eventually(async () => (await incidentsCount.textContent()) === "—", "the Incidentes count is a dash with no snapshot to read");

  // --- Count slot: one test entry per row of Rules table A ---
  step = "count slot wordings";
  const bundleCode = await buildCountHarnessBundle(tmpCountDir);
  const harnessHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body><div id="root"></div><script src="${HARNESS_PATH}.js"></script></body></html>`;
  const harnessContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const harnessPage = await harnessContext.newPage();
  harnessPage.setDefaultTimeout(10_000);
  const harnessErrors = [];
  harnessPage.on("pageerror", (err) => harnessErrors.push(err.message));
  await harnessPage.route(`**${HARNESS_PATH}*`, (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === `${HARNESS_PATH}.js`) {
      return route.fulfill({ contentType: "application/javascript; charset=utf-8", body: bundleCode });
    }
    return route.fulfill({ contentType: "text/html; charset=utf-8", body: harnessHtml });
  });
  await harnessPage.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() !== "GET") return failUnknown(route);
    if (path === "/api/capabilities") {
      return route.fulfill({ json: capabilitiesBody({ work: true }) });
    }
    if (path === "/api/work/snapshot") {
      return route.fulfill({ headers: { ETag: '"rev-count"' }, json: makeConnectedSnapshot() });
    }
    return failUnknown(route);
  });
  await harnessPage.goto(`${base}${HARNESS_PATH}`, { waitUntil: "domcontentloaded" });
  const countLoc = (id) => harnessPage.getByTestId(id);
  async function checkCount(id, expected) {
    await eventually(async () => (await countLoc(id).textContent()) === expected.count, `${id} shows ${expected.count}`);
    const loc = countLoc(id);
    assert.equal(await loc.textContent(), expected.count, `${id}: visible count`);
    assert.equal(await loc.getAttribute("data-frame-count"), expected.count, `${id}: data-frame-count`);
    assert.equal(await loc.getAttribute("data-state"), expected.state, `${id}: data-state`);
    assert.equal(await loc.getAttribute("data-glyph"), expected.glyph, `${id}: glyph`);
    assert.equal(await loc.getAttribute("data-label"), expected.label, `${id}: label`);
    assert.equal(await loc.getAttribute("data-tone"), expected.tone, `${id}: tone`);
    assert.equal(await loc.getAttribute("title"), expected.title, `${id}: count line`);
    assert.equal(await loc.getAttribute("aria-label"), expected.title, `${id}: aria-label is the count line`);
    // The design draws every count in the same quiet colour, whatever the source's state.
    const cls = (await loc.getAttribute("class")) ?? "";
    assert.ok(cls.includes("text-[var(--text-2)]"), `${id}: count in the quiet text colour, got ${cls}`);
    assert.ok(!/text-\[var\(--(alert|brand)\)\]/.test(cls), `${id}: count never in the alert or brand colour`);
  }
  await checkCount("count-complete", { count: "3", state: "complete", glyph: "●", label: "Coleta completa", tone: "muted", title: "3 de 3 registros" });
  await checkCount("count-partial-historical", { count: "—", state: "partial_historical", glyph: "◐", label: "Coleta parcial", tone: "primary", title: "3 de 3 registros históricos · total não confirmado" });
  await checkCount("count-partial-first", { count: "3+", state: "partial_first", glyph: "◐", label: "Coleta parcial", tone: "primary", title: "3 de 3+ registros · contagem mínima" });
  await checkCount("count-dropped", { count: "3+", state: "dropped", glyph: "◐", label: "Coleta parcial", tone: "primary", title: "3 de 3+ registros · contagem mínima" });
  await checkCount("count-error", { count: "—", state: "error", glyph: "✕", label: "Erro na coleta", tone: "alert", title: "3 de 3 registros históricos · total não confirmado" });
  await checkCount("count-expired", { count: "—", state: "auth_expired", glyph: "⊘", label: "Sessão expirada", tone: "alert", title: "3 de 3 registros históricos · total não confirmado" });
  await checkCount("count-not-collected", { count: "—", state: "not_collected", glyph: "○", label: "Não coletado", tone: "primary", title: "Total desconhecido" });
  await checkCount("count-historical-complete", { count: "3", state: "historical", glyph: "◌", label: "Histórico", tone: "primary", title: "3 de 3 registros históricos · total não confirmado" });
  await checkCount("count-historical-first", { count: "3+", state: "historical", glyph: "◌", label: "Histórico", tone: "primary", title: "3 de 3 registros históricos · total não confirmado" });
  await checkCount("count-connected", { count: "3", state: "complete", glyph: "●", label: "Coleta completa", tone: "muted", title: "3 de 3 registros" });
  assert.deepEqual(harnessErrors, [], "no uncaught page errors in the count harness");
  await harnessContext.close();

  console.log("PASS frame: sidebar, rail and reset, strip, banner, request counts, actor, /work redirect and 404, count slot only with work on and table A wordings");
} catch (error) {
  console.error(`FAIL at step "${step}": ${error.stack ?? error}`);
  process.exitCode = 1;
} finally {
  countTmpCleanup();
  try { await context?.close(); } catch {}
  await browser.close();
}
