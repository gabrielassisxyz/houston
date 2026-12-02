// The page over every project at /all inside the navigation frame: the board
// content for every project, the board's second column (switcher, views,
// Sprints link, no header of its own), and the frame's rail (the board area)
// with the requests the page makes. Every /api/ response comes from fixtures
// through page.route, which also records each request so the test can say
// what the page asked for.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { capabilitiesBody, viewerModeBody, snapshotBody, allBeadsBody, sprintsBody, failUnknown } from "./lib/api-responders.mjs";

const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, "Set SCOTTY_TEST_URL to an isolated server started from the current build");

const T = "2026-09-01T00:00:00Z";
const alpha = { id: "alpha", name: "Alpha App", kind: "br" };
const beta = { id: "beta", name: "Beta Tools", kind: "br" };
const PROJECTS = [alpha, beta];
const META = { humanActor: "reviewer", humanAllowlist: ["reviewer"], pollIntervalMs: 300_000 };

const own = (id, title, extra = {}) => ({
  id, title, description: "", status: "open", priority: 2, issue_type: "task", assignee: "",
  labels: [], comments: [], dependencies: [], created_by: "reviewer", created_at: T, updated_at: T,
  ...extra,
});
const BEADS = {
  alpha: [own("a-1", "Alpha ready"), own("a-2", "Alpha moving", { status: "in_progress" }), own("e-1", "Alpha epic", { issue_type: "epic" })],
  beta: [own("b-1", "Beta ready"), own("e-2", "Beta epic", { issue_type: "epic" })],
};

const merged = (project, bead) => ({
  ...structuredClone(bead),
  id: `${project.id}:${bead.id}`,
  local_id: bead.id,
  project: { id: project.id, name: project.name },
});

const browser = await chromium.launch();
let page;
let step = "start";

async function openScenario(url, { width = 1500, readOnly = false, configured = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 1000 } });
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const state = { requests: [], viewerAnswers: 0, capsAnswers: 0 };
  await page.route("**/api/**", (route) => failUnknown(route));
  await page.route("**/api/capabilities", (route) => {
    state.capsAnswers += 1;
    return route.fulfill({ json: capabilitiesBody({ chain: false, notes: configured }) });
  });
  await page.route("**/api/viewer-mode", (route) => {
    state.viewerAnswers += 1;
    return route.fulfill({ json: viewerModeBody({ readOnly }) });
  });
  await page.route("**/api/projects", (route) => {
    return route.fulfill({ json: { projects: PROJECTS.map((p) => ({ id: p.id, name: p.name, path: null, hasBeads: true })) } });
  });
  await page.route("**/api/all/beads", (route) => {
    return route.fulfill({
      json: allBeadsBody({
        beads: PROJECTS.flatMap((p) => BEADS[p.id].map((b) => merged(p, b))),
        projects: PROJECTS.map((p) => ({ ...p, count: BEADS[p.id].length })),
        failed: [],
        readOnly,
        humanActor: META.humanActor,
        humanAllowlist: META.humanAllowlist,
        pollIntervalMs: META.pollIntervalMs,
      }),
    });
  });
  await page.route("**/api/p/*/beads/stream", (route) => route.abort());
  await page.route("**/api/all/beads/stream", (route) => route.abort());
  const ownList = "**/api/p/*/beads";
  await page.route(ownList, (route) => route.fulfill({ json: { beads: [], meta: { kind: "br", ...META } } }));
  await page.route("**/api/**/order", (route) => route.fulfill({ json: { orders: {} } }));
  await page.route("**/api/**/activity", (route) => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/work/snapshot", (route) => route.fulfill({ json: snapshotBody() }));
  await page.route("**/api/sprints", (route) => route.fulfill({ json: sprintsBody() }));
  page.on("request", (req) => {
    const u = req.url();
    if (!u.includes("/api/")) return;
    state.requests.push({ method: req.method(), path: new URL(u).pathname, from: new URL(page.url()).pathname });
  });
  await page.goto(`${base}${url}`);
  return { context, state };
}

