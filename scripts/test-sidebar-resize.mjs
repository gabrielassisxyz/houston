// The board's second column is resizable at 900px and wider, with no handle
// below it: the stored width survives a trip below 900px and back, and under
// 900px the column is a row above the board. The frame itself stays fixed
// (52px rail on the board area, 232px sidebar elsewhere) with no handle.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { capabilitiesBody, viewerModeBody, snapshotBody, allBeadsBody, sprintsBody, failUnknown } from "./lib/api-responders.mjs";

// Layout settles on its own schedule after a drag or a viewport change: wait for the state
// about to be asserted rather than a fixed delay. The assertion after it still reports what it
// saw if the state never comes.
async function until(check, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
}

const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, 'Set SCOTTY_TEST_URL to an isolated demo server');
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.on('pageerror', e => errors.push(e.message));
  const bead = (id, extra = {}) => ({ id, title: `Demo ${id}`, description: "", status: "open", priority: 2, issue_type: "task", assignee: "", labels: [], comments: [], dependencies: [], created_by: "reviewer", created_at: "2026-09-01T00:00:00Z", updated_at: "2026-09-01T00:00:00Z", ...extra });
  const beads = [bead("d-1")];
  await page.route('**/api/**', (route) => failUnknown(route));
  await page.route('**/api/viewer-mode', (route) => route.fulfill({ json: viewerModeBody({ readOnly: false }) }));
  await page.route('**/api/projects', (route) => route.fulfill({ json: { projects: [{ id: 'alpha', name: 'Alpha App', path: null, hasBeads: true }] } }));
  await page.route('**/api/p/alpha/**', async (route) => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (req.method() !== 'GET') return failUnknown(route);
    if (path.endsWith('/beads/stream')) return route.abort();
    if (path.endsWith('/beads')) return route.fulfill({ json: { beads: structuredClone(beads), meta: { kind: 'br', humanActor: 'reviewer', humanAllowlist: ['reviewer'], pollIntervalMs: 300000 } } });
    if (path.endsWith('/order')) return route.fulfill({ json: { orders: {} } });
    if (path.endsWith('/activity')) return route.fulfill({ json: { items: [] } });
    return failUnknown(route);
  });
  await page.route("**/api/capabilities", (route) => route.fulfill({ json: capabilitiesBody() }));
  await page.route("**/api/work/snapshot", (route) => route.fulfill({ json: snapshotBody() }));
  await page.route("**/api/all/beads", (route) => route.fulfill({ json: allBeadsBody({ beads: [], projects: [], failed: [] }) }));
  await page.route("**/api/sprints", (route) => route.fulfill({ json: sprintsBody() }));
  await page.route("**/api/all/beads/stream", (route) => route.abort());
  const frameAside = () => page.locator('aside[aria-label="Navegação principal"]:visible');
  const boardColumn = () => page.locator('aside[aria-label="Board navigation"]:visible');
  const frameWidth = async () => Math.round((await frameAside().boundingBox()).width);
  const columnWidth = async () => Math.round((await boardColumn().boundingBox()).width);
  const handles = () => page.getByRole('separator', { name: 'Resize sidebar' });

  await page.goto(`${base}/p/alpha`);
  await frameAside().waitFor();
  await boardColumn().waitFor();
  assert.equal(await frameWidth(), 52, 'rail is 52px on the board area');
  assert.equal(await handles().count(), 1, 'one resize handle on the board column at 1400px');
  const startWidth = await columnWidth();
  assert.ok(startWidth >= 180 && startWidth <= 400, `column starts at a sane width, saw ${startWidth}`);

  // Drag the handle wider and confirm the stored width sticks.
  const box = await handles().first().boundingBox();
  assert.ok(box, 'the handle has a box');
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 60, cy, { steps: 10 });
  await page.mouse.up();
  await until(async () => (await columnWidth()) >= startWidth + 40);
  const grown = await columnWidth();
  assert.ok(grown >= startWidth + 40, `dragging grows the column, saw ${startWidth} -> ${grown}`);
  const stored = await page.evaluate(() => window.localStorage.getItem("bmus.width.sidebar"));
  assert.ok(stored !== null && Number(stored) >= startWidth + 40, `the width is stored, saw ${stored}`);

  // Under 900px the column is a row above the board with no handle.
  await page.setViewportSize({ width: 899, height: 1000 });
  await until(async () => (await handles().count()) === 0);
  assert.equal(await handles().count(), 0, 'no resize handle below 900px');
  assert.equal(await boardColumn().count(), 0, 'no vertical column below 900px');
  const rowSwitcher = page.getByRole("button", { name: /^Select project, current project/ }).first();
  await rowSwitcher.waitFor();
  assert.ok((await rowSwitcher.boundingBox()).y < (await page.locator('[data-keyboard-bead-id]').first().boundingBox()).y, 'the row sits above the board');

  // Back at 1400px the stored width survives the trip below and back.
  await page.setViewportSize({ width: 1400, height: 1000 });
  await boardColumn().waitFor();
  await until(async () => (await handles().count()) === 1 && (await columnWidth()) === grown);
  assert.equal(await handles().count(), 1, 'the handle returns at 1400px');
  assert.equal(await columnWidth(), grown, `the stored width survives, saw ${await columnWidth()} expected ${grown}`);

  // The frame itself stays fixed with no handle of its own.
  await page.getByRole("button", { name: "Expandir a navegação", exact: true }).click();
  await page.getByRole("button", { name: "Recolher", exact: true }).waitFor();
  assert.equal(await frameWidth(), 232, 'expanded frame sidebar is 232px');
  assert.equal(await handles().count(), 1, 'still one handle: the column’s, not the frame’s');
  await page.goto(`${base}/sprints`);
  await frameAside().waitFor();
  assert.equal(await frameWidth(), 232, '232px sidebar off the board area');

  const unexpected = errors.filter((text) => !/404|Failed to load resource/i.test(text));
  assert.deepEqual(unexpected, [], `no console or page errors besides prefetch 404s, saw ${JSON.stringify(unexpected)}`);
  console.log('PASS: board column resizes at 900px+, survives below and back, row below 900px');
} finally { await browser.close(); }
