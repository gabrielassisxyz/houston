// Sprint planning at /sprints/<id>: toolbar strip, searchable pool with project filter buttons,
// 372 px member panel grouped by project with points, capacity bar wordings (limit, exact/zero,
// over capacity, no capacity), totals timing (committed/done now vs planned at start), points-cell
// size dropdown on both lists, read-only done members, disabled controls on bd projects, closed
// summary and closing alert, viewer mode via the viewer-mode cookie, and responsive stacking under
// 1100 px. Every /api/ response except /api/viewer-mode (when testing the cookie) comes from
// fixtures through page.route. Set PLANNING_SHOT to a file path to save a screenshot.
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

const T = "2026-09-01T00:00:00Z";
const ID = "2026-11-23";
const LABEL = `sprint:${ID}`;
const BD_REASON = "Labels cannot be edited on a bd project";
const alpha = { id: "alpha", name: "Alpha App", kind: "br" };
const beta = { id: "beta", name: "Beta Tools", kind: "br" };
const gamma = { id: "gamma", name: "Gamma Legacy", kind: "bd" };

function sprint(start, state = "planned", capacity = 5, extra = {}) {
  return {
    id: start,
    name: `Sprint ${start}`,
    start,
    end: start.replace(/-\d\d$/, "-28"),
    capacity,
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

function bead(project, local, labels = [], o = {}) {
  return {
    id: `${project.id}:${local}`,
    local_id: local,
    project: { id: project.id, name: project.name },
    title: o.title ?? `Title of ${local}`,
    description: "",
    status: o.status ?? "open",
    priority: o.priority ?? 2,
    issue_type: o.type ?? "task",
    labels,
    comments: [],
    dependencies: [],
    created_at: T,
    updated_at: o.updated ?? T,
  };
}

const ref = (project, id, title, size, points) => ({
  projectId: project.id,
  projectName: project.name,
  id,
  title,
  size,
  points,
});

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

async function openScenario({
  url = `/sprints/${ID}`,
  sprints = [sprint(ID)],
  beads = [],
  projects = [alpha, beta],
  failed = [],
  readOnlyCookie = false,
  beadsFail = false,
  viewport = { width: 1300, height: 1000 },
} = {}) {
  const context = await browser.newContext({ viewport });
  if (readOnlyCookie) {
    const res = await context.request.put(`${base}/api/viewer-mode`, { data: { readOnly: true } });
    assert.equal(res.status(), 200, "set viewer-mode cookie to read-only");
  }
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const state = {
    beads: structuredClone(beads),
    writes: [],
    nonGet: [],
    unrouted: [],
    gate: null,
    gates: {},
    listGate: null,
    listFetches: 0,
    refuse: null,
  };

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const method = request.method();
    const path = new URL(request.url()).pathname;
    if (path === "/api/viewer-mode") {
      if (readOnlyCookie) return route.continue();
      return route.fulfill({ json: viewerModeBody({ readOnly: false }) });
    }
    if (method !== "GET") state.nonGet.push(`${method} ${path}`);
    if (path === "/api/all/beads/stream") {
      return route.fulfill({
        status: 200,
        headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
        body: "retry: 600000\n: connected\n\n",
      });
    }
    if (path === "/api/sprints") return route.fulfill({ json: sprintsBody({ sprints }) });
    if (path === "/api/all/beads") {
      state.listFetches += 1;
      if (state.listGate) await state.listGate;
      if (beadsFail) return route.fulfill({ status: 500, json: { error: "merged read broke" } });
      return route.fulfill({
        json: allBeadsBody({
          beads: structuredClone(state.beads),
          projects: projects.map((p) => ({ id: p.id, name: p.name, kind: p.kind, count: 1 })),
          failed,
          readOnly: false,
          humanAllowlist: [],
        }),
      });
    }
    const labels = path.match(/^\/api\/p\/([^/]+)\/beads\/([^/]+)\/labels$/);
    if (labels && method === "POST") {
      const [, projectId, own] = labels;
      const body = JSON.parse(request.postData());
      state.writes.push({ path, body });
      if (state.gate) await state.gate.promise;
      if (state.gates[own]) await state.gates[own];
      if (state.refuse) return route.fulfill({ status: state.refuse.status, json: state.refuse.body });
      const target = state.beads.find((b) => b.project.id === projectId && b.local_id === decodeURIComponent(own));
      target.labels = [...target.labels.filter((l) => !body.remove.includes(l)), ...body.add];
      return route.fulfill({ json: structuredClone(target) });
    }
    if (path === "/api/capabilities") {
      return route.fulfill({ json: capabilitiesBody({ chain: false, notes: false, obsidianVault: null }) });
    }
    if (path === "/api/work/snapshot") return route.fulfill({ json: snapshotBody() });
    if (path === "/api/projects") return route.fulfill({ json: { projects: [] } });
    state.unrouted.push(`${method} ${path}: ${unexpectedError(method, path)}`);
    return failUnknown(route);
  });
  await page.goto(`${base}${url}`);
  return { context, state };
}

