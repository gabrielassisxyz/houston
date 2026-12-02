// The board's second column and project switcher:
// - second column holds the switcher, views, gamification level/XP card above
//   the Sprints link, with no destinations group and no footer;
// - switcher always lists All projects, never lists Demo, Project picker or
//   Sprints;
// - per-project open-bead counts (not closed, not archived, epics included);
//   dash while loading or for a project added since; dash + alert mark (never
//   zero) for a failed project; zero for a loaded project with no open beads;
// - lazy all-projects read on a project page (fires on menu open, not mount);
// - Demo is absent from GET /api/projects and the command palette, while
//   /p/demo still opens;
// - project error card carries no "Back to projects" link.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { capabilitiesBody, viewerModeBody, snapshotBody, allBeadsBody, sprintsBody, failUnknown } from "./lib/api-responders.mjs";

const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, "Set SCOTTY_TEST_URL to an isolated server started from the current build");

const T = "2026-09-01T00:00:00Z";
const own = (id, title, extra = {}) => ({
  id, title, description: "", status: "open", priority: 2, issue_type: "task", assignee: "",
  labels: [], comments: [], dependencies: [], created_by: "reviewer", created_at: T, updated_at: T,
  ...extra,
});

// Alpha: 1 open, 1 closed, 1 archived, 1 open epic => 4 total, 2 open.
const alphaBeads = [
  own("a-1", "Alpha open"),
  own("a-2", "Alpha closed", { status: "closed" }),
  own("a-3", "Alpha archived", { labels: ["archived"] }),
  own("e-1", "Alpha epic", { issue_type: "epic" }),
];
// Beta: 1 open, 1 open epic, 1 closed => 3 total, 2 open.
const betaBeads = [
  own("b-1", "Beta open"),
  own("e-2", "Beta epic", { issue_type: "epic" }),
  own("b-3", "Beta closed", { status: "closed" }),
];
// Zero: 1 closed => 1 total, 0 open.
const zeroBeads = [
  own("z-1", "Zero closed", { status: "closed" }),
];
const alpha = { id: "alpha", name: "Alpha App", kind: "br" };
const beta = { id: "beta", name: "Beta Tools", kind: "br" };
const zero = { id: "zero", name: "Zero Done", kind: "br" };
const gamma = { id: "gamma", name: "Gamma Ops", kind: "br" };
const delta = { id: "delta", name: "Delta New", kind: "br" };

const merged = (project, bead) => ({
  ...structuredClone(bead),
  id: `${project.id}:${bead.id}`,
  local_id: bead.id,
  project: { id: project.id, name: project.name },
});

const browser = await chromium.launch();
let step = "start";
let page;
let context;

async function openProjectPage({ projects, holdAllBeads = false, gamification = false, failProjectId = null } = {}) {
  if (context) try { await context.close(); } catch {}
  context = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(`${step}: ${e.message}`));
  let releaseAllBeads = () => {};
  const allBeadsGate = holdAllBeads ? new Promise((resolve) => { releaseAllBeads = resolve; }) : Promise.resolve();
  const state = { allBeadsRequests: [], errors, releaseAllBeads };
  await page.route("**/api/**", (route) => failUnknown(route));
  await page.route("**/api/capabilities", (route) => route.fulfill({ json: capabilitiesBody({ notes: true }) }));
  await page.route("**/api/viewer-mode", (route) => route.fulfill({ json: viewerModeBody({ readOnly: false }) }));
  await page.route("**/api/projects", (route) => {
    return route.fulfill({ json: { projects: projects.map((p) => ({ id: p.id, name: p.name, path: null, hasBeads: true })) } });
  });
  await page.route("**/api/all/beads", async (route) => {
    await allBeadsGate;
    return route.fulfill({
      json: allBeadsBody({
        beads: [
          ...alphaBeads.map((b) => merged(alpha, b)),
          ...betaBeads.map((b) => merged(beta, b)),
          ...zeroBeads.map((b) => merged(zero, b)),
        ],
        // meta counts are every bead the tracker lists (a number that only
        // grows); the switcher must not use them.
        projects: [
          { ...alpha, count: alphaBeads.length },
          { ...beta, count: betaBeads.length },
          { ...zero, count: zeroBeads.length },
        ],
        failed: [{ id: gamma.id, name: gamma.name, error: "boom" }],
        readOnly: false,
      }),
    });
  });
  await page.route("**/api/p/*/beads/stream", (route) => route.abort());
  await page.route("**/api/all/beads/stream", (route) => route.abort());
  await page.route("**/api/p/*/gamification", (route) =>
    route.fulfill({ json: { you: { level: 3, xp: 240, progress: 0.4, closed: 12, span: 100, intoLevel: 40 }, earned: [] } }),
  );
  await page.route("**/api/p/*/beads", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const m = path.match(/^\/api\/p\/([^/]+)\/beads$/);
    const pid = m?.[1];
    if (failProjectId && pid === failProjectId) {
      return route.fulfill({ status: 500, json: { error: "tracker unreadable" } });
    }
    const list = pid === "alpha" ? alphaBeads : pid === "beta" ? betaBeads : pid === "demo" ? [own("d-1", "Demo ready")] : [];
    return route.fulfill({
      json: {
        beads: structuredClone(list),
        meta: {
          kind: pid === "demo" ? "demo" : "br",
          humanActor: "reviewer",
          humanAllowlist: ["reviewer"],
          pollIntervalMs: 300_000,
          gamification,
        },
      },
    });
  });
  await page.route("**/api/**/order", (route) => route.fulfill({ json: { orders: {} } }));
  await page.route("**/api/**/activity", (route) => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/work/snapshot", (route) => route.fulfill({ json: snapshotBody() }));
  await page.route("**/api/sprints", (route) => route.fulfill({ json: sprintsBody() }));
  page.on("request", (req) => {
    const u = req.url();
    if (u.includes("/api/all/beads") && req.method() === "GET") state.allBeadsRequests.push(new URL(u).pathname);
  });
  return state;
}

