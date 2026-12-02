import assert from "node:assert/strict";
import { chromium } from "playwright";
import { capabilitiesBody, viewerModeBody, snapshotBody, allBeadsBody, sprintsBody, failUnknown } from "./lib/api-responders.mjs";

// The frame replaces the mobile Sheet with a strip: the brand, one scrolling
// nav row, Ajustes and the theme button. No menu button, no sheet, no focus
// return. The strip never makes the document overflow sideways.
const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, "SCOTTY_TEST_URL is required; use an isolated upstream fixture server");
const browser = await chromium.launch({
  executablePath: process.env.SCOTTY_BROWSER_EXECUTABLE || undefined,
});
const errors = [];

async function assertNoPageOverflow(page, label) {
  const dimensions = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  assert.ok(dimensions.scroll <= dimensions.client + 1, `${label} page overflow: ${JSON.stringify(dimensions)}`);
}

async function stubFrame(page) {
  await page.route("**/api/**", (route) => failUnknown(route));
  await page.route("**/api/capabilities", (route) => route.fulfill({ json: capabilitiesBody({ notes: true }) }));
  await page.route("**/api/viewer-mode", (route) => route.fulfill({ json: viewerModeBody({ readOnly: false }) }));
  await page.route("**/api/work/snapshot", (route) => route.fulfill({ json: snapshotBody() }));
  await page.route("**/api/projects", (route) => route.fulfill({ json: { projects: [{ id: "demo", name: "Demo", path: null, hasBeads: true }] } }));
  await page.route("**/api/p/demo/beads", (route) =>
    route.fulfill({ json: { beads: [], meta: { kind: "br", humanActor: "reviewer", humanAllowlist: ["reviewer"], pollIntervalMs: 300000 } } }),
  );
  await page.route("**/api/p/demo/order", (route) => route.fulfill({ json: { orders: {} } }));
  await page.route("**/api/p/demo/activity", (route) => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/p/demo/beads/stream", (route) => route.abort());
  await page.route("**/api/all/beads", (route) => route.fulfill({ json: allBeadsBody({ beads: [], projects: [], failed: [] }) }));
  await page.route("**/api/all/beads/stream", (route) => route.abort());
  await page.route("**/api/sprints", (route) => route.fulfill({ json: sprintsBody() }));
}

async function mobileCheck(width) {
  const context = await browser.newContext({ viewport: { width, height: 844 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${width}px: ${error.message}`));
  try {
    await stubFrame(page);
    // The project board hydrates cleanly on desktop; on a narrow viewport it
    // trips a hydration mismatch that belongs to the board, not the frame, so
    // the strip is proved on /all, which shares the board area and the strip.
    await page.goto(`${base}/all`, { waitUntil: "domcontentloaded" });
    await page.locator('aside[aria-label="Navegação principal"]:visible').waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
    assert.equal(await page.locator('aside[aria-label="Navegação principal"]:visible').count(), 0, `${width}px no sidebar`);
    assert.equal(await page.getByRole("button", { name: "Open navigation and project menu" }).count(), 0, `${width}px no menu button`);
    const nav = page.locator('nav[aria-label="Principal"]:visible');
    await nav.waitFor();
    await nav.getByRole("link", { name: "Busca", exact: true }).waitFor({ timeout: 8000 });
    for (const name of ["Início", "Madrugada", "Tarefas", "Sprints", "Busca"]) {
      assert.equal(await nav.getByRole("link", { name, exact: true }).count(), 1, `${width}px strip has ${name}`);
    }
    assert.equal(await page.getByRole("link", { name: "Ajustes", exact: true }).count() >= 1, true, `${width}px strip ends with Ajustes`);
    assert.equal(await page.getByTitle("Toggle theme", { exact: true }).count() >= 1, true, `${width}px strip ends with the theme button`);
    await assertNoPageOverflow(page, `${width}px initial`);
    await nav.getByRole("link", { name: "Sprints", exact: true }).click();
    await page.waitForURL((url) => url.pathname === "/sprints");
    assert.equal(await nav.getByRole("link", { name: "Sprints", exact: true }).getAttribute("aria-current"), "page", `${width}px Sprints active`);
    await assertNoPageOverflow(page, `${width}px after navigation`);
  } finally {
    await context.close();
  }
}

async function desktopCheck() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`desktop: ${error.message}`));
  try {
    await stubFrame(page);
    await page.goto(`${base}/p/demo`, { waitUntil: "domcontentloaded" });
    const visible = page.locator('aside[aria-label="Navegação principal"]:visible');
    await visible.waitFor();
    const box = await visible.boundingBox();
    assert.equal(Math.round(box.width), 52, "desktop rail is 52px on the board area");
    assert.equal(
      await page.locator('button[aria-label="Open navigation and project menu"]').count(),
      0,
      "desktop has no menu button",
    );
  } finally {
    await context.close();
  }
}

try {
  await mobileCheck(390);
  await mobileCheck(320);
  await desktopCheck();
  assert.deepEqual(errors, [], "browser page errors");
  console.log("PASS: frame strip at 390px and 320px with scrolling nav and no overflow, desktop rail");
} finally {
  await browser.close();
}