function hold(state) {
  let release;
  const promise = new Promise((resolve) => (release = resolve));
  state.gate = { promise };
  return release;
}

const row = (id) => page.locator(`[data-bead-id="${id}"]`);
const members = () => page.getByTestId("members");
const backlog = () => page.getByTestId("backlog");
const idsIn = (section) =>
  section.locator("[data-testid=sprint-bead]").evaluateAll((els) => els.map((el) => el.getAttribute("data-bead-id")));
const bar = () => page.getByTestId("capacity-bar");
const group = (projectId) => members().locator(`[data-testid="member-group"][data-project-id="${projectId}"]`);

try {
  let s;

  // 1. Toolbar strip, pool open-work filter, member project grouping, 372 px panel, done member read-only,
  //    no inline size buttons, and responsive stacking under 1100 px.
  step = "toolbar, pool, project grouping, 372 px panel, done member read-only, responsive breakpoint";
  s = await openScenario({
    sprints: [sprint(ID, "planned", 10)],
    beads: [
      bead(beta, "b-1", [LABEL, "size:L"], { title: "Beta task one" }),
      bead(alpha, "a-done", [LABEL, "size:S"], { status: "closed", title: "Alpha finished" }),
      bead(alpha, "a-open", [LABEL, "size:M"], { title: "Alpha active" }),
      bead(alpha, "a-unsized", [LABEL], { title: "Alpha unsized" }),
      bead(beta, "b-other", ["sprint:2026-11-30"]),
      bead(alpha, "a-free", [], { priority: 0, title: "Pool urgent" }),
      bead(beta, "b-free", ["size:M"], { priority: 1, title: "Pool sized" }),
      bead(alpha, "a-closed", [], { status: "closed" }),
      bead(alpha, "a-epic", [], { type: "epic" }),
      bead(alpha, "a-arch", ["archived"]),
    ],
  });
  await members().waitFor();
  await backlog().waitFor();

  // Toolbar strip: heading, crumb back to /sprints with dates, Start sprint beside Open board.
  const header = page.getByRole("banner");
  assert.match(await header.getByRole("heading", { level: 1 }).innerText(), new RegExp(`Plan Sprint ${ID}`));
  assert.equal(await header.getByRole("link", { name: "Sprints", exact: true }).getAttribute("href"), "/sprints");
  assert.match(await header.innerText(), /Nov 23 – 28, 2026/, "crumb includes sprint dates");
  const boardHref = await header.getByRole("link", { name: "Open board", exact: true }).getAttribute("href");
  assert.equal(boardHref, `/all?label=sprint%3A${ID}&done=all`, "Open board link encodes sprint label and done=all");
  assert.equal(await header.getByRole("button", { name: "Start sprint", exact: true }).count(), 1, "Start sprint sits in toolbar strip");

  // Pool lists only open, non-epic, non-archived beads in no sprint.
  assert.deepEqual(await idsIn(backlog()), ["alpha:a-free", "beta:b-free"], "pool excludes closed, archived, epics, and sprint members");
  assert.equal((await backlog().getByTestId("pool-count").innerText()).trim(), "2", "pool heading count");
  assert.match(await row("alpha:a-free").innerText(), /a-free/, "pool row shows own id");
  assert.match(await row("alpha:a-free").innerText(), /Pool urgent/, "pool row shows title");
  assert.match(await row("alpha:a-free").innerText(), /Alpha App/, "pool row shows project");
  assert.match(await row("alpha:a-free").innerText(), /P0/, "pool row shows priority");

  // No row has inline S/M/L/XL size buttons.
  assert.equal(await page.getByRole("button", { name: /^(S|M|L|XL)$/ }).count(), 0, "no inline size buttons on rows");
  // The old rows named each size button "Size S for <id>"; none of them may come back.
  assert.equal(await page.getByRole("button", { name: /^Size (S|M|L|XL) for / }).count(), 0, "no per-row size buttons");

  // Unsized points cell renders a dashed "—".
  const unsizedCell = row("alpha:a-free").getByTestId("size-cell");
  assert.equal((await unsizedCell.innerText()).trim(), "—", "missing size shows as em-dash");
  const unsizedBorder = await unsizedCell.evaluate((el) => getComputedStyle(el).borderStyle);
  assert.equal(unsizedBorder, "dashed", "missing size cell has dashed border");

  // Project filter buttons sit under the search box.
  const searchBox = backlog().getByRole("searchbox", { name: "Search the backlog" });
  const filterRow = backlog().getByTestId("backlog-project-filters");
  const searchRect = await searchBox.boundingBox();
  const filterRect = await filterRow.boundingBox();
  assert.ok(filterRect.y >= searchRect.y + searchRect.height - 1, "project filter buttons sit under the search box");

  // Members are grouped by project, alphabetically, each with its own points total.
  const groupIds = await members()
    .getByTestId("member-group")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-project-id")));
  assert.deepEqual(groupIds, ["alpha", "beta"], "member groups ordered alphabetically by project name");
  assert.equal((await group("alpha").getByTestId("group-points").innerText()).trim(), "3 pts", "alpha group points (2 + 1 + 0)");
  assert.equal((await group("beta").getByTestId("group-points").innerText()).trim(), "3 pts", "beta group points");
  assert.deepEqual(await idsIn(group("alpha")), ["alpha:a-open", "alpha:a-unsized", "alpha:a-done"], "open members before done inside group");

  // Done member is struck through with no "×" and no size control.
  const doneRow = members().locator('[data-bead-id="alpha:a-done"]');
  const doneDeco = await doneRow.getByText("Alpha finished").evaluate((el) => getComputedStyle(el).textDecorationLine);
  assert.ok(doneDeco.includes("line-through"), `done member title is struck through, got ${doneDeco}`);
  assert.equal(await doneRow.getByRole("button").count(), 0, "done member has no × and no size control button");
  assert.equal(await doneRow.getByTestId("size-cell").count(), 0, "done member has no size cell trigger");
  assert.equal((await doneRow.getByTestId("done-points").innerText()).trim(), "1 pt", "done member still displays its points as text");

  // Unsized member footer line.
  assert.equal(
    (await members().getByTestId("unsized-note").innerText()).trim(),
    "1 bead with no size does not count.",
    "unsized footer note",
  );

  // Desktop 372 px panel sits to the right of the pool.
  const poolBox = await backlog().boundingBox();
  const panelBox = await members().boundingBox();
  assert.ok(panelBox.x > poolBox.x + poolBox.width - 1, "panel sits to the right of the pool at >= 1100 px");
  assert.ok(Math.abs(panelBox.width - 372) <= 2, `panel width is ~372 px, got ${panelBox.width}`);

  if (process.env.PLANNING_SHOT) await page.screenshot({ path: process.env.PLANNING_SHOT });

  // Under 1100 px the panel stacks below the pool.
  await page.setViewportSize({ width: 1000, height: 1000 });
  await eventually(async () => {
    const p = await backlog().boundingBox();
    const m = await members().boundingBox();
    return m.y >= p.y + p.height - 1;
  }, "under 1100 px panel moves below the pool");
  assert.deepEqual(s.state.unrouted, []);
  await s.context.close();

  // 2. Pool search covers title, id, and project, and combines with project filter buttons.
  step = "pool search over title, id and project + project filter buttons";
  s = await openScenario({
    beads: [
      bead(alpha, "a-101", [], { title: "Fix login flow" }),
      bead(alpha, "a-202", [], { title: "Paint header" }),
      bead(beta, "b-303", [], { title: "Fix billing" }),
    ],
  });
  await backlog().waitFor();
  assert.equal((await idsIn(backlog())).length, 3);
  const q = backlog().getByRole("searchbox", { name: "Search the backlog" });
  await q.fill("login");
  assert.deepEqual(await idsIn(backlog()), ["alpha:a-101"], "search matches title");
  assert.equal((await backlog().getByTestId("pool-count").innerText()).trim(), "3", "the heading counts the whole pool, not what the search leaves");
  await q.fill("b-303");
  assert.deepEqual(await idsIn(backlog()), ["beta:b-303"], "search matches bead id");
  await q.fill("Beta Tools");
  assert.deepEqual(await idsIn(backlog()), ["beta:b-303"], "search matches project name");
  await q.fill("alpha");
  assert.deepEqual((await idsIn(backlog())).sort(), ["alpha:a-101", "alpha:a-202"], "search matches project id");
  await q.fill("");
  await backlog().getByRole("button", { name: "Alpha App", exact: true }).click();
  assert.deepEqual((await idsIn(backlog())).sort(), ["alpha:a-101", "alpha:a-202"], "project filter button narrows pool");
  await q.fill("paint");
  assert.deepEqual(await idsIn(backlog()), ["alpha:a-202"], "project filter and search combine");
  await q.fill("no-such-bead");
  await backlog().getByText("No beads match the current filter.").waitFor();
  assert.deepEqual(s.state.unrouted, []);
  await s.context.close();

  // 3. Add (+) and Remove (×): targets the bead's own project/local_id, updates grouping and empty message.
  step = "add and remove moves across projects sharing a local id";
  s = await openScenario({
    beads: [bead(alpha, "ab-1", ["size:S"]), bead(beta, "ab-1", ["size:M"])],
  });
  await members().waitFor();
  await members().getByText("Sprint empty. Use + to add beads.").waitFor();
  await row("beta:ab-1").getByRole("button", { name: `Add ab-1 to Sprint ${ID}` }).click();
  await members().locator('[data-bead-id="beta:ab-1"]').waitFor();
  assert.deepEqual(s.state.writes, [
    { path: "/api/p/beta/beads/ab-1/labels", body: { add: [LABEL], remove: [] } },
  ]);
  assert.deepEqual(await idsIn(backlog()), ["alpha:ab-1"], "alpha's bead with the same local id stays in the pool");
  assert.equal((await group("beta").getByTestId("group-points").innerText()).trim(), "2 pts");

  // Wait for mutation to settle, then remove it via ×.
  const rmBtn = members().locator('[data-bead-id="beta:ab-1"]').getByRole("button", { name: `Remove ab-1 from Sprint ${ID}` });
  await eventually(() => rmBtn.isEnabled(), "remove button enabled once add settled");
  await rmBtn.click();
  await backlog().locator('[data-bead-id="beta:ab-1"]').waitFor();
  await members().getByText("Sprint empty. Use + to add beads.").waitFor();
  assert.deepEqual(s.state.writes[1], {
    path: "/api/p/beta/beads/ab-1/labels",
    body: { add: [], remove: [LABEL] },
  });
  assert.deepEqual(s.state.unrouted, []);
  await s.context.close();

  // 4. Two concurrent moves and refusal rollback.
  step = "concurrent moves wait for the last to refetch";
  s = await openScenario({ beads: [bead(alpha, "a-1", ["size:S"]), bead(alpha, "a-2", ["size:S"])] });
  await backlog().waitFor();
  {
    let releaseFirst, releaseSecond;
    s.state.gates = {
      "a-1": new Promise((resolve) => (releaseFirst = resolve)),
      "a-2": new Promise((resolve) => (releaseSecond = resolve)),
    };
    await row("alpha:a-1").getByRole("button", { name: `Add a-1 to Sprint ${ID}` }).click();
    await row("alpha:a-2").getByRole("button", { name: `Add a-2 to Sprint ${ID}` }).click();
    await members().locator('[data-bead-id="alpha:a-2"]').waitFor();
    const fetched = s.state.listFetches;
    releaseFirst();
    await eventually(
      () => members().locator('[data-bead-id="alpha:a-1"]').getByRole("button", { name: `Remove a-1 from Sprint ${ID}` }).isEnabled(),
      "first move settles and re-enables its remove button",
    );
    assert.equal(s.state.listFetches, fetched, "no refetch while another move is still in flight");
    assert.deepEqual((await idsIn(members())).sort(), ["alpha:a-1", "alpha:a-2"], "both rows stay in the sprint");
    releaseSecond();
    await eventually(() => s.state.listFetches === fetched + 1, "the last move to settle refetches once");
  }
  await s.context.close();

  step = "optimistic move and rollback on refusal";
  s = await openScenario({
    beads: [bead(alpha, "a-m", [LABEL, "size:M"]), bead(beta, "b-1", ["size:L"])],
  });
  await backlog().waitFor();
  const before = await bar().innerText();
  assert.match(before, /2 \/ 5 points committed/);
  assert.match(before, /3 fit/);
  const release = hold(s.state);
  await row("beta:b-1").getByRole("button", { name: `Add b-1 to Sprint ${ID}` }).click();
  await members().locator('[data-bead-id="beta:b-1"]').waitFor();
  assert.deepEqual(await idsIn(backlog()), [], "row left the pool optimistically");
  assert.match(await bar().innerText(), /5 \/ 5 points committed/);
  assert.match(await bar().innerText(), /0 fit/);
  assert.equal(
    await members().locator('[data-bead-id="beta:b-1"]').getByRole("button", { name: `Remove b-1 from Sprint ${ID}` }).isDisabled(),
    true,
    "controls are disabled while request is in flight",
  );
  s.state.refuse = { status: 400, body: { error: "Project beta is tracked with bd", code: "unsupported" } };
  let releaseList;
  s.state.listGate = new Promise((resolve) => (releaseList = resolve));
  release();
  await backlog().locator('[data-bead-id="beta:b-1"]').waitFor();
  assert.match(await backlog().locator('[data-bead-id="beta:b-1"]').innerText(), /3 pts/, "rollback keeps the bead's size");
  releaseList();
  assert.deepEqual(await idsIn(members()), ["alpha:a-m"]);
  assert.equal(await bar().innerText(), before);
  await page.getByText("Project beta is tracked with bd").waitFor();
  await s.context.close();

  // 5. Points cell size control on both pool and open members.
  step = "points cell opens S/M/L/XL with points and writes size: label";
  s = await openScenario({
    sprints: [sprint(ID, "planned", 10)],
    beads: [
      bead(alpha, "a-pool", []),
      bead(alpha, "a-mem", [LABEL, "size:S"]),
      bead(beta, "b-mem", [LABEL]),
    ],
  });
  await backlog().waitFor();
  // Pool unsized cell -> opens S (1 pt), M (2 pts), L (3 pts), XL (5 pts) -> pick M.
  await backlog().locator('[data-bead-id="alpha:a-pool"]').getByTestId("size-cell").click();
  const menu = page.getByRole("menu");
  await menu.waitFor();
  const menuText = await menu.innerText();
  assert.match(menuText, /S[\s\S]*1 pt/, "menu shows S · 1 pt");
  assert.match(menuText, /M[\s\S]*2 pts/, "menu shows M · 2 pts");
  assert.match(menuText, /L[\s\S]*3 pts/, "menu shows L · 3 pts");
  assert.match(menuText, /XL[\s\S]*5 pts/, "menu shows XL · 5 pts");
  await page.getByTestId("size-option-M").click();
  await eventually(
    async () => (await backlog().locator('[data-bead-id="alpha:a-pool"]').getByTestId("size-cell").innerText()).trim() === "2 pts",
    "pool bead updated to 2 pts",
  );

  // Member sized cell -> swap S to L, updates group points and capacity bar.
  await members().locator('[data-bead-id="alpha:a-mem"]').getByTestId("size-cell").click();
  await page.getByTestId("size-option-L").click();
  await eventually(
    async () => (await members().locator('[data-bead-id="alpha:a-mem"]').getByTestId("size-cell").innerText()).trim() === "3 pts",
    "member bead updated to 3 pts",
  );
  assert.equal((await group("alpha").getByTestId("group-points").innerText()).trim(), "3 pts", "group points updated");
  assert.match(await bar().innerText(), /3 \/ 10 points committed/);
  assert.match(await bar().innerText(), /7 fit/);

  // Member unsized cell -> set XL.
  await members().locator('[data-bead-id="beta:b-mem"]').getByTestId("size-cell").click();
  await page.getByTestId("size-option-XL").click();
  await eventually(
    async () => (await members().locator('[data-bead-id="beta:b-mem"]').getByTestId("size-cell").innerText()).trim() === "5 pts",
    "unsized member updated to 5 pts",
  );
  assert.equal(await members().getByTestId("unsized-note").count(), 0, "unsized note disappears once all members have a size");

  assert.deepEqual(s.state.writes, [
    { path: "/api/p/alpha/beads/a-pool/labels", body: { add: ["size:M"], remove: [] } },
    { path: "/api/p/alpha/beads/a-mem/labels", body: { add: ["size:L"], remove: ["size:S"] } },
    { path: "/api/p/beta/beads/b-mem/labels", body: { add: ["size:XL"], remove: [] } },
  ]);

  // Choosing the size a bead already has sends no write.
  await eventually(
    () => backlog().locator('[data-bead-id="alpha:a-pool"]').getByTestId("size-cell").isEnabled(),
    "pool size cell settled",
  );
  await backlog().locator('[data-bead-id="alpha:a-pool"]').getByTestId("size-cell").click();
  await page.getByTestId("size-option-M").click();
  await page.getByRole("menu").waitFor({ state: "detached" });
  assert.equal(s.state.writes.length, 3, "choosing the current size sends no write");
  assert.deepEqual(s.state.unrouted, []);
  await s.context.close();

  // 6. Capacity wordings: limit (fit, exact 0 fit, over capacity in alert color), zero capacity, no capacity,
  //    and totals timing (planned frozen at start vs live committed/done).
  step = "capacity wordings with limit, exact, over capacity, zero capacity, no capacity, and frozen planned total";
  s = await openScenario({
    sprints: [sprint(ID, "planned", 5)],
    beads: [
      bead(alpha, "a-l", [LABEL, "size:L"]),
      bead(alpha, "a-m", [LABEL, "size:M"]),
      bead(beta, "b-s", ["size:S"]),
    ],
  });
  await members().waitFor();
  assert.match(await bar().innerText(), /5 \/ 5 points committed/);
  assert.match(await bar().innerText(), /0 fit/, "exact capacity reads 0 fit");
  assert.ok(!(await bar().innerText()).includes("over capacity"), "not over at exact capacity");
  assert.ok(!(await bar().innerText()).includes("done"), "planned sprint has no done figure");
  assert.ok(!(await bar().innerText()).includes("planned at start"), "planned sprint has no frozen planned figure");
  await row("beta:b-s").getByRole("button", { name: `Add b-s to Sprint ${ID}` }).click();
  await members().locator('[data-bead-id="beta:b-s"]').waitFor();
  assert.match(await bar().innerText(), /6 \/ 5 points committed/);
  assert.match(await bar().innerText(), /1 over capacity/);
  const alertColorsMatch = await bar().getByTestId("capacity-room").evaluate((el) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--alert)";
    document.body.appendChild(probe);
    const expected = getComputedStyle(probe).color;
    probe.remove();
    return getComputedStyle(el).color === expected;
  });
  assert.equal(alertColorsMatch, true, "over capacity text uses the --alert color token");
  await s.context.close();

  // Capacity = 0 with 0 committed -> "0 fit"; adding 1 pt -> "1 over capacity".
  s = await openScenario({
    sprints: [sprint(ID, "planned", 0)],
    beads: [bead(alpha, "a-s", ["size:S"])],
  });
  await members().waitFor();
  assert.match(await bar().innerText(), /0 \/ 0 points committed/);
  assert.match(await bar().innerText(), /0 fit/, "zero capacity with 0 committed reads 0 fit");
  assert.equal(await bar().locator('[class*="bg-[var(--surface-3)]"]').count(), 1, "zero capacity keeps its bar");
  await row("alpha:a-s").getByRole("button", { name: `Add a-s to Sprint ${ID}` }).click();
  await members().locator('[data-bead-id="alpha:a-s"]').waitFor();
  assert.match(await bar().innerText(), /1 \/ 0 points committed/);
  assert.match(await bar().innerText(), /1 over capacity/);
  assert.equal(await bar().getByTestId("capacity-fill").evaluate((el) => el.style.width), "100%");
  await s.context.close();

  // No capacity (null) -> points alone, no denominator, no fit/over, no bar.
  s = await openScenario({
    sprints: [sprint(ID, "planned", null)],
    beads: [bead(alpha, "a-l", [LABEL, "size:L"])],
  });
  await members().waitFor();
  const noCapText = await bar().innerText();
  assert.match(noCapText, /3 points committed/);
  assert.ok(!noCapText.includes("/"), `no denominator when capacity is null: ${noCapText}`);
  assert.ok(!noCapText.includes("fit"), `no fit when capacity is null: ${noCapText}`);
  assert.ok(!noCapText.includes("over capacity"), `no over capacity when capacity is null: ${noCapText}`);
  assert.equal(await bar().locator('[class*="bg-[var(--surface-3)]"]').count(), 0, "no bar track when capacity is null");
  await s.context.close();

  // Active sprint: committed (live = 5), done (live = 3), planned (frozen at start = 8, not live 5).
  s = await openScenario({
    sprints: [
      sprint(ID, "active", 10, {
        planned: [
          ref(alpha, "a-d", "Done", "L", 3),
          ref(alpha, "a-gone", "Removed later", "XL", 5),
        ],
      }),
    ],
    beads: [
      bead(alpha, "a-d", [LABEL, "size:L"], { status: "closed" }),
      bead(alpha, "a-o", [LABEL, "size:M"]),
      bead(alpha, "a-cu", [LABEL], { status: "closed" }),
    ],
  });
  await members().waitFor();
  const activeBarText = await bar().innerText();
  assert.match(activeBarText, /5 \/ 10 points committed/);
  assert.match(activeBarText, /5 fit/);
  assert.match(activeBarText, /3 done now/);
  assert.match(activeBarText, /8 planned at start/, "planned comes from frozen sprint.planned, not live labels");
  assert.equal(
    (await members().getByTestId("unsized-note").innerText()).trim(),
    "1 bead with no size does not count.",
    "closed unsized member also counts in unsized note",
  );
  assert.equal(await page.getByRole("banner").getByRole("button", { name: "Close sprint", exact: true }).count(), 1);
  await s.context.close();

  // 7. Tracker that cannot edit labels (bd): +, ×, and size control are disabled with the reason.
  step = "bd project controls disabled with reason tooltip";
  s = await openScenario({
    projects: [alpha, gamma],
    beads: [
      bead(gamma, "g-pool", [], { title: "BD pool task" }),
      bead(gamma, "g-mem", [LABEL, "size:M"], { title: "BD member task" }),
      bead(alpha, "a-pool", [], { title: "BR pool task" }),
    ],
  });
  await members().waitFor();
  await backlog().waitFor();
  const bdAdd = backlog().locator('[data-bead-id="gamma:g-pool"]').getByRole("button", { name: `Add g-pool to Sprint ${ID}` });
  const bdPoolSize = backlog().locator('[data-bead-id="gamma:g-pool"]').getByTestId("size-cell");
  const bdRemove = members().locator('[data-bead-id="gamma:g-mem"]').getByRole("button", { name: `Remove g-mem from Sprint ${ID}` });
  const bdMemSize = members().locator('[data-bead-id="gamma:g-mem"]').getByTestId("size-cell");
  for (const [label, loc] of [
    ["bd +", bdAdd],
    ["bd pool size", bdPoolSize],
    ["bd ×", bdRemove],
    ["bd member size", bdMemSize],
  ]) {
    assert.equal(await loc.isDisabled(), true, `${label} is disabled`);
    assert.equal(await loc.getAttribute("title"), BD_REASON, `${label} tooltip states the reason`);
  }
  // Force-clicking them sends nothing; BR row stays enabled.
  await bdAdd.click({ force: true });
  await bdRemove.click({ force: true });
  await bdPoolSize.click({ force: true });
  await bdMemSize.click({ force: true });
  assert.equal(await page.getByRole("menu").count(), 0, "disabled bd size cell does not open menu");
  assert.deepEqual(s.state.writes, [], "no write sent from disabled bd controls");
  assert.equal(
    await backlog().locator('[data-bead-id="alpha:a-pool"]').getByRole("button", { name: `Add a-pool to Sprint ${ID}` }).isEnabled(),
    true,
    "br project bead remains enabled alongside bd project",
  );
  assert.deepEqual(s.state.unrouted, []);
  await s.context.close();

  // 8. Closed sprint stays its summary; closing sprint keeps its ClosingAlert.
  step = "closed sprint summary and closing sprint alert";
  const summary = {
    plannedCount: 1,
    plannedPoints: 2,
    done: [ref(alpha, "a-m", "Title of a-m", "M", 2)],
    spillover: [],
    added: [],
    removed: [],
    unreadable: [],
  };
  s = await openScenario({
    sprints: [sprint(ID, "closed", 5, { summary, planned: summary.done })],
    beads: [bead(alpha, "a-m", [LABEL, "size:M"], { status: "closed" }), bead(alpha, "a-free")],
  });
  await page.getByTestId("sprint-summary").waitFor();
  assert.equal(await backlog().count(), 0, "closed sprint renders no pool");
  assert.equal(await page.getByTestId("size-cell").count(), 0, "closed sprint renders no size control");
  assert.equal(await page.getByRole("banner").getByRole("button", { name: /^(Start|Close sprint)/ }).count(), 0);
  await s.context.close();

  const stuck = ref(beta, "b-stuck", "Stuck task", "M", 2);
  s = await openScenario({
    sprints: [sprint(ID, "closing", 5, { pending: [stuck] })],
    beads: [bead(beta, "b-stuck", [LABEL, "size:M"]), bead(alpha, "a-free")],
  });
  await page.getByTestId("closing-alert").waitFor();
  assert.match(await page.getByTestId("closing-alert").innerText(), /b-stuck/);
  assert.equal(await backlog().count(), 0, "closing sprint renders no pool");
  assert.equal(await page.getByTestId("size-cell").count(), 0, "closing sprint renders no size control");
  await s.context.close();

  // 9. Viewer mode via the viewer-mode cookie: no Start/Close, +, ×, and size controls disabled, no writes.
  step = "viewer mode via viewer-mode cookie";
  s = await openScenario({
    readOnlyCookie: true,
    beads: [bead(alpha, "a-m", [LABEL, "size:M"]), bead(alpha, "a-free", [])],
  });
  await members().waitFor();
  await page.getByRole("button", { name: "Read Only Mode", exact: true }).waitFor();
  assert.equal(await page.getByRole("banner").getByRole("button", { name: /^(Start|Close sprint)/ }).count(), 0, "read-only: no Start/Close");
  assert.equal(
    await backlog().locator('[data-bead-id="alpha:a-free"]').getByRole("button", { name: `Add a-free to Sprint ${ID}` }).isDisabled(),
    true,
    "read-only: + disabled",
  );
  assert.equal(
    await backlog().locator('[data-bead-id="alpha:a-free"]').getByTestId("size-cell").isDisabled(),
    true,
    "read-only: pool size disabled",
  );
  assert.equal(
    await members().locator('[data-bead-id="alpha:a-m"]').getByRole("button", { name: `Remove a-m from Sprint ${ID}` }).isDisabled(),
    true,
    "read-only: × disabled",
  );
  assert.equal(
    await members().locator('[data-bead-id="alpha:a-m"]').getByTestId("size-cell").isDisabled(),
    true,
    "read-only: member size disabled",
  );
  assert.deepEqual(s.state.nonGet, [], "read-only: nothing but GET leaves the page");
  await s.context.close();

  // 10. Unknown sprint and read error states.
  step = "unknown sprint and read failures";
  s = await openScenario({ url: "/sprints/2031-01-01", beads: [bead(alpha, "a-1")] });
  await page.getByText("No sprint starts on 2031-01-01.").waitFor();
  assert.equal(await page.getByRole("main").getByRole("link", { name: "Back to sprints" }).getAttribute("href"), "/sprints");
  assert.equal(await members().count(), 0);
  await s.context.close();

  s = await openScenario({ beads: [bead(alpha, "a-1")], failed: [{ id: beta.id, name: beta.name, error: "tracker unreadable" }] });
  const notice = page.getByRole("alert").filter({ hasText: "Beta Tools" });
  await notice.waitFor();
  assert.match(await notice.innerText(), /tracker unreadable/);
  await s.context.close();

  s = await openScenario({ beadsFail: true });
  await page.getByRole("main").getByRole("alert").filter({ hasText: "Couldn’t read the beads" }).waitFor();
  assert.equal(await members().count(), 0);
  assert.equal(await backlog().count(), 0);
  await s.context.close();

  console.log("PASS: /sprints/<id> planning pool, 372 px grouped panel, capacity wordings, points-cell size menu, done/bd/viewer guards, closed summary and closing alert");
} catch (error) {
  const body = page ? await page.locator("body").innerText().catch(() => "") : "";
  console.error(`FAIL at step "${step}":`, { url: page?.url(), body: body.slice(0, 3000) });
  throw error;
} finally {
  await browser.close();
}
