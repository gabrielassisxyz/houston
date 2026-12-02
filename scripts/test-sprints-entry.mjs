// Entry points to /sprints: the navigation frame (wide sidebar, expanded rail on the board area,
// and narrow strip) plus the link in the board's second column. The project switcher carries no
// Sprints item. Every /api/ response comes from fixtures through page.route, so the server's own
// checkout project is never opened, and requests are recorded before each click so entries fetch
// nothing beyond the current page's fixtures.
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

const registered = (id, name) => ({ id, name, path: `/fixture/${id}`, hasBeads: true });
const alpha = registered("alpha", "Alpha App");
const beta = registered("beta", "Beta Tools");

let projects = [alpha, beta];
const unexpected = [];
const dataFetches = [];

const browser = await chromium.launch();
let page;

async function installFixtures(context) {
  await context.route("**/api/**", (route) => {
    const request = route.request();
    unexpected.push(unexpectedError(request.method(), new URL(request.url()).pathname));
    return failUnknown(route);
  });
  await context.route("**/api/capabilities", (route) => route.fulfill({ json: capabilitiesBody() }));
  await context.route("**/api/projects", (route) => route.fulfill({ json: { projects } }));
  await context.route("**/api/p/*/**", (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.endsWith("/beads/stream")) return route.abort();
    if (pathname.endsWith("/beads")) {
      return route.fulfill({
        json: {
          beads: [],
          meta: { kind: "br", humanActor: "reviewer", humanAllowlist: ["reviewer"], pollIntervalMs: 300_000 },
        },
      });
    }
    return route.fulfill({ json: {} });
  });
  await context.route("**/api/all/beads/stream", (route) => {
    return route.fulfill({
      status: 200,
      headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
      body: "retry: 600000\n: connected\n\n",
    });
  });
  await context.route("**/api/all/beads", (route) => {
    dataFetches.push({ url: "/api/all/beads", from: new URL(page.url()).pathname });
    return route.fulfill({ json: allBeadsBody({ beads: [], projects: [] }) });
  });
  await context.route("**/api/sprints**", (route) => {
    dataFetches.push({ url: new URL(route.request().url()).pathname, from: new URL(page.url()).pathname });
    return route.fulfill({ json: sprintsBody({ sprints: [] }) });
  });
  await context.route("**/api/work/snapshot", (route) => route.fulfill({ json: snapshotBody() }));
  await context.route("**/api/viewer-mode", (route) => route.fulfill({ json: viewerModeBody() }));
}

const atSprints = (url) => url.pathname === "/sprints";
const frameNav = () => page.locator('nav[aria-label="Principal"]:visible');
const frameSprints = () => frameNav().getByRole("link", { name: "Sprints", exact: true });
const columnSprints = () =>
  page.locator('aside[aria-label="Board navigation"]:visible').getByRole("link", { name: "Sprints", exact: true });

const stray = () => [
  ...unexpected,
  ...dataFetches
    .filter((f) => f.from !== "/sprints" && f.from !== "/all" && !(f.url === "/api/all/beads" && f.from === "/"))
    .map((f) => `${f.url} from ${f.from}`),
];

try {
  const context = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  await installFixtures(context);

  // Desktop wide frame from /: Sprints entry leads to /sprints without fetching sprints ahead of time.
  await page.goto(`${base}/`);
  await frameSprints().waitFor();
  assert.equal(await frameSprints().getAttribute("href"), "/sprints");
  assert.deepEqual(stray(), [], "rendering / fetched nothing for the Sprints frame entry");
  await frameSprints().click();
  await page.waitForURL(atSprints);
  await page.getByTestId("sprints-strip-summary").waitFor();
  assert.equal(await frameSprints().getAttribute("aria-current"), "page", "frame marks Sprints active on /sprints");

  // Project board /p/alpha: switcher has no Sprints item; expanded rail and second column both lead to /sprints.
  dataFetches.length = 0;
  await page.goto(`${base}/p/alpha`);
  const trigger = page.getByRole("button", { name: /^Select project, current project/ }).first();
  await trigger.click();
  await page.getByRole("menuitem", { name: "All projects" }).first().waitFor();
  assert.equal(await page.getByRole("menuitem", { name: "Sprints", exact: true }).count(), 0, "switcher has no Sprints item");
  await page.keyboard.press("Escape");

  // Expand the collapsed board-area rail and enter /sprints through the frame.
  await page.getByRole("button", { name: "Expandir a navegação", exact: true }).click();
  await frameSprints().waitFor();
  assert.deepEqual(
    dataFetches.filter((f) => f.url.startsWith("/api/sprints")),
    [],
    "rendering /p/alpha, opening the switcher, and expanding the rail fetched no sprint data",
  );
  await frameSprints().click();
  await page.waitForURL(atSprints);
  await page.getByTestId("sprints-strip-summary").waitFor();

  // Board's second column on /p/alpha links to /sprints.
  await page.goto(`${base}/p/alpha`);
  await columnSprints().waitFor();
  await columnSprints().click();
  await page.waitForURL(atSprints);
  await page.getByTestId("sprints-strip-summary").waitFor();

  // /all: the second column links to /sprints as well.
  await page.goto(`${base}/all`);
  await columnSprints().waitFor();
  await columnSprints().click();
  await page.waitForURL(atSprints);
  await page.getByTestId("sprints-strip-summary").waitFor();

  // Narrow viewport (< 900px): the frame's top strip enters /sprints.
  dataFetches.length = 0;
  await page.setViewportSize({ width: 700, height: 900 });
  await page.goto(`${base}/`);
  await frameSprints().waitFor();
  assert.deepEqual(stray(), [], "rendering / on narrow viewport fetched no sprint data");
  await frameSprints().click();
  await page.waitForURL(atSprints);
  await page.getByTestId("sprints-strip-summary").waitFor();
  assert.equal(await frameSprints().getAttribute("aria-current"), "page", "narrow frame strip marks Sprints active");
  assert.deepEqual(unexpected, [], "no unexpected API requests");

  console.log("PASS: /sprints is entered through the navigation frame (wide, expanded rail, narrow strip) and the board's second column; switcher has no Sprints item");
} catch (error) {
  console.error({ url: page?.url(), body: page ? (await page.locator("body").innerText()).slice(0, 3000) : "" });
  throw error;
} finally {
  await browser.close();
}