async function eventually(check, label, timeout = 5000) {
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

const card = (id) => page.locator(`[data-keyboard-bead-id="${id}"]`);
const frameAside = () => page.locator('aside[aria-label="Navegação principal"]:visible');
const boardColumn = () => page.locator('aside[aria-label="Board navigation"]:visible');

function fromAll(state) {
  return state.requests.filter((r) => r.from === "/all");
}

function checkRequests(state, label) {
  const sent = fromAll(state);
  assert.ok(sent.some((r) => r.path === "/api/all/beads"), `${label}: the merged list was read`);
  assert.deepEqual(sent.filter((r) => /(@|%40)all/i.test(r.path)).map((r) => r.path), [], `${label}: nothing addressed to the pseudo project`);
  assert.deepEqual(sent.filter((r) => r.path.includes("gamification")).map((r) => r.path), [], `${label}: no gamification read`);
  assert.deepEqual(sent.filter((r) => r.method !== "GET").map((r) => `${r.method} ${r.path}`), [], `${label}: nothing but GET`);
}

try {
  step = "board area rail";
  let scenario = await openScenario("/all");
  await card("alpha:a-1").waitFor();
  await frameAside().waitFor();
  assert.equal(Math.round((await frameAside().boundingBox()).width), 52, "rail on /all");
  assert.equal(await page.getByRole("button", { name: "Expandir a navegação", exact: true }).count(), 1, "expand button on the rail");

  step = "second column, no header";
  await boardColumn().waitFor();
  assert.equal(await page.getByRole("heading", { name: "All projects", exact: true }).count(), 0, "no header of its own");
  assert.equal(await boardColumn().getByRole("button", { name: /^Select project, current project/ }).count(), 1, "switcher in the second column");
  for (const name of ["Board", "List", "Epics"]) {
    assert.equal(await boardColumn().getByRole("button", { name }).count(), 1, `second column has ${name}`);
  }
  assert.equal(await boardColumn().getByRole("link", { name: "Sprints", exact: true }).count(), 1, "Sprints link at the bottom");
  checkRequests(scenario.state, "desktop");
  await scenario.context.close();

  step = "expanded frame entries";
  scenario = await openScenario("/all");
  await card("alpha:a-1").waitFor();
  await page.getByRole("button", { name: "Expandir a navegação", exact: true }).click();
  await page.getByRole("button", { name: "Recolher", exact: true }).waitFor();
  assert.equal(Math.round((await frameAside().boundingBox()).width), 232, "expanded sidebar is 232px");
  assert.equal(await page.locator('aside[aria-label="Navegação principal"]:visible [aria-current="page"]').count(), 1, "one aria-current in the frame");
  assert.equal(await page.getByRole("link", { name: "Tarefas", exact: true }).first().getAttribute("aria-current"), "page", "Tarefas active on /all");
  await scenario.context.close();

  step = "read-only viewer mode";
  scenario = await openScenario("/all", { readOnly: true });
  await card("alpha:a-1").waitFor();
  await eventually(() => scenario.state.viewerAnswers > 0, "the viewer mode answered");
  await page.getByRole("button", { name: "Read Only Mode", exact: true }).waitFor();
  checkRequests(scenario.state, "read-only");
  await scenario.context.close();

  step = "configured destinations";
  scenario = await openScenario("/all", { configured: true });
  await card("alpha:a-1").waitFor();
  await page.getByRole("button", { name: "Expandir a navegação", exact: true }).click();
  await page.getByRole("button", { name: "Recolher", exact: true }).waitFor();
  const busca = page.locator('aside[aria-label="Navegação principal"]:visible').getByRole("link", { name: "Busca", exact: true });
  await busca.waitFor();
  assert.equal(await page.locator('aside[aria-label="Navegação principal"]:visible nav [data-nav-group="destinos"]').count(), 1, "one destinations group");
  await busca.click();
  await page.waitForURL((url) => url.pathname === "/search");
  assert.equal(await page.locator('aside[aria-label="Navegação principal"]:visible').getByRole("link", { name: "Busca", exact: true }).getAttribute("aria-current"), "page", "aria-current on /search");
  await scenario.context.close();

  step = "unconfigured has no Busca";
  scenario = await openScenario("/all");
  await card("alpha:a-1").waitFor();
  await eventually(async () => scenario.state.capsAnswers > 0, "the capabilities read answered");
  await page.getByRole("button", { name: "Expandir a navegação", exact: true }).click();
  await page.getByRole("button", { name: "Recolher", exact: true }).waitFor();
  assert.equal(await page.locator('aside[aria-label="Navegação principal"]:visible').getByRole("link", { name: "Busca", exact: true }).count(), 0, "no Busca link when unconfigured");
  await scenario.context.close();

  console.log("PASS all projects in the frame: rail, second column, requests, destinations, read-only");
} catch (error) {
  console.error(`FAIL at step "${step}": ${error.stack ?? error}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
