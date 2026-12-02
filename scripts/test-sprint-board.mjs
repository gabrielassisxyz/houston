// The sprint facet and sprint menu on both boards (/all and /p/<id>), covering planned, active,
// and closed sprints, "No sprint" (excluding orphan sprint labels), AND-ing with a second filter
// without changing sprint totals, failed projects turning live figures into minimums while leaving
// closed summaries intact, lazy loading on a project page, Labels menu hiding sprint: labels,
// dragging on a sprint board, and read-only viewer mode.
// Every /api/ response comes from fixtures through page.route, which also records each request.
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
const alpha = { id: "alpha", name: "Alpha App", kind: "br" };
const beta = { id: "beta", name: "Beta Tools", kind: "br" };
const PROJECTS = [alpha, beta];

const ACTIVE_ID = "2026-11-16";
const PLAN_ID = "2026-11-23";
const CLOSING_ID = "2026-11-09";
const CLOSED_ID = "2026-10-05";

const ref = (project, id, title, size, points) => ({
  projectId: project.id,
  projectName: project.name,
  id,
  title,
  size,
  points,
});

function sprint(start, end, name, state, extra = {}) {
  return {
    id: start,
    name,
    start,
    end,
    capacity: 20,
    state,
    createdAt: T,
    startedAt: state === "planned" ? null : T,
    closedAt: state === "closed" ? T : null,
    planned: null,
    unreadableAtStart: [],
    summary: null,
    pending: [],
    ...extra,
  };
}

const SPRINTS = [
  sprint(ACTIVE_ID, "2026-11-22", "Running", "active"),
  sprint(PLAN_ID, "2026-11-29", "Plan A", "planned"),
  sprint(CLOSING_ID, "2026-11-15", "Wrapping", "closing"),
  sprint(CLOSED_ID, "2026-10-11", "Old one", "closed", {
    summary: {
      plannedCount: 3,
      plannedPoints: 7,
      done: [ref(alpha, "old-1", "Closed done", "L", 3), ref(beta, "old-2", "Closed done 2", "S", 1)],
      spillover: [ref(alpha, "old-3", "Spilled", "L", 3)],
      added: [],
      removed: [],
      unreadable: [],
    },
  }),
];

const own = (id, title, extra = {}) => ({
  id,
  title,
  description: "",
  status: "open",
  priority: 2,
  issue_type: "task",
  assignee: "",
  labels: [],
  comments: [],
  dependencies: [],
  created_by: "reviewer",
  created_at: T,
  updated_at: T,
  ...extra,
});

// Active sprint (2026-11-16): alpha:a-run-done (3 pts closed) + beta:b-run-open (2 pts open, label keep) => 3 of 5 pts.
// Planned sprint (2026-11-23): alpha:a-plan-1 (2 pts open) + alpha:a-plan-done (3 pts closed) + beta:b-plan-1 (unsized open) => 5 pts.
// Closed sprint (2026-10-05): live bead alpha:a-closed (5 pts closed), stored summary says 4 of 7 pts.
// Planning pool (isOpenWork: open, not archived, not epic, zero sprint: labels):
//   alpha:a-free (open, size:XL), beta:b-free (open, bug) => 2 beads.
// Excluded from pool and sprint=none:
//   alpha:a-orphan (open, sprint:1999-01-01), alpha:a-arch (open, archived), alpha:e-1 (epic), beta:b-closed-free (closed).
const seed = () => ({
  alpha: [
    own("a-run-done", "Alpha active done", { labels: [`sprint:${ACTIVE_ID}`, "size:L"], status: "closed", closed_at: T }),
    own("a-plan-1", "Alpha planned open", { labels: [`sprint:${PLAN_ID}`, "size:M", "keep"] }),
    own("a-plan-done", "Alpha planned closed", { labels: [`sprint:${PLAN_ID}`, "size:L"], status: "closed", closed_at: T }),
    own("a-closed", "Alpha closed sprint", { labels: [`sprint:${CLOSED_ID}`, "size:XL"], status: "closed", closed_at: T }),
    own("a-free", "Alpha outside", { labels: ["size:XL", "keep"] }),
    own("a-orphan", "Alpha orphan sprint", { labels: ["sprint:1999-01-01"] }),
    own("a-arch", "Alpha archived", { labels: ["archived"] }),
    own("e-1", "Alpha epic", { issue_type: "epic" }),
  ],
  beta: [
    own("b-run-open", "Beta active open", { labels: [`sprint:${ACTIVE_ID}`, "size:M", "keep"], issue_type: "bug" }),
    own("b-plan-1", "Beta planned open", { labels: [`sprint:${PLAN_ID}`] }),
    own("b-free", "Beta outside", { issue_type: "bug" }),
    own("b-closed-free", "Beta closed outside", { status: "closed", closed_at: T }),
  ],
});

