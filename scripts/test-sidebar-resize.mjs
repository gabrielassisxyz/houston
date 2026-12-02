import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { capabilitiesBody, snapshotBody, allBeadsBody, sprintsBody, failUnknown } from "./lib/api-responders.mjs";
// The frame replaces the resizable per-project sidebar with a fixed 232px
// sidebar and a 52px rail on the board area. There is no resize handle and
// no stored width: the widths are exact on every load.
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
  await page.route('**/api/viewer-mode', (route) => route.continue());
  await page.route('**/api/projects', (route) => route.fulfill({ json: { projects: [{ id: 'demo', name: 'Demo', path: null, hasBeads: true }] } }));
  await page.route('**/api/p/demo/**', async (route) => {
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
  const width = async () => Math.round((await frameAside().boundingBox()).width);

  await page.goto(`${base}/p/demo`);
  await frameAside().waitFor();
  assert.equal(await width(), 52, 'rail is 52px on the board area');
  assert.equal(await page.getByRole('separator', { name: 'Resize sidebar' }).count(), 0, 'no resize handle on the rail');
  await page.getByRole("button", { name: "Expandir a navegação", exact: true }).click();
  await page.getByRole("button", { name: "Recolher", exact: true }).waitFor();
  assert.equal(await width(), 232, 'expanded sidebar is 232px');
  assert.equal(await page.getByRole('separator', { name: 'Resize sidebar' }).count(), 0, 'no resize handle in the frame');
  await page.reload();
  await frameAside().waitFor();
  assert.equal(await width(), 52, 'a reload starts from the rail again');
  await page.goto(`${base}/sprints`);
  await frameAside().waitFor();
  assert.equal(await width(), 232, '232px sidebar off the board area');
  const unexpected = errors.filter((text) => !/404|Failed to load resource/i.test(text));
  assert.deepEqual(unexpected, [], `no console or page errors besides prefetch 404s, saw ${JSON.stringify(unexpected)}`);
  console.log('PASS: frame widths are fixed at 232px and 52px with no resize handle');
} finally { await browser.close(); }
