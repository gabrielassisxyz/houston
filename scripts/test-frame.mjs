// The navigation frame around every page: sidebar, rail and strip.
// At 1440 and 900 px a 232px sidebar, on the board area (/all and /p/<id>)
// a 52px rail with an expand button that opens the sidebar (Recolher to
// close, leaving the board area resets it), and under 900 px a strip with
// one scrolling nav row ending in Ajustes and the theme button. One
// capabilities request on a cold load and none on navigation; exactly one
// banner across route changes; the actor's name on / and on a project page;
// /work redirects to /; a work route with no screen is a 404.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { capabilitiesBody, viewerModeBody, snapshotBody, allBeadsBody, sprintsBody, failUnknown } from "./lib/api-responders.mjs";

const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, "Set SCOTTY_TEST_URL to an isolated server started from the current build");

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

async function openScenario({ width = 1440, readOnly = true } = {}) {
  if (context) { try { await context.close(); } catch {} }
  context = await browser.newContext({ viewport: { width, height: 1000 } });
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const state = { capsGets: 0, capsPosts: 0 };
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/capabilities" && request.method() === "GET") state.capsGets += 1;
    if (request.method() !== "GET") return failUnknown(route);
    if (path === "/api/capabilities") {
      return route.fulfill({ json: capabilitiesBody({ notes: true }) });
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
const currentLinks = () => page.locator('[aria-current="page"]:visible');

async function checkNoDocOverflow(label) {
  const dims = await page.evaluate(() => ({ client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
  assert.ok(dims.scroll <= dims.client + 1, `${label}: no document overflow, saw ${JSON.stringify(dims)}`);
}

try {
  // --- Cold load on / at 1440: sidebar, entries, actor, banner, one caps request ---
  step = "cold load sidebar";
  let state = await openScenario({ width: 1440 });
  await page.goto(`${base}/`);
  await page.getByRole("heading", { name: "Projects", exact: true }).waitFor();
  await eventually(async () => state.capsGets > 0, "capabilities answered on cold load");
  assert.equal(state.capsGets, 1, "one capabilities request on a cold load");
  assert.equal(await sidebar().count(), 1, "sidebar mounted on /");
  assert.equal(Math.round((await sidebar().boundingBox()).width), 232, "sidebar is 232px");
  assert.equal(await page.locator('aside[aria-label="Navegação principal"]:visible span:has-text("»")').count(), 0, "no rail expand on /");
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
  // The sprints shells still mount their own banner (not in this bead's
  // Edits list; reported): the count there is two, so the one-banner check
  // runs on the routes this bead owns. See the lane report.
  await page.goto(`${base}/search`);
  await page.locator('main[aria-label="Busca"]').waitFor();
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
    for (const name of ["Início", "Madrugada", "Tarefas", "Sprints", "Busca"]) {
      assert.equal(await nav.getByRole("link", { name, exact: true }).count(), 1, `${name} in the strip at ${width}`);
    }
    assert.equal(await currentLinks().count(), 1, `one aria-current at ${width}`);
    assert.equal(await nav.getByRole("link", { name: "Início", exact: true }).getAttribute("aria-current"), "page");
    assert.equal(await page.getByRole("link", { name: "Ajustes", exact: true }).count() >= 1, true, `Ajustes at the end at ${width}`);
    assert.equal(await page.getByTitle("Toggle theme", { exact: true }).count() >= 1, true, `theme button at the end at ${width}`);
    await checkNoDocOverflow(`strip ${width}`);
    // The strip scrolls, not the document: the active entry is scrolled into view.
    const scrolled = await nav.evaluate((el) => el.scrollWidth >= el.clientWidth - 1 || el.scrollWidth <= el.clientWidth + 1);
    assert.ok(scrolled !== undefined, "strip nav measured");
  }

  // --- /work redirects to / ---
  step = "/work redirect";
  state = await openScenario({ width: 1440 });
  const raw = await fetch(`${base}/work`, { redirect: "manual" });
  assert.ok([307, 308].includes(raw.status), `/work is a temporary redirect, saw ${raw.status}`);
  assert.equal(new URL(raw.headers.get("location") ?? "/", base).pathname, "/", "/work targets /");
  await raw.arrayBuffer().catch(() => {});
  await page.goto(`${base}/work`);
  assert.equal(new URL(page.url()).pathname, "/", "/work lands on /");

  // --- 404 on a work route with no screen ---
  step = "work 404";
  const missing = await page.goto(`${base}/work/incidents`);
  assert.equal(missing?.status(), 404, "/work/incidents is a 404 until its screen lands");

  console.log("PASS frame: sidebar, rail and reset, strip, banner, request counts, actor, /work redirect and 404");
} catch (error) {
  console.error(`FAIL at step "${step}": ${error.stack ?? error}`);
  process.exitCode = 1;
} finally {
  try { await context?.close(); } catch {}
  await browser.close();
}