const merged = (project, bead) => ({
  ...structuredClone(bead),
  id: `${project.id}:${bead.id}`,
  local_id: bead.id,
  project: { id: project.id, name: project.name },
});

const browser = await chromium.launch();
let page;
let state;
let step = "start";

async function openScenario(url, { readOnly = false, failed = [] } = {}) {
  const context = await browser.newContext({ viewport: { width: 1900, height: 1000 } });
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  state = {
    beads: seed(),
    requests: [],
    writes: [],
    sprintReads: 0,
    allBeadsReads: 0,
    viewerAnswers: 0,
  };
  const s = state;
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const method = request.method();
    const pathname = new URL(request.url()).pathname;
    s.requests.push({ method, path: pathname });
    const status = pathname.match(/^\/api\/p\/([^/]+)\/beads\/([^/]+)\/status$/);
    if (method === "POST" && status) {
      const body = JSON.parse(request.postData() ?? "{}");
      s.writes.push({ projectId: status[1], own: status[2], body });
      const bead = s.beads[status[1]].find((b) => b.id === status[2]);
      bead.status = body.status;
      return route.fulfill({ json: structuredClone(bead) });
    }
    if (method !== "GET") return failUnknown(route);
    if (pathname === "/api/viewer-mode") {
      s.viewerAnswers += 1;
      return route.fulfill({ json: viewerModeBody({ readOnly }) });
    }
    if (pathname === "/api/projects") {
      return route.fulfill({
        json: { projects: PROJECTS.map((p) => ({ id: p.id, name: p.name, path: null, hasBeads: true })) },
      });
    }
    if (pathname === "/api/sprints") {
      s.sprintReads += 1;
      return route.fulfill({ json: sprintsBody({ sprints: SPRINTS }) });
    }
    if (pathname === "/api/all/beads") {
      s.allBeadsReads += 1;
      return route.fulfill({
        json: allBeadsBody({
          beads: PROJECTS.flatMap((p) => s.beads[p.id].map((b) => merged(p, b))),
          projects: PROJECTS.map((p) => ({ ...p, count: s.beads[p.id].length })),
          failed,
          readOnly,
        }),
      });
    }
    const projBeads = pathname.match(/^\/api\/p\/([^/]+)\/beads$/);
    if (projBeads && s.beads[projBeads[1]]) {
      const p = PROJECTS.find((x) => x.id === projBeads[1]);
      return route.fulfill({
        json: {
          beads: structuredClone(s.beads[projBeads[1]]),
          meta: {
            kind: p.kind,
            humanActor: "reviewer",
            humanAllowlist: ["reviewer"],
            pollIntervalMs: 300_000,
          },
        },
      });
    }
    if (pathname === "/api/work/snapshot") return route.fulfill({ json: snapshotBody() });
    if (pathname === "/api/capabilities") return route.fulfill({ json: capabilitiesBody() });
    if (pathname.endsWith("/beads/stream")) return route.abort();
    if (pathname.endsWith("/order")) return route.fulfill({ json: { orders: {} } });
    if (pathname.endsWith("/activity")) return route.fulfill({ json: { items: [] } });
    return failUnknown(route);
  });
  await page.goto(`${base}${url}`);
  return context;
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
const cardIds = async () =>
  (await page.locator("[data-keyboard-bead-id]").evaluateAll((els) => els.map((el) => el.getAttribute("data-keyboard-bead-id")))).sort();
