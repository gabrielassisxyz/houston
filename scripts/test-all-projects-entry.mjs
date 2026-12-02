// Entry points to /all: the navigation frame ("Tarefas" on wide sidebar, narrow
// strip and expanded board-area rail), Início's "Ver todos" link, and the
// project-switcher item ("All projects", always listed with no Demo, Sprints or
// Project picker). Every /api/ response comes from fixtures through page.route,
// so the project the server registered from its own checkout is never opened.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import {
  capabilitiesBody,
  viewerModeBody,
  snapshotBody,
  allBeadsBody,
  sprintsBody,
  unexpectedError,
  failUnknown,
} from "./lib/api-responders.mjs";

const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, "Set SCOTTY_TEST_URL to an isolated server started from the current build");

// GET /api/projects lists the registered projects; the Demo keeps its route
// and store but is unlisted.
const demo = { id: "demo", name: "Demo", path: null, hasBeads: true };
const registered = (id, name) => ({ id, name, path: `/fixture/${id}`, hasBeads: true });
const alpha = registered("alpha", "Alpha App");
const beta = registered("beta", "Beta Tools");

let projects = [demo];
const unexpected = [];

const browser = await chromium.launch();
let page;

async function installFixtures(context) {
  await context.route("**/api/**", (route) => {
    const request = route.request();
    unexpected.push(unexpectedError(request.method(), new URL(request.url()).pathname));
    return failUnknown(route);
  });
  await context.route("**/api/capabilities", (route) => {
    return route.fulfill({ json: capabilitiesBody() });
  });
  await context.route("**/api/projects", (route) => {
    return route.fulfill({ json: { projects } });
  });
  await context.route("**/api/p/*/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/beads/stream")) return route.abort();
    if (path.endsWith("/beads")) {
      return route.fulfill({
        json: {
          beads: [],
          meta: { kind: "br", humanActor: "reviewer", humanAllowlist: ["reviewer"], pollIntervalMs: 300_000 },
        },
      });
    }
    return route.fulfill({ json: {} });
  });
  await context.route("**/api/all/**", (route) => route.abort());
  await context.route("**/api/work/snapshot", (route) => {
    return route.fulfill({ json: snapshotBody() });
  });
  await context.route("**/api/sprints", (route) => {
    return route.fulfill({ json: sprintsBody() });
  });
  await context.route("**/api/all/beads", (route) => {
    const real = projects.filter((p) => p.id !== "demo");
    return route.fulfill({
      json: allBeadsBody({
        beads: [],
        projects: real.map((p) => ({ id: p.id, name: p.name, kind: "br", count: 0 })),
        failed: [],
      }),
    });
  });
  await context.route("**/api/viewer-mode", (route) => {
    return route.fulfill({ json: viewerModeBody() });
  });
}

const frameNav = () => page.locator('nav[aria-label="Principal"]:visible');
const frameTasks = () => frameNav().getByRole("link", { name: "Tarefas", exact: true });
const viewAllLink = () => page.getByRole("link", { name: "Ver todos", exact: true });
const switcherItem = () => page.getByRole("menuitem", { name: "All projects" });

async function openHome(list) {
  projects = list;
  await page.goto(`${base}/`);
  await page.getByRole("heading", { name: "Início", exact: true }).waitFor();
}

async function openSwitcher(list) {
  projects = list;
  await page.goto(`${base}/p/alpha`);
  const trigger = page.getByRole("button", { name: /^Select project, current project/ }).first();
  await trigger.click();
  await page.getByRole("menuitem", { name: "All projects" }).first().waitFor();
}

try {
  const context = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  await installFixtures(context);

  // Wide frame from /: "Tarefas" is always present and opens /all.
  await openHome([demo, alpha, beta]);
  await frameTasks().waitFor();
  assert.equal(await frameTasks().getAttribute("href"), "/all", "frame Tarefas targets /all");
  await frameTasks().click();
  await page.waitForURL((url) => url.pathname === "/all");

  // Início's "Ver todos" link opens /all as well.
  await openHome([demo, alpha, beta]);
  await viewAllLink().waitFor();
  assert.equal(await viewAllLink().getAttribute("href"), "/all", "Ver todos targets /all");
  await viewAllLink().click();
  await page.waitForURL((url) => url.pathname === "/all");

  // Even with one or zero registered projects, the frame still enters /all.
  for (const [label, list] of [
    ["no project", [demo]],
    ["one project", [demo, alpha]],
  ]) {
    await openHome(list);
    assert.equal(await frameTasks().count(), 1, `frame has Tarefas with ${label}`);
  }

  // Switcher, two registered projects: All projects is there, with no Demo,
  // no Sprints and no Project picker, and it goes to /all.
  await openSwitcher([demo, alpha, beta]);
  assert.equal(await switcherItem().count(), 1, "switcher lists All projects with two projects");
  assert.equal(
    await page.getByRole("menuitem", { name: "Project picker", exact: true }).count(),
    0,
    "switcher has no Project picker",
  );
  assert.equal(await page.getByRole("menuitem", { name: /^Demo/ }).count(), 0, "switcher has no Demo");
  assert.equal(await page.getByRole("menuitem", { name: "Sprints", exact: true }).count(), 0, "switcher has no Sprints");
  await switcherItem().click();
  await page.waitForURL((url) => url.pathname === "/all");

  // Switcher, one registered project and none: All projects is still there.
  for (const [label, list] of [
    ["no project", [demo]],
    ["one project", [demo, alpha]],
  ]) {
    await openSwitcher(list);
    assert.equal(await switcherItem().count(), 1, `switcher still has All projects with ${label}`);
    assert.equal(await page.getByRole("menuitem", { name: /^Demo/ }).count(), 0, `no Demo with ${label}`);
    await page.keyboard.press("Escape");
  }

  // Expanded rail on a project page enters /all through the frame.
  await page.goto(`${base}/p/alpha`);
  await page.getByRole("button", { name: "Expandir a navegação", exact: true }).click();
  await frameTasks().waitFor();
  await frameTasks().click();
  await page.waitForURL((url) => url.pathname === "/all");

  // Narrow viewport (< 900px): the frame's top strip enters /all.
  await page.setViewportSize({ width: 700, height: 900 });
  await openHome([demo, alpha, beta]);
  await frameTasks().waitFor();
  await frameTasks().click();
  await page.waitForURL((url) => url.pathname === "/all");

  // The shell's own viewer-mode call reads no tracker; anything else must be a fixture.
  const shell = /\/api\/viewer-mode(\?|$)/;
  assert.deepEqual(
    unexpected.filter((url) => !shell.test(url)),
    [],
    "every tracker API request was answered from a fixture",
  );
  console.log(
    "PASS: /all is entered through the navigation frame (wide, expanded rail, narrow strip), Início's Ver todos, and the switcher (with no Demo, Sprints or Project picker)",
  );
} catch (error) {
  console.error({ url: page?.url(), body: page ? (await page.locator("body").innerText()).slice(0, 3000) : "" });
  throw error;
} finally {
  await browser.close();
}
