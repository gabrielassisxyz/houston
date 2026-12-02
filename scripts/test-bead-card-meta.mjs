// Board cards and list rows set size: and sprint: labels apart before picking up to two
// ordinary labels, render points ("N pt"/"N pts" or "no size"), and render a non-interactive
// sprint tag that stays neutral until /api/sprints loads, resolves known sprint names, marks
// orphan sprint labels in the alert colour, collapses multiple sprint labels to "N sprints"
// with a tooltip, and hides when narrowed to that sprint via the sprint= facet.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import {
  capabilitiesBody,
  viewerModeBody,
  snapshotBody,
  allBeadsBody,
  sprintsBody,
  failUnknown,
} from "./lib/api-responders.mjs";

const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, "Set SCOTTY_TEST_URL to an isolated server started from the current build");

const T = "2026-09-01T00:00:00Z";
const S1 = "2026-11-16";
const S2 = "2026-11-23";
const ORPHAN = "1999-01-01";

const alpha = { id: "alpha", name: "Alpha App", kind: "br" };
const beta = { id: "beta", name: "Beta Tools", kind: "br" };
const PROJECTS = [alpha, beta];

function makeSprint(start, end, name, state) {
  return {
    id: start,
    name,
    start,
    end,
    capacity: 20,
    state,
    createdAt: T,
    startedAt: state === "planned" ? null : T,
    closedAt: null,
    planned: null,
    unreadableAtStart: [],
    summary: null,
    pending: [],
  };
}

const SPRINTS = [
  makeSprint(S1, "2026-11-22", "Sprint W48", "active"),
  makeSprint(S2, "2026-11-29", "Sprint W49", "planned"),
];

const own = (id, title, labels) => ({
  id,
  title,
  description: "",
  status: "open",
  priority: 2,
  issue_type: "task",
  assignee: "reviewer",
  labels,
  comments: [],
  dependencies: [],
  created_by: "reviewer",
  created_at: T,
  updated_at: T,
});

const ALPHA_BEADS = [
  own("meta-first", "Metadata labels first", ["size:L", `sprint:${S1}`, "frontend", "urgent", "extra"]),
  own("meta-last", "Metadata labels last", ["backend", "api", "extra", "size:S", `sprint:${S2}`]),
  own("orphan-unsized", "Orphan sprint unsized", [`sprint:${ORPHAN}`, "ops"]),
  own("two-sprints", "Two sprint labels", [`sprint:${S1}`, `sprint:${S2}`, "size:XL", "docs"]),
  own("no-sprint-sized", "Sized without sprint", ["size:M", "cleanup"]),
  own("plain-unsized", "No sprint no size", []),
];

const BETA_BEADS = [
  own("beta-known", "Beta in sprint", [`sprint:${S1}`, "size:M", "infra"]),
];

const merged = (project, bead) => ({
  ...structuredClone(bead),
  id: `${project.id}:${bead.id}`,
  local_id: bead.id,
  project: { id: project.id, name: project.name },
});

const ALL_BEADS = [
  ...ALPHA_BEADS.map((b) => merged(alpha, b)),
  ...BETA_BEADS.map((b) => merged(beta, b)),
];

const browser = await chromium.launch();
let page;
let step = "start";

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