const expectCards = (expected) =>
  eventually(
    async () => JSON.stringify(await cardIds()) === JSON.stringify([...expected].sort()),
    `cards are ${JSON.stringify([...expected].sort())}`,
  );
const columnOf = (id) => card(id).evaluate((el) => el.closest("section")?.querySelector("span.font-semibold")?.textContent);
const trigger = () => page.getByTestId("sprint-menu-trigger");
const menu = () => page.locator('[data-testid="sprint-menu"][data-open]');
const option = (val) => menu().locator(`[data-sprint-value="${val}"]`);
const closeMenu = async () => {
  await page.keyboard.press("Escape");
  await page.getByTestId("sprint-menu").waitFor({ state: "hidden" });
};
const optText = async (val) => (await option(val).innerText()).replace(/\s+/g, " ").trim();
const boardSub = () => page.getByTestId("board-subtitle");
const listSub = () => page.getByTestId("list-subtitle");
const boardLink = (name) => page.getByRole("link", { name: `Open ${name} on the board`, exact: true });
const viewButton = (name) => page.locator("aside nav").getByRole("button", { name: new RegExp(`^${name}`) });
const params = () => new URL(page.url()).searchParams;

async function centerOf(locator) {
  let last = null;
  for (let i = 0; i < 30; i++) {
    const box = await locator.boundingBox();
    if (box && last && Math.abs(box.x - last.x) < 0.5 && Math.abs(box.y - last.y) < 0.5) {
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }
    last = box;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  assert.fail(`${step}: drag element settled`);
}

async function dropPoint(name) {
  const point = await page.evaluate((columnName) => {
    for (const section of document.querySelectorAll("section")) {
      if (section.querySelector("span.font-semibold")?.textContent !== columnName) continue;
      const zone = section.children[1].getBoundingClientRect();
      return { x: zone.x + zone.width / 2, y: zone.y + zone.height - 40 };
    }
    return null;
  }, name);
  assert.ok(point, `${step}: the ${name} column is on the board`);
  return point;
}

async function dragTo(id, point) {
  const from = await centerOf(card(id));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 8, { steps: 2 });
  await eventually(
    async () => (await card(id).evaluate((el) => getComputedStyle(el).opacity)) === "0.4",
    `${id} is being dragged`,
  );
  await page.mouse.move(point.x, point.y, { steps: 12 });
  await eventually(
    async () =>
      (await page.evaluate(() => {
        for (const section of document.querySelectorAll("section")) {
          if (section.querySelector("span.font-semibold")?.textContent === "In Progress") {
            return section.querySelector('[class*="outline-dashed"]') !== null;
          }
        }
        return false;
      })),
    "pointer reached target column",
  );
  await page.mouse.up();
}