const column = () => page.locator('aside[aria-label="Board navigation"]:visible');
const trigger = () => page.getByRole("button", { name: /^Select project, current project/ }).first();
const menu = () => page.getByRole("menu");
const menuItem = (name) => page.getByRole("menuitem", { name });

async function openMenu() {
  await trigger().click();
  await page.getByRole("menuitem").first().waitFor();
}

try {
  step = "the real projects answer lists no Demo";
  {
    const res = await fetch(`${base}/api/projects`);
    assert.equal(res.status, 200, "GET /api/projects answers 200");
    const body = await res.json();
    assert.deepEqual((body.projects ?? []).map((p) => p.id).filter((id) => id === "demo"), [], "no Demo in GET /api/projects");
  }

  step = "second column structure: views, gamification card above Sprints, no destinations or footer";
  let state = await openProjectPage({ projects: [alpha, beta, zero, gamma, delta], holdAllBeads: true, gamification: true });
  await page.goto(`${base}/p/alpha`);
  await page.locator('[data-keyboard-bead-id="a-1"]').waitFor();
  await column().waitFor();
  assert.equal(await column().locator('[data-nav-group="destinations"]').count(), 0, "second column has no destinations group");
  assert.equal(await column().getByTitle("Toggle theme").count(), 0, "second column has no theme toggle footer");
  assert.ok(!(await column().innerText()).includes("human actor"), "second column has no actor footer");
  const levelCard = column().getByText("Level 3", { exact: true });
  const sprintsLink = column().getByRole("link", { name: "Sprints", exact: true });
  await levelCard.waitFor();
  await sprintsLink.waitFor();
  assert.ok((await levelCard.boundingBox()).y < (await sprintsLink.boundingBox()).y, "Level/XP card sits above the Sprints link");
  for (const name of ["Board", "List", "Epics", "Achievements"]) {
    assert.equal(await column().getByRole("button", { name }).count(), 1, `second column has view ${name}`);
  }

  step = "lazy read and loading dashes before /api/all/beads resolves";
  assert.match(await trigger().innerText(), /Alpha App/, "trigger names Alpha App");
  assert.equal(state.allBeadsRequests.length, 0, "no all-projects read when the project page mounts");
  await openMenu();
  await menu().waitFor();
  assert.equal(await menuItem(/All projects/).count(), 1, "All projects is always there");
  for (const label of [/All projects/, /Alpha App/, /Beta Tools/, /Zero Done/, /Gamma Ops/, /Delta New/]) {
    const text = await menuItem(label).innerText();
    assert.ok(text.includes("–"), `count for ${label} is a dash while loading, saw ${JSON.stringify(text)}`);
  }

  step = "open-bead counts, failed project and added-since project after /api/all/beads resolves";
  state.releaseAllBeads();
  await page.waitForFunction(() => {
    const m = document.querySelector('[role="menu"]');
    return m && m.textContent?.includes("All projects") && m.textContent?.includes("4");
  }, null, { timeout: 5000 });
  assert.ok(state.allBeadsRequests.length >= 1, "the menu open reads the merged list");
  const menuText = await menu().innerText();
  assert.ok(!menuText.includes("Demo"), "no Demo in the switcher");
  assert.ok(!menuText.includes("Project picker"), "no Project picker in the switcher");
  assert.equal(await page.getByRole("menuitem", { name: "Sprints", exact: true }).count(), 0, "no Sprints item");
  assert.equal(await page.getByRole("menuitem", { name: "Project picker", exact: true }).count(), 0, "no Project picker item");
  assert.equal(await page.getByRole("menuitem", { name: /^Demo/ }).count(), 0, "no Demo item");
  // Counts: open beads only (closed and archived excluded, epics included).
  // Alpha 2, Beta 2, Zero 0, All 4. Gamma failed: dash + alert, never 0. Delta added since: dash, no alert.
  const allText = await menuItem(/All projects/).innerText();
  assert.ok(allText.includes("4"), `All projects shows the total open beads (4), saw ${JSON.stringify(allText)}`);
  const alphaText = await menuItem(/Alpha App/).innerText();
  assert.ok(alphaText.includes("2") && !alphaText.includes("4"), `Alpha shows 2 open beads (not total 4), saw ${JSON.stringify(alphaText)}`);
  const betaText = await menuItem(/Beta Tools/).innerText();
  assert.ok(betaText.includes("2") && !betaText.includes("3"), `Beta shows 2 open beads (not total 3), saw ${JSON.stringify(betaText)}`);
  const zeroItem = menuItem(/Zero Done/);
  const zeroText = await zeroItem.innerText();
  assert.ok(/\b0\b/.test(zeroText.replace("Zero Done", "")), `Zero Done shows 0 open beads, saw ${JSON.stringify(zeroText)}`);
  assert.equal(await zeroItem.getByRole("img", { name: /could not be read/ }).count(), 0, "Zero Done carries no alert mark");
  const gammaItem = menuItem(/Gamma Ops/);
  assert.equal(await gammaItem.count(), 1, "the failed project is listed");
  const gammaText = await gammaItem.innerText();
  assert.ok(gammaText.includes("–"), `the failed project shows a dash, saw ${JSON.stringify(gammaText)}`);
  assert.ok(!/\b0\b/.test(gammaText.replace("Gamma Ops", "")), `the failed project never shows a zero, saw ${JSON.stringify(gammaText)}`);
  assert.equal(await gammaItem.getByRole("img", { name: /could not be read/ }).count(), 1, "the failed project carries an alert mark");
  const deltaItem = menuItem(/Delta New/);
  const deltaText = await deltaItem.innerText();
  assert.ok(deltaText.includes("–"), `project added since shows a dash, saw ${JSON.stringify(deltaText)}`);
  assert.equal(await deltaItem.getByRole("img", { name: /could not be read/ }).count(), 0, "project added since carries no alert mark");
  await page.keyboard.press("Escape");
  assert.deepEqual(state.errors, [], "no page errors on project page");
  await context.close();

  step = "All projects with one project";
  state = await openProjectPage({ projects: [alpha] });
  await page.goto(`${base}/p/alpha`);
  await page.locator('[data-keyboard-bead-id="a-1"]').waitFor();
  await openMenu();
  assert.equal(await menuItem(/All projects/).count(), 1, "All projects is there with one project");
  await page.keyboard.press("Escape");
  assert.deepEqual(state.errors, [], "no page errors with one project");
  await context.close();

  step = "the command palette lists no Demo";
  state = await openProjectPage({ projects: [alpha, beta] });
  await page.goto(`${base}/p/alpha`);
  await page.locator('[data-keyboard-bead-id="a-1"]').waitFor();
  await page.keyboard.press("Control+k");
  await page.locator("[cmdk-input]").waitFor();
  await page.getByRole("option", { name: /Switch project/ }).first().click();
  await page.getByRole("option", { name: /Alpha App/ }).first().waitFor();
  const items = await page.locator("[cmdk-item]").allInnerTexts();
  assert.ok(items.some((t) => t.includes("All projects")), `the palette lists All projects, saw ${JSON.stringify(items)}`);
  assert.ok(items.some((t) => t.includes("Alpha App")), `the palette lists Alpha, saw ${JSON.stringify(items)}`);
  assert.ok(items.some((t) => t.includes("Beta Tools")), `the palette lists Beta, saw ${JSON.stringify(items)}`);
  assert.ok(!items.some((t) => /\bDemo\b/.test(t)), `the palette lists no Demo, saw ${JSON.stringify(items)}`);
  await page.keyboard.press("Escape");
  assert.deepEqual(state.errors, [], "no page errors in palette");
  await context.close();

  step = "/p/demo still opens";
  state = await openProjectPage({ projects: [alpha, beta] });
  await page.goto(`${base}/p/demo`);
  await page.locator('[data-keyboard-bead-id="d-1"]').waitFor();
  assert.match(await trigger().innerText(), /Demo/, "the Demo route still opens and names Demo");
  assert.deepEqual(state.errors, [], "no page errors on /p/demo");
  await context.close();

  step = "project error card carries no Back to projects link";
  state = await openProjectPage({ projects: [alpha], failProjectId: "alpha" });
  await page.goto(`${base}/p/alpha`);
  await page.getByText("Couldn’t open this project", { exact: true }).waitFor();
  assert.equal(await page.getByRole("link", { name: /Back to projects/ }).count(), 0, "error card has no Back to projects link");
  assert.deepEqual(state.errors, [], "no page errors on error card");
  await context.close();

  console.log("PASS switcher: column, items, counts, failed/loading/added-since, lazy read, palette, /p/demo and error card");
} catch (error) {
  console.error(`FAIL at step "${step}": ${error.stack ?? error}`);
  process.exitCode = 1;
} finally {
  try { await context?.close(); } catch {}
  await browser.close();
}