async function openScenario(url, { holdSprints = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));

  let releaseSprints = () => {};
  const sprintsGate = holdSprints
    ? new Promise((resolve) => {
        releaseSprints = resolve;
      })
    : Promise.resolve();

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const method = request.method();
    const pathname = new URL(request.url()).pathname;
    if (method !== "GET") return failUnknown(route);
    if (pathname === "/api/capabilities") return route.fulfill({ json: capabilitiesBody() });
    if (pathname === "/api/work/snapshot") return route.fulfill({ json: snapshotBody() });
    if (pathname === "/api/viewer-mode") return route.fulfill({ json: viewerModeBody({ readOnly: false }) });
    if (pathname === "/api/projects") {
      return route.fulfill({
        json: { projects: PROJECTS.map((p) => ({ id: p.id, name: p.name, path: null, hasBeads: true })) },
      });
    }
    if (pathname === "/api/all/beads") {
      return route.fulfill({
        json: allBeadsBody({
          beads: ALL_BEADS,
          projects: [
            { ...alpha, count: ALPHA_BEADS.length },
            { ...beta, count: BETA_BEADS.length },
          ],
          failed: [],
        }),
      });
    }
    if (pathname === "/api/p/alpha/beads") {
      return route.fulfill({
        json: {
          beads: structuredClone(ALPHA_BEADS),
          meta: { kind: "br", humanActor: "reviewer", humanAllowlist: ["reviewer"], pollIntervalMs: 300_000 },
        },
      });
    }
    if (pathname === "/api/sprints") {
      await sprintsGate;
      return route.fulfill({ json: sprintsBody({ sprints: SPRINTS }) });
    }
    if (pathname.endsWith("/beads/stream")) return route.abort();
    if (pathname.endsWith("/order")) return route.fulfill({ json: { orders: {} } });
    if (pathname.endsWith("/activity")) return route.fulfill({ json: { items: [] } });
    return failUnknown(route);
  });

  await page.goto(`${base}${url}`);
  return { context, releaseSprints, errors };
}

const item = (id) => page.locator(`[data-keyboard-bead-id="${id}"]`);
const pointsOfItem = (id) => item(id).getByTestId("bead-points");
const sprintTagOf = (id) => item(id).getByTestId("bead-sprint-tag");
const labelsOfItem = async (id) =>
  (await item(id).getByTestId("bead-label").allInnerTexts()).map((s) => s.trim());