try {
  step = "sprint links in /sprints use sprint= facet";
  let context = await openScenario("/sprints", { readOnly: true });
  await page.getByTestId("sprint-row").first().waitFor();
  for (const s of SPRINTS) {
    const expectedLabel = s.state === "active" || s.state === "closing" ? "Open board" : "Board";
    assert.equal(await boardLink(s.name).innerText(), expectedLabel, `${s.name} link label`);
    assert.equal(await boardLink(s.name).getAttribute("href"), `/all?sprint=${s.id}&done=all`, `${s.name} link href`);
  }
  await context.close();

  step = "all-projects board: default subtitle, no SprintBoardBar, no sprint fetch on mount";
  context = await openScenario("/all");
  await card("alpha:a-free").waitFor();
  assert.equal(await page.getByTestId("sprint-board-bar").count(), 0, "SprintBoardBar is gone");
  assert.match(await boardSub().innerText(), /live from every project/, "default subtitle kept when no sprint chosen");
  assert.equal(await trigger().innerText(), "Sprint");
  // Cards name their sprint (hou-0cn.26), so the board may read the sprints list once on mount,
  // shared by every card; never once per card.
  assert.ok(state.sprintReads <= 1, `the board reads the sprints list at most once on mount, saw ${state.sprintReads}`);

  // Search box sits immediately before the Sprint trigger.
  const positions = await page.evaluate(() => {
    const s = document.querySelector("input[data-search]")?.getBoundingClientRect();
    const t = document.querySelector('[data-testid="sprint-menu-trigger"]')?.getBoundingClientRect();
    return s && t ? { searchRight: s.right, triggerLeft: t.left } : null;
  });
  assert.ok(positions && positions.triggerLeft >= positions.searchRight, "Sprint trigger sits after the search box");

  step = "Labels menu hides sprint: labels and keeps size: labels";
  await page.getByRole("button", { name: /^Labels/ }).click();
  const labelItems = await page.locator('[data-slot="dropdown-menu-checkbox-item"]').allInnerTexts();
  assert.ok(labelItems.includes("keep"), "ordinary labels remain in Labels menu");
  assert.ok(labelItems.includes("size:M"), "size: labels remain in Labels menu");
  assert.equal(
    labelItems.filter((l) => l.startsWith("sprint:")).length,
    0,
    `Labels menu offers no sprint: label, saw ${JSON.stringify(labelItems)}`,
  );
  await page.keyboard.press("Escape");

  step = "Sprint menu items, points, pool count, and footer links";
  await trigger().click();
  await menu().waitFor();
  await eventually(async () => (await optText(ACTIVE_ID)).includes("3 of 5 pts"), "active sprint shows done of committed pts");
  assert.match(await optText(ACTIVE_ID), /Running · ends Nov 22 3 of 5 pts/);
  assert.match(await optText(PLAN_ID), /Plan A · starts Nov 23 5 pts/);
  assert.match(await optText("none"), /No sprint 2/, "No sprint shows planning pool count (2 open non-sprint non-archived non-epic beads)");
  assert.equal(await option(CLOSED_ID).count(), 0, "closed sprint is not listed when not chosen");
  assert.equal(await menu().getByRole("link", { name: "Manage sprints →", exact: true }).getAttribute("href"), "/sprints");
  assert.ok(
    (await menu().getByRole("link", { name: /^Plan / }).getAttribute("href"))?.startsWith("/sprints/"),
    "Plan <sprint> link points to sprint page",
  );
  // With no sprint chosen, Plan goes to the active sprint, never to one that is closing.
  assert.equal((await menu().getByRole("link", { name: /^Plan / }).innerText()).trim(), "Plan Running", "Plan targets the active sprint");

  step = "picking active sprint widens Done in one Back-able entry, narrows Board and List";
  await option(ACTIVE_ID).click();
  await expectCards(["alpha:a-run-done", "beta:b-run-open"]);
  assert.equal(params().get("sprint"), ACTIVE_ID);
  assert.equal(params().get("done"), "all");
  assert.equal(await trigger().innerText(), "Running");
  assert.equal(await columnOf("alpha:a-run-done"), "Done");
  assert.match(await boardSub().innerText(), /2 beads · ends Nov 22 · 3 of 5 pts/);

  // One Back undoes both sprint= and done=all.
  await page.goBack();
  await card("alpha:a-free").waitFor();
  assert.equal(params().get("sprint"), null, "one Back removes sprint=");
  assert.equal(params().get("done"), null, "one Back restores Done window");
  await page.goForward();
  await expectCards(["alpha:a-run-done", "beta:b-run-open"]);

  step = "second filter narrows Board and List by AND while keeping sprint totals unchanged";
  await page.getByRole("button", { name: /^Labels/ }).click();
  await page.locator('[data-slot="dropdown-menu-checkbox-item"]', { hasText: "keep" }).click();
  await page.keyboard.press("Escape");
  await expectCards(["beta:b-run-open"]);
  assert.match(await boardSub().innerText(), /1 beads · ends Nov 22 · 3 of 5 pts/, "subtitle keeps whole-sprint points under second filter");
  await trigger().click();
  await menu().waitFor();
  assert.match(await optText(ACTIVE_ID), /3 of 5 pts/, "menu active sprint points unchanged by second filter");
  assert.match(await optText(PLAN_ID), /5 pts/, "menu planned sprint points unchanged by second filter");
  assert.match(await optText("none"), /No sprint 2/, "menu No sprint pool count unchanged by second filter");
  await closeMenu();

  await viewButton("List").click();
  await page.waitForURL((u) => u.searchParams.get("view") === "list");
  await expectCards(["beta:b-run-open"]);
  assert.match(await listSub().innerText(), /1 beads · ends Nov 22 · 3 of 5 pts/, "List narrows by AND and keeps sprint points");

  step = "planned sprint on Board and Plan <sprint> footer targets selected sprint";
  await viewButton("Board").click();
  await page.getByTitle("Clear all filters", { exact: true }).click();
  assert.equal(params().get("sprint"), null);
  assert.equal(params().get("done"), "all", "Clear all leaves Done period where it is");
  await trigger().click();
  await menu().waitFor();
  await option(PLAN_ID).click();
  await page.getByTestId("sprint-menu").waitFor({ state: "hidden" });
  await expectCards(["alpha:a-plan-1", "alpha:a-plan-done", "beta:b-plan-1"]);
  assert.equal(await trigger().innerText(), "Plan A");
  assert.match(await boardSub().innerText(), /3 beads · starts Nov 23 · 5 pts/);
  await trigger().click();
  await menu().waitFor();
  assert.equal(
    await menu().getByRole("link", { name: "Plan Plan A", exact: true }).getAttribute("href"),
    `/sprints/${PLAN_ID}`,
  );
  await closeMenu();

  step = "drag on sprint board writes status to bead's own project";
  await eventually(() => state.viewerAnswers > 0, "viewer mode answered");
  await page.getByRole("button", { name: /^New/ }).first().waitFor();
  await dragTo("alpha:a-plan-1", await dropPoint("In Progress"));
  await eventually(() => state.writes.length === 1, "drop wrote status");
  assert.deepEqual(state.writes, [{ projectId: "alpha", own: "a-plan-1", body: { status: "in_progress" } }]);
  await eventually(async () => (await columnOf("alpha:a-plan-1")) === "In Progress", "card moved to In Progress");

  step = "No sprint excludes orphan sprint label on Board and List";
  await trigger().click();
  await option("none").click();
  await expectCards(["alpha:a-free", "beta:b-free", "beta:b-closed-free"]);
  assert.equal(await card("alpha:a-orphan").count(), 0, "sprint=none leaves out bead with orphan sprint label");
  assert.equal(params().get("sprint"), "none");
  assert.equal(params().get("done"), "all", "No sprint leaves Done period untouched");
  assert.match(await boardSub().innerText(), /3 beads · no sprint/);
  await viewButton("List").click();
  await expectCards(["alpha:a-free", "beta:b-free", "beta:b-closed-free"]);
  assert.equal(await card("alpha:a-orphan").count(), 0, "List sprint=none leaves out orphan too");
  await context.close();

  step = "closed sprint from link appears as one more row with stored summary and can be cleared";
  context = await openScenario(`/all?sprint=${CLOSED_ID}&done=all`);
  await expectCards(["alpha:a-closed"]);
  await eventually(async () => (await trigger().innerText()) === "Old one", "trigger shows closed sprint name");
  assert.match(await boardSub().innerText(), /1 beads · closed · 4 of 7 pts/, "closed sprint uses stored summary, not live 5 pts");
  await trigger().click();
  await menu().waitFor();
  assert.match(await optText(CLOSED_ID), /Old one · closed Oct 11 4 of 7 pts/, "closed sprint appears as a row with stored summary");
  await option("any").click();
  assert.equal(params().get("sprint"), null, "Any sprint clears closed sprint");
  assert.equal(params().get("done"), "all", "Any sprint leaves Done period where it is");
  await context.close();

  step = "single-project board: lazy loading, whole-sprint totals, and project-scoped cards";
  context = await openScenario("/p/alpha");
  await card("a-free").waitFor();
  assert.match(await boardSub().innerText(), /live from br/, "project board keeps default subtitle when no sprint chosen");
  assert.ok(state.sprintReads <= 1, `project board reads the sprints list at most once on mount, saw ${state.sprintReads}`);
  assert.equal(state.allBeadsReads, 0, "project board does not ask for /api/all/beads on mount");
  await trigger().click();
  await menu().waitFor();
  await eventually(() => state.sprintReads > 0 && state.allBeadsReads > 0, "opening menu fetches sprints and all-beads");
  await eventually(async () => (await optText(ACTIVE_ID)).includes("3 of 5 pts"), "project board menu shows whole-sprint totals across every project");
  assert.match(await optText("none"), /No sprint 2/, "project board No sprint count is across every project");
  await option(ACTIVE_ID).click();
  await expectCards(["a-run-done"]);
  assert.match(await boardSub().innerText(), /1 beads · ends Nov 22 · 3 of 5 pts/, "project board subtitle shows whole-sprint points, not only Alpha's 3 of 3");
  await context.close();

  // Direct link to a project page with sprint= already chosen fetches sprints and all-beads immediately.
  context = await openScenario(`/p/alpha?sprint=${ACTIVE_ID}`);
  await expectCards(["a-run-done"]);
  await eventually(async () => (await trigger().innerText()) === "Running", "direct sprint link resolves sprint name");
  await eventually(async () => (await boardSub().innerText()).includes("3 of 5 pts"), "direct sprint link shows whole-sprint points");
  assert.ok(state.sprintReads > 0 && state.allBeadsReads > 0, "direct sprint link fetches sprints and all-beads");
  await context.close();

  step = "failed project turns live figures into minimums and leaves closed summary unaffected";
  context = await openScenario(`/all?sprint=${ACTIVE_ID}&done=all`, {
    failed: [{ id: "gamma", name: "Gamma Repo", error: "unreadable" }],
  });
  await expectCards(["alpha:a-run-done", "beta:b-run-open"]);
  await eventually(async () => (await boardSub().innerText()).includes("3+ of 5+ pts"), "active subtitle shows minimum points");
  const activeSubText = await boardSub().innerText();
  assert.ok(!/whole sprint/i.test(activeSubText), "subtitle never calls partial figures the whole sprint");
  await trigger().click();
  await menu().waitFor();
  assert.match(await optText(ACTIVE_ID), /3\+ of 5\+ pts/, "active menu row shows minimum");
  assert.match(await optText(PLAN_ID), /5\+ pts/, "planned menu row shows minimum");
  assert.match(await optText("none"), /No sprint 2\+/, "No sprint pool count shows minimum");
  const notice = menu().getByTestId("sprint-menu-failed-notice");
  assert.equal(await notice.innerText(), "1 project not read: figures are a minimum");
  assert.ok(!/whole sprint/i.test(await menu().innerText()), "menu never calls partial figures the whole sprint");
  await context.close();

  context = await openScenario(`/all?sprint=${CLOSED_ID}&done=all`, {
    failed: [{ id: "gamma", name: "Gamma Repo", error: "unreadable" }],
  });
  await expectCards(["alpha:a-closed"]);
  await eventually(async () => (await boardSub().innerText()).includes("4 of 7 pts"), "closed sprint summary is unaffected by failed project");
  assert.ok(!(await boardSub().innerText()).includes("+"), "closed sprint subtitle has no +");
  await trigger().click();
  await menu().waitFor();
  const closedRowText = await option(CLOSED_ID).innerText();
  assert.match(closedRowText, /4 of 7 pts/, "closed sprint row keeps stored summary");
  assert.ok(!closedRowText.includes("+"), "closed sprint row has no +");
  await context.close();

  step = "read-only viewer mode uses sprint menu with GET only";
  context = await openScenario(`/all?sprint=${PLAN_ID}&done=all`, { readOnly: true });
  await expectCards(["alpha:a-plan-1", "alpha:a-plan-done", "beta:b-plan-1"]);
  await page.getByRole("button", { name: "Read Only Mode", exact: true }).waitFor();
  await trigger().click();
  await option(ACTIVE_ID).click();
  await expectCards(["alpha:a-run-done", "beta:b-run-open"]);
  assert.deepEqual(
    state.requests.filter((r) => r.method !== "GET").map((r) => `${r.method} ${r.path}`),
    [],
    "nothing but GET in read-only mode",
  );
  await context.close();

  console.log("PASS sprint board: links, menu on both boards, active/planned/closed sprints, AND filter totals, failed minimums, sprint=none orphan exclusion, Labels menu, drag, read-only");
} catch (error) {
  console.error(`FAIL at step "${step}": ${error.stack ?? error}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