async function tokenColor(cssVar) {
  return page.evaluate((v) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${v})`;
    document.body.appendChild(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, cssVar);
}

async function colorOf(locator) {
  return locator.evaluate((el) => getComputedStyle(el).color);
}

async function assertNotControl(locator, desc) {
  const info = await locator.evaluate((el) => ({
    tag: el.tagName,
    role: el.getAttribute("role"),
    tabIndex: el.getAttribute("tabindex"),
    insideInteractive: el.closest("button, a, input, select, textarea") !== null,
  }));
  assert.equal(info.tag, "SPAN", `${desc}: sprint tag is a span`);
  assert.equal(info.role, null, `${desc}: sprint tag has no interactive role`);
  assert.equal(info.tabIndex, null, `${desc}: sprint tag is not tabbable`);
  assert.equal(info.insideInteractive, false, `${desc}: sprint tag is not inside a button or link`);
}

async function assertFullSet(prefix) {
  const alertColor = await tokenColor("--alert");
  const neutralColor = await tokenColor("--text-3");

  // 1. Metadata labels first: size:L + sprint:S1 never take the two ordinary label slots.
  assert.equal((await pointsOfItem(`${prefix}meta-first`).innerText()).trim(), "3 pts", "meta-first shows 3 pts");
  assert.deepEqual(await labelsOfItem(`${prefix}meta-first`), ["frontend", "urgent"], "meta-first shows only its ordinary labels");
  await eventually(
    async () => (await sprintTagOf(`${prefix}meta-first`).innerText()).trim() === "Sprint W48",
    "meta-first resolves known sprint name",
  );
  await assertNotControl(sprintTagOf(`${prefix}meta-first`), `${prefix}meta-first`);
  assert.notEqual(await colorOf(sprintTagOf(`${prefix}meta-first`)), alertColor, "known sprint is not alert coloured");

  // 2. Metadata labels last: size:S + sprint:S2 still parsed and excluded from ordinary labels.
  assert.equal((await pointsOfItem(`${prefix}meta-last`).innerText()).trim(), "1 pt", "meta-last shows 1 pt");
  assert.deepEqual(await labelsOfItem(`${prefix}meta-last`), ["backend", "api"], "meta-last shows only its ordinary labels");
  assert.equal((await sprintTagOf(`${prefix}meta-last`).innerText()).trim(), "Sprint W49", "meta-last names its known sprint");
  await assertNotControl(sprintTagOf(`${prefix}meta-last`), `${prefix}meta-last`);

  // 3. Orphan sprint label + unsized: shows "no size", raw label in alert colour, and excludes sprint: from labels.
  assert.equal((await pointsOfItem(`${prefix}orphan-unsized`).innerText()).trim(), "no size", "orphan-unsized shows no size");
  assert.deepEqual(await labelsOfItem(`${prefix}orphan-unsized`), ["ops"], "orphan-unsized shows only its ordinary labels");
  const orphanTag = sprintTagOf(`${prefix}orphan-unsized`);
  assert.equal((await orphanTag.innerText()).trim(), `sprint:${ORPHAN}`, "orphan tag shows the raw label");
  assert.equal(await colorOf(orphanTag), alertColor, "orphan sprint tag uses --alert colour");
  assert.notEqual(alertColor, neutralColor, "--alert differs from neutral --text-3");
  await assertNotControl(orphanTag, `${prefix}orphan-unsized`);

  // 4. Two sprint labels + size:XL: shows "5 pts", "2 sprints" with tooltip, and excludes metadata labels.
  assert.equal((await pointsOfItem(`${prefix}two-sprints`).innerText()).trim(), "5 pts", "two-sprints shows 5 pts");
  assert.deepEqual(await labelsOfItem(`${prefix}two-sprints`), ["docs"], "two-sprints shows only its ordinary labels");
  const multiTag = sprintTagOf(`${prefix}two-sprints`);
  assert.equal((await multiTag.innerText()).trim(), "2 sprints", "two sprint labels read as 2 sprints");
  assert.equal(await multiTag.getAttribute("title"), `sprint:${S1}, sprint:${S2}`, "the 2 sprints tooltip lists both labels");
  await assertNotControl(multiTag, `${prefix}two-sprints`);

  // 5. Sized bead with no sprint label: shows "2 pts" and no sprint tag.
  assert.equal((await pointsOfItem(`${prefix}no-sprint-sized`).innerText()).trim(), "2 pts", "no-sprint-sized shows 2 pts");
  assert.deepEqual(await labelsOfItem(`${prefix}no-sprint-sized`), ["cleanup"], "no-sprint-sized shows only its ordinary labels");
  assert.equal(await sprintTagOf(`${prefix}no-sprint-sized`).count(), 0, "no sprint label means no sprint tag");

  // 6. Unsized bead with no labels: shows "no size" and no sprint tag.
  assert.equal((await pointsOfItem(`${prefix}plain-unsized`).innerText()).trim(), "no size", "plain-unsized shows no size");
  assert.deepEqual(await labelsOfItem(`${prefix}plain-unsized`), [], "plain-unsized shows only its ordinary labels");
  assert.equal(await sprintTagOf(`${prefix}plain-unsized`).count(), 0, "plain bead has no sprint tag");
}

try {
  step = "Board (/all): sprint tags stay neutral while /api/sprints is pending, then resolve";
  let s = await openScenario("/all", { holdSprints: true });
  await item("alpha:meta-first").waitFor();

  const alertColor = await tokenColor("--alert");
  const neutralColor = await tokenColor("--text-3");
  const brandColor = await tokenColor("--brand");

  // Pending state before /api/sprints responds: neutral colour, never alert or brand.
  assert.equal(await sprintTagOf("alpha:meta-first").getAttribute("data-sprint-state"), "pending", "alpha:meta-first tag waits for the sprints list");
  assert.equal(await colorOf(sprintTagOf("alpha:meta-first")), neutralColor, "known sprint is neutral while loading");
  assert.notEqual(await colorOf(sprintTagOf("alpha:meta-first")), brandColor, "not brand colour before sprints load");

  assert.equal(await sprintTagOf("alpha:orphan-unsized").getAttribute("data-sprint-state"), "pending", "alpha:orphan-unsized tag waits for the sprints list");
  assert.equal(await colorOf(sprintTagOf("alpha:orphan-unsized")), neutralColor, "orphan sprint is neutral while loading");
  assert.notEqual(await colorOf(sprintTagOf("alpha:orphan-unsized")), alertColor, "not alert colour before sprints load");

  // Release /api/sprints and verify all six card shapes.
  s.releaseSprints();
  await assertFullSet("alpha:");

  step = "Board (/all): narrowing to a sprint hides its tag while keeping multi-sprint tag";
  await page.getByTestId("sprint-menu-trigger").click();
  await page.locator(`[data-testid="sprint-menu"][data-open] [data-sprint-value="${S1}"]`).click();
  await eventually(
    async () => (await item("alpha:meta-last").count()) === 0,
    "board narrowed to Sprint W48",
  );
  assert.equal(await sprintTagOf("alpha:meta-first").count(), 0, "Board hides sprint tag when narrowed to that sprint");
  assert.equal((await pointsOfItem("alpha:meta-first").innerText()).trim(), "3 pts", "alpha:meta-first shows 3 pts");
  assert.deepEqual(await labelsOfItem("alpha:meta-first"), ["frontend", "urgent"], "alpha:meta-first shows only its ordinary labels");
  assert.equal(await sprintTagOf("beta:beta-known").count(), 0, "second project card also hides matching sprint tag");
  assert.equal(
    (await sprintTagOf("alpha:two-sprints").innerText()).trim(),
    "2 sprints",
    "bead with two sprint labels keeps its multi-sprint tag when narrowed to one",
  );

  step = "List (/all?view=list): narrowed hides single sprint tag, clearing shows all six row kinds";
  await page.locator("aside nav").getByRole("button", { name: /^List/ }).click();
  await page.getByRole("heading", { name: "List", exact: true }).waitFor();
  await item("alpha:meta-first").waitFor();
  assert.equal(await sprintTagOf("alpha:meta-first").count(), 0, "List hides sprint tag when narrowed to that sprint");
  assert.equal((await pointsOfItem("alpha:meta-first").innerText()).trim(), "3 pts", "alpha:meta-first shows 3 pts");
  assert.deepEqual(await labelsOfItem("alpha:meta-first"), ["frontend", "urgent"], "alpha:meta-first shows only its ordinary labels");
  assert.equal((await sprintTagOf("alpha:two-sprints").innerText()).trim(), "2 sprints", "List keeps the 2 sprints tag when narrowed to one");

  await page.getByTitle("Clear all filters", { exact: true }).click();
  await item("alpha:meta-last").waitFor();
  await assertFullSet("alpha:");
  assert.deepEqual(s.errors, [], "no page errors on /all");
  await s.context.close();

  step = "List (/all?view=list): fresh load keeps sprint tags neutral until /api/sprints resolves";
  s = await openScenario("/all?view=list", { holdSprints: true });
  await item("alpha:orphan-unsized").waitFor();
  assert.equal(await sprintTagOf("alpha:orphan-unsized").getAttribute("data-sprint-state"), "pending", "alpha:orphan-unsized tag waits for the sprints list");
  assert.equal(await colorOf(sprintTagOf("alpha:orphan-unsized")), await tokenColor("--text-3"), "List orphan stays neutral while loading");
  s.releaseSprints();
  await assertFullSet("alpha:");
  assert.deepEqual(s.errors, [], "no page errors on /all?view=list");
  await s.context.close();

  step = "Single-project Board and List (/p/alpha): same card and row rendering and sprint hiding";
  s = await openScenario("/p/alpha");
  await item("meta-first").waitFor();
  await assertFullSet("");
  await page.getByTestId("sprint-menu-trigger").click();
  await page.locator(`[data-testid="sprint-menu"][data-open] [data-sprint-value="${S1}"]`).click();
  await eventually(
    async () => (await item("meta-last").count()) === 0,
    "project board narrowed to Sprint W48",
  );
  assert.equal(await sprintTagOf("meta-first").count(), 0, "project board hides sprint tag when narrowed");
  await page.locator("aside nav").getByRole("button", { name: /^List/ }).click();
  await page.getByRole("heading", { name: "List", exact: true }).waitFor();
  await item("meta-first").waitFor();
  assert.equal(await sprintTagOf("meta-first").count(), 0, "project list hides sprint tag when narrowed");
  assert.deepEqual(s.errors, [], "no page errors on /p/alpha");
  await s.context.close();

  console.log("PASS bead card and list row meta: points, label separation (first/last), known/orphan/multi sprint tags, neutral loading state, hidden when narrowed");
} catch (error) {
  console.error(`FAIL at step "${step}": ${error.stack ?? error}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
