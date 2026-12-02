// The Sprints page at /sprints: toolbar strip, Running/Planned/Closed sections, closing alert
// with retry and pending list, closed sprint with no summary, inline create row with calendar-date
// suggestions, edit dialog holding delete in the footer (disabled while projects failed or beads
// are loading), orphan labels and two-labels warning, and viewer mode via the viewer-mode cookie.
// Every /api/ response except /api/viewer-mode comes from fixtures through page.route.
// Set SPRINTS_SHOT to a file path to also save a screenshot of the populated page.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import {
  capabilitiesBody,
  snapshotBody,
  allBeadsBody,
  sprintsBody,
  unexpectedError,
  failUnknown,
} from "./lib/api-responders.mjs";

const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, "Set SCOTTY_TEST_URL to an isolated server started from the current build");

const T = "2026-09-01T00:00:00Z";
const alpha = { id: "alpha", name: "Alpha App" };
const beta = { id: "beta", name: "Beta Tools" };

function sprint(start, name, state, extra = {}) {
  const { end = start.replace(/-\d\d$/, "-28"), capacity = 20, ...rest } = extra;
  return {
    id: start,
    name,
    start,
    end,
    capacity,
    state,
    createdAt: T,
    startedAt: null,
    closedAt: null,
    planned: null,
    unreadableAtStart: [],
    summary: null,
    pending: [],
    ...rest,
  };
}

function bead(project, local, labels, status = "open") {
  return {
    id: `${project.id}:${local}`,
    local_id: local,
    project,
    title: `Bead ${local}`,
    description: "",
    status,
    priority: 2,
    issue_type: "task",
    labels,
    comments: [],
    dependencies: [],
    created_at: T,
    updated_at: T,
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
  sprints = [],
  beads = [],
  failed = [],
  readOnlyCookie = false,
  refuse = null,
  beadsFail = false,
  holdSprints = false,
  holdBeads = false,
  onClose = null,
  fixedTime = "2026-11-25T12:00:00Z",
  timezoneId = undefined,
} = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 960 }, timezoneId });
  if (readOnlyCookie) {
    const res = await context.request.put(`${base}/api/viewer-mode`, { data: { readOnly: true } });
    assert.equal(res.status(), 200, "set viewer-mode cookie to read-only");
  }
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  if (fixedTime) {
    await page.clock.install({ time: new Date(fixedTime) });
  }
  const state = {
    sprints: structuredClone(sprints),
    requests: [],
    unrouted: [],
    releaseSprints: null,
    releaseBeads: null,
  };
  const sprintsGate = holdSprints ? new Promise((r) => (state.releaseSprints = r)) : null;
  const beadsGate = holdBeads ? new Promise((r) => (state.releaseBeads = r)) : null;

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const method = request.method();
    const pathname = new URL(request.url()).pathname;

    // Let /api/viewer-mode hit the real server so viewer-mode cookie tests exercise the real route.
    if (pathname === "/api/viewer-mode") return route.continue();

    if (pathname === "/api/all/beads/stream") {
      return route.fulfill({
        status: 200,
        headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
        body: "retry: 600000\n: connected\n\n",
      });
    }
    if (pathname === "/api/all/beads") {
      if (beadsGate) await beadsGate;
      if (beadsFail) return route.fulfill({ status: 500, json: { error: "merged read broke" } });
      return route.fulfill({
        json: allBeadsBody({
          beads,
          projects: [
            { ...alpha, kind: "br", count: 1 },
            { ...beta, kind: "br", count: 1 },
          ],
          failed,
          readOnly: false,
          humanAllowlist: [],
        }),
      });
    }
    if (pathname.startsWith("/api/sprints")) {
      const body = request.postData() ? JSON.parse(request.postData()) : undefined;
      if (method !== "GET") state.requests.push({ method, path: pathname, body });
      if (method === "GET") {
        if (sprintsGate) await sprintsGate;
        return route.fulfill({ json: sprintsBody({ sprints: state.sprints }) });
      }
      if (refuse) return route.fulfill({ status: refuse.status, json: refuse.body });
      const closeMatch = pathname.match(/^\/api\/sprints\/([^/]+)\/close$/);
      if (method === "POST" && closeMatch && onClose) {
        return onClose(route, state, decodeURIComponent(closeMatch[1]));
      }
      if (method === "POST" && pathname === "/api/sprints") {
        const created = sprint(body.start, body.name, "planned", {
          end: body.end,
          capacity: body.capacity ?? null,
        });
        state.sprints.push(created);
        return route.fulfill({ status: 201, json: created });
      }
      const id = decodeURIComponent(pathname.split("/")[3] ?? "");
      const target = state.sprints.find((s) => s.id === id);
      if (method === "PATCH") {
        Object.assign(target, body);
        return route.fulfill({ json: target });
      }
      if (method === "DELETE") {
        state.sprints = state.sprints.filter((s) => s.id !== id);
        return route.fulfill({ json: { ok: true } });
      }
    }
    if (pathname === "/api/capabilities") {
      return route.fulfill({ json: capabilitiesBody({ chain: false, notes: false, obsidianVault: null }) });
    }
    if (pathname === "/api/work/snapshot") return route.fulfill({ json: snapshotBody() });
    if (pathname === "/api/projects") return route.fulfill({ json: { projects: [] } });
    state.unrouted.push(`${method} ${pathname}: ${unexpectedError(method, pathname)}`);
    return failUnknown(route);
  });

  await page.goto(`${base}/sprints`);
  return { context, state };
}

const strip = () => page.getByTestId("sprints-strip-summary");
const runningSec = () => page.getByTestId("sprints-running");
const plannedSec = () => page.getByTestId("sprints-planned");
const closedSec = () => page.getByTestId("sprints-closed");
const createRow = () => page.getByTestId("inline-create-sprint");
const rowIn = (scope, name) => scope.getByTestId("sprint-row").filter({ hasText: name });
const dialog = () => page.getByRole("dialog");

try {
  let s;

  step = "three sections, running card, planned rows, closed rows with and without summary";
  const summaryWithSpill = {
    plannedCount: 3,
    plannedPoints: 8,
    done: [ref(alpha, "d-1", "Done 1", "L", 3), ref(beta, "d-2", "Done 2", "M", 2)],
    spillover: [ref(alpha, "s-1", "Spill 1", "L", 3)],
    added: [],
    removed: [],
    unreadable: [],
  };
  const summaryAllDone = {
    plannedCount: 2,
    plannedPoints: 5,
    done: [ref(alpha, "d-3", "Done 3", "L", 3), ref(beta, "d-4", "Done 4", "M", 2)],
    spillover: [],
    added: [],
    removed: [],
    unreadable: [],
  };
  s = await openScenario({
    fixedTime: "2026-11-25T12:00:00Z", // Wednesday
    sprints: [
      sprint("2026-11-24", "Sprint W48", "active", { end: "2026-11-29", capacity: 40 }),
      sprint("2026-12-07", "Sprint W50", "planned", { end: "2026-12-13", capacity: null }),
      sprint("2026-11-30", "Sprint W49", "planned", { end: "2026-12-06", capacity: 20 }),
      sprint("2026-11-17", "Sprint W47", "closed", { end: "2026-11-22", summary: summaryWithSpill }),
      sprint("2026-11-10", "Sprint W46", "closed", { end: "2026-11-15", summary: summaryAllDone }),
      sprint("2026-11-03", "Sprint W45", "closed", { end: "2026-11-08", summary: null }),
    ],
    beads: [
      bead(alpha, "a-1", ["sprint:2026-11-24", "size:L"], "closed"), // 3 done
      bead(alpha, "a-2", ["sprint:2026-11-24", "size:M"], "open"), // 2 open
      bead(beta, "b-1", ["sprint:2026-11-24"], "open"), // unsized
      bead(alpha, "a-3", ["sprint:2026-11-30", "size:XL"], "open"), // 5 pts in W49
      // Live bead carrying a closed sprint's label must never override stored summary or null summary.
      bead(alpha, "a-ghost", ["sprint:2026-11-03", "size:XL"], "closed"),
      bead(beta, "b-ghost", ["sprint:2026-11-17", "size:XL"], "open"),
    ],
  });
  await strip().waitFor();
  assert.equal((await strip().innerText()).trim(), "1 running · 2 planned · 3 closed", "strip counts");

  // Running card details
  const w48 = rowIn(runningSec(), "Sprint W48");
  await w48.getByText("3 beads").waitFor();
  const w48Text = await w48.innerText();
  assert.match(w48Text, /ends Sunday/, "running card shows when it ends");
  assert.match(w48Text, /3 done · 5 committed · 40 capacity/, "running card figures");
  assert.match(w48Text, /1 bead with no size/, "running card unsized count");
  const chips = await w48.getByTestId("project-chip").allInnerTexts();
  assert.deepEqual(chips, ["Alpha App 2", "Beta Tools 1"], "project chips sorted by count desc");
  assert.equal(await w48.getByTestId("bar-done").evaluate((el) => el.style.width), "7.5%", "done bar segment");
  assert.equal(await w48.getByTestId("bar-committed").evaluate((el) => el.style.width), "5%", "remaining committed bar segment");
  assert.equal(
    await w48.getByRole("link", { name: "Open Sprint W48 on the board", exact: true }).innerText(),
    "Open board",
    "running card has Open board",
  );
  assert.equal(
    await w48.getByRole("link", { name: "Open Sprint W48 on the board", exact: true }).getAttribute("href"),
    "/all?label=sprint%3A2026-11-24&done=all",
  );
  assert.equal(await w48.getByRole("link", { name: "Plan", exact: true }).getAttribute("href"), "/sprints/2026-11-24");
  assert.equal(await w48.getByRole("button", { name: "Add beads to Sprint W48", exact: true }).count(), 1);
  assert.equal(await w48.getByRole("button", { name: "Edit Sprint W48", exact: true }).count(), 1);

  // Planned rows: ascending order, figures, empty state, controls
  const plannedIds = await plannedSec()
    .getByTestId("sprint-row")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-sprint-id")));
  assert.deepEqual(plannedIds, ["2026-11-30", "2026-12-07"], "planned sprints ordered ascending by start");
  assert.match(await rowIn(plannedSec(), "Sprint W49").innerText(), /5 \/ 20 points · 1 bead/);
  assert.match(await rowIn(plannedSec(), "Sprint W50").innerText(), /empty · no limit/);
  assert.equal(await rowIn(plannedSec(), "Sprint W49").getByRole("link", { name: "Open Sprint W49 on the board", exact: true }).innerText(), "Board");
  assert.equal(await rowIn(plannedSec(), "Sprint W49").getByRole("button", { name: "Add beads to Sprint W49", exact: true }).count(), 1);
  assert.equal(await rowIn(plannedSec(), "Sprint W49").getByRole("button", { name: "Edit Sprint W49", exact: true }).count(), 1);
  assert.equal(await page.getByRole("button", { name: /^Delete / }).count(), 0, "delete is in the edit dialog, not on the rows");

  // Closed rows: descending order, stored summary, spillover/all done, no summary, controls
  const closedIds = await closedSec()
    .getByTestId("sprint-row")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-sprint-id")));
  assert.deepEqual(closedIds, ["2026-11-17", "2026-11-10", "2026-11-03"], "closed sprints ordered descending by start");
  const w47Text = await rowIn(closedSec(), "Sprint W47").innerText();
  assert.match(w47Text, /5 of 8 points · 3 beads/, "closed summary read from stored summary, ignoring live beads");
  assert.match(w47Text, /1 went back to the backlog/, "spillover wording");
  const w46Text = await rowIn(closedSec(), "Sprint W46").innerText();
  assert.match(w46Text, /5 of 5 points · 2 beads/);
  assert.match(w46Text, /all done/, "all done wording when spillover is empty");
  const w45Text = await rowIn(closedSec(), "Sprint W45").innerText();
  assert.match(w45Text, /figures not recorded/, "closed sprint with no summary reads figures not recorded");
  assert.ok(!w45Text.includes("5 of"), "live beads are never recomputed for a closed sprint with no summary");
  assert.equal(await rowIn(closedSec(), "Sprint W47").getByRole("link", { name: "Open Sprint W47 on the board", exact: true }).innerText(), "Board");
  assert.equal(await rowIn(closedSec(), "Sprint W47").getByRole("link", { name: "Summary", exact: true }).getAttribute("href"), "/sprints/2026-11-17");
  assert.equal(await closedSec().getByRole("button", { name: /^Edit / }).count(), 0, "no Edit on closed sprints");
  assert.equal(await closedSec().getByRole("button", { name: /^Add beads / }).count(), 0, "no Add beads on closed sprints");

  if (process.env.SPRINTS_SHOT) {
    await page.screenshot({ path: process.env.SPRINTS_SHOT });
  }
  await s.context.close();

  step = "no active sprint omits Running section and strip reads 0 running";
  s = await openScenario({
    sprints: [
      sprint("2026-11-30", "Sprint W49", "planned", { end: "2026-12-06", capacity: 20 }),
      sprint("2026-11-17", "Sprint W47", "closed", { end: "2026-11-22", summary: summaryAllDone }),
    ],
  });
  await strip().waitFor();
  assert.equal((await strip().innerText()).trim(), "0 running · 1 planned · 1 closed");
  assert.equal(await runningSec().count(), 0, "Running section is left out with no active sprint");
  await s.context.close();

  step = "closing sprint stays in Running, shows ClosingAlert retry and pending list, summary not final";
  const stuck = ref(beta, "b-stuck", "Stuck task", "M", 2);
  s = await openScenario({
    sprints: [
      sprint("2026-11-24", "Sprint W48", "closing", {
        end: "2026-11-29",
        capacity: 20,
        pending: [stuck],
        summary: summaryWithSpill,
      }),
    ],
    beads: [bead(beta, "b-stuck", ["sprint:2026-11-24", "size:M"])],
    onClose: async (route, state, id) => {
      const target = state.sprints.find((sp) => sp.id === id);
      target.state = "closed";
      target.pending = [];
      target.closedAt = T;
      return route.fulfill({ json: target });
    },
  });
  await strip().waitFor();
  assert.equal((await strip().innerText()).trim(), "1 running · 0 planned · 0 closed", "closing sprint counts as running");
  assert.equal(await closedSec().count(), 0, "closing sprint's summary is not shown as final in Closed");
  const alert = runningSec().getByTestId("closing-alert");
  await alert.waitFor();
  const alertText = await alert.innerText();
  assert.match(alertText, /Beta Tools/, "pending bead names its project");
  assert.match(alertText, /b-stuck/, "pending bead names its id");
  assert.match(alertText, /Stuck task/, "pending bead names its title");
  assert.equal(await runningSec().getByRole("button", { name: /^Edit / }).count(), 0, "closing sprint has no Edit");
  assert.equal(await runningSec().getByRole("button", { name: /^Add beads / }).count(), 0, "closing sprint has no Add beads");
  await alert.getByRole("button", { name: "Try again", exact: true }).click();
  await closedSec().waitFor();
  assert.equal((await strip().innerText()).trim(), "0 running · 0 planned · 1 closed", "retry closed the sprint");
  assert.deepEqual(s.state.requests, [{ method: "POST", path: "/api/sprints/2026-11-24/close", body: undefined }]);
  await s.context.close();

  step = "create row never fills from empty list while sprints load is in progress";
  s = await openScenario({
    sprints: [sprint("2026-11-30", "Sprint W49", "planned", { end: "2026-12-06", capacity: 20 })],
    holdSprints: true,
  });
  await page.getByText("Loading sprints…").waitFor();
  assert.equal(await createRow().count(), 0, "create row is not filled before sprints load");
  s.state.releaseSprints();
  await createRow().waitFor();
  assert.equal(await createRow().getByLabel("New sprint name").inputValue(), "Sprint W50");
  assert.equal(await createRow().getByLabel("New sprint start date").inputValue(), "2026-12-07");
  assert.equal(await createRow().getByLabel("New sprint end date").inputValue(), "2026-12-13");
  assert.equal(await createRow().getByLabel("New sprint capacity").inputValue(), "");
  await s.context.close();

  step = "suggestion with no sprints on a mid-week day -> Sprint 1 on next Monday";
  s = await openScenario({ sprints: [], fixedTime: "2026-11-25T12:00:00Z" }); // Wednesday
  await createRow().waitFor();
  assert.equal(await createRow().getByLabel("New sprint name").inputValue(), "Sprint 1");
  assert.equal(await createRow().getByLabel("New sprint start date").inputValue(), "2026-11-30");
  assert.equal(await createRow().getByLabel("New sprint end date").inputValue(), "2026-12-06");
  assert.equal(await createRow().getByLabel("New sprint capacity").inputValue(), "");
  await s.context.close();

  step = "suggestion with no sprints when today IS a Monday -> Monday AFTER today";
  s = await openScenario({ sprints: [], fixedTime: "2026-11-23T12:00:00Z" }); // Monday
  await createRow().waitFor();
  assert.equal(await createRow().getByLabel("New sprint name").inputValue(), "Sprint 1");
  assert.equal(await createRow().getByLabel("New sprint start date").inputValue(), "2026-11-30");
  assert.equal(await createRow().getByLabel("New sprint end date").inputValue(), "2026-12-06");
  await s.context.close();

  // "Today" is the viewer's calendar date. 01:30 UTC on a Monday is still Sunday evening at
  // -03:00, so the next Monday is the next day; read in UTC it would be a week later.
  step = "suggestion with no sprints uses the local date, not the UTC one";
  s = await openScenario({ sprints: [], fixedTime: "2026-11-30T01:30:00Z", timezoneId: "America/Sao_Paulo" });
  await createRow().waitFor();
  assert.equal(await createRow().getByLabel("New sprint start date").inputValue(), "2026-11-30", "Sunday 22:30 at -03:00 suggests the next day");
  assert.equal(await createRow().getByLabel("New sprint end date").inputValue(), "2026-12-06");
  await s.context.close();

  step = "suggestion tie-break on latest end -> sprint that starts last";
  s = await openScenario({
    sprints: [
      sprint("2026-11-16", "Sprint W48", "active", { end: "2026-11-29", capacity: 30 }),
      sprint("2026-11-23", "Sprint W49", "planned", { end: "2026-11-29", capacity: 20 }),
    ],
  });
  await createRow().waitFor();
  assert.equal(await createRow().getByLabel("New sprint name").inputValue(), "Sprint W50");
  assert.equal(await createRow().getByLabel("New sprint start date").inputValue(), "2026-11-30");
  assert.equal(await createRow().getByLabel("New sprint end date").inputValue(), "2026-12-06");
  await s.context.close();

  step = "suggestion from one-day sprint with no trailing number -> length 1 and Sprint <start>";
  s = await openScenario({
    sprints: [sprint("2026-11-29", "Release day", "planned", { end: "2026-11-29", capacity: 5 })],
  });
  await createRow().waitFor();
  assert.equal(await createRow().getByLabel("New sprint name").inputValue(), "Sprint 2026-11-30");
  assert.equal(await createRow().getByLabel("New sprint start date").inputValue(), "2026-11-30");
  assert.equal(await createRow().getByLabel("New sprint end date").inputValue(), "2026-11-30");
  await s.context.close();

  step = "suggestion from a sprint named by its date -> Sprint <new start>, not a raised day";
  s = await openScenario({
    sprints: [sprint("2026-11-30", "Sprint 2026-11-30", "planned", { end: "2026-11-30", capacity: 5 })],
  });
  await createRow().waitFor();
  assert.equal(await createRow().getByLabel("New sprint name").inputValue(), "Sprint 2026-12-01", "a dated name is not raised to 2026-11-31");
  await s.context.close();

  step = "inline create submits blank capacity as null, advances suggestion, and shows server duplicate refusal";
  s = await openScenario({
    sprints: [sprint("2026-11-30", "Sprint W49", "planned", { end: "2026-12-06", capacity: 20 })],
  });
  await createRow().waitFor();
  await createRow().getByRole("button", { name: "Create sprint", exact: true }).click();
  await rowIn(plannedSec(), "Sprint W50").waitFor();
  assert.deepEqual(s.state.requests, [
    {
      method: "POST",
      path: "/api/sprints",
      body: { name: "Sprint W50", start: "2026-12-07", end: "2026-12-13", capacity: null },
    },
  ]);
  await eventually(
    async () => (await createRow().getByLabel("New sprint name").inputValue()) === "Sprint W51",
    "suggestion advances to Sprint W51",
  );
  assert.equal(await createRow().getByLabel("New sprint start date").inputValue(), "2026-12-14");
  assert.equal(await createRow().getByLabel("New sprint end date").inputValue(), "2026-12-20");
  // Validation error in create row sends nothing.
  await createRow().getByLabel("New sprint end date").fill("2026-12-10");
  await createRow().getByRole("button", { name: "Create sprint", exact: true }).click();
  await createRow().getByTestId("create-sprint-error").waitFor();
  assert.match(await createRow().getByTestId("create-sprint-error").innerText(), /end date cannot be before/);
  assert.equal(s.state.requests.length, 1, "invalid create row sends no request");
  await s.context.close();

  step = "duplicate start refused by server shows the reason in the create row";
  s = await openScenario({
    sprints: [sprint("2026-11-30", "Sprint W49", "planned", { end: "2026-12-06", capacity: 20 })],
    refuse: {
      status: 409,
      body: { error: "A sprint starting 2026-11-30 already exists", code: "sprint_exists" },
    },
  });
  await createRow().waitFor();
  await createRow().getByLabel("New sprint start date").fill("2026-11-30");
  await createRow().getByLabel("New sprint end date").fill("2026-12-06");
  await createRow().getByRole("button", { name: "Create sprint", exact: true }).click();
  await createRow().getByTestId("create-sprint-error").waitFor();
  assert.match(
    await createRow().getByTestId("create-sprint-error").innerText(),
    /A sprint starting 2026-11-30 already exists/,
  );
  assert.equal(s.state.requests.length, 1, "refused request was sent once");
  await s.context.close();

  step = "edit dialog: active sprint has no delete; planned sprint has delete in footer with confirmation and orphan count";
  s = await openScenario({
    sprints: [
      sprint("2026-11-24", "Sprint W48", "active", { end: "2026-11-29", capacity: 20 }),
      sprint("2026-11-30", "Sprint W49", "planned", { end: "2026-12-06", capacity: 20 }),
    ],
    beads: [
      bead(alpha, "a-1", ["sprint:2026-11-30"]),
      bead(beta, "b-1", ["sprint:2026-11-30"]),
    ],
  });
  await rowIn(runningSec(), "Sprint W48").waitFor();
  // Active sprint: Edit has no Delete button, start date disabled, PATCH sends only changed fields.
  await page.getByRole("button", { name: "Edit Sprint W48", exact: true }).click();
  await dialog().waitFor();
  assert.equal(await dialog().getByRole("button", { name: "Delete sprint", exact: true }).count(), 0, "no delete for active sprint");
  assert.equal(await dialog().getByLabel("Start date").isDisabled(), true);
  await dialog().getByLabel("Capacity").fill("25");
  await dialog().getByRole("button", { name: "Save", exact: true }).click();
  await dialog().waitFor({ state: "hidden" });
  assert.deepEqual(s.state.requests, [{ method: "PATCH", path: "/api/sprints/2026-11-24", body: { capacity: 25 } }]);

  // Planned sprint: Delete is in footer, asks first naming bead count, sends DELETE only on confirm.
  await page.getByRole("button", { name: "Edit Sprint W49", exact: true }).click();
  await dialog().waitFor();
  await dialog().getByRole("button", { name: "Delete sprint", exact: true }).click();
  const confirmBox = dialog().getByTestId("delete-confirmation");
  await confirmBox.waitFor();
  assert.match(await confirmBox.innerText(), /2 beads would keep the label sprint:2026-11-30/, "confirmation names orphan count");
  assert.equal(s.state.requests.length, 1, "opening confirmation sends no DELETE");
  await confirmBox.getByRole("button", { name: "Keep sprint", exact: true }).click();
  await confirmBox.waitFor({ state: "detached" });
  assert.equal(s.state.requests.length, 1, "cancelling confirmation sends no DELETE");
  await dialog().getByRole("button", { name: "Delete sprint", exact: true }).click();
  await dialog().getByRole("button", { name: "Confirm delete", exact: true }).click();
  await dialog().waitFor({ state: "hidden" });
  await rowIn(plannedSec(), "Sprint W49").waitFor({ state: "detached" });
  assert.deepEqual(s.state.requests[1], { method: "DELETE", path: "/api/sprints/2026-11-30", body: undefined });
  await page.getByTestId("orphan-labels").waitFor();
  assert.match(await page.getByTestId("orphan-labels").innerText(), /sprint:2026-11-30/);
  await s.context.close();

  step = "delete button disabled with reason and no DELETE sent while a project failed to load";
  s = await openScenario({
    sprints: [sprint("2026-11-30", "Sprint W49", "planned", { end: "2026-12-06", capacity: 20 })],
    failed: [{ ...beta, error: "tracker unreadable" }],
  });
  await page.getByRole("alert").filter({ hasText: "Beta Tools" }).waitFor();
  await page.getByRole("button", { name: "Edit Sprint W49", exact: true }).click();
  await dialog().waitFor();
  const delBtn = dialog().getByRole("button", { name: "Delete sprint", exact: true });
  assert.equal(await delBtn.isDisabled(), true, "delete disabled when a project failed");
  const reason = dialog().getByTestId("delete-disabled-reason");
  await reason.waitFor();
  assert.match(await reason.innerText(), /Beta Tools.*cannot be counted/);
  await delBtn.click({ force: true });
  assert.equal(await dialog().getByTestId("delete-confirmation").count(), 0, "force-clicking disabled delete does not open confirmation");
  assert.deepEqual(s.state.requests, [], "no DELETE sent while a project failed to load");
  await s.context.close();

  step = "delete button disabled with reason while beads are still loading, enabled once loaded";
  s = await openScenario({
    sprints: [sprint("2026-11-30", "Sprint W49", "planned", { end: "2026-12-06", capacity: 20 })],
    holdBeads: true,
  });
  await rowIn(plannedSec(), "Sprint W49").waitFor();
  await page.getByRole("button", { name: "Edit Sprint W49", exact: true }).click();
  await dialog().waitFor();
  const loadingDelBtn = dialog().getByRole("button", { name: "Delete sprint", exact: true });
  assert.equal(await loadingDelBtn.isDisabled(), true, "delete disabled while beads are loading");
  assert.match(await dialog().getByTestId("delete-disabled-reason").innerText(), /still loading.*cannot be counted/);
  await loadingDelBtn.click({ force: true });
  assert.deepEqual(s.state.requests, [], "no DELETE sent while beads are loading");
  s.state.releaseBeads();
  await eventually(() => loadingDelBtn.isEnabled(), "delete enables once beads finish loading");
  await s.context.close();

  step = "orphan banner and two-labels warning underneath it";
  s = await openScenario({
    sprints: [sprint("2026-11-30", "Sprint W49", "planned", { end: "2026-12-06", capacity: 20 })],
    beads: [
      bead(alpha, "a-1", ["sprint:2026-01-05"]),
      bead(alpha, "a-2", ["sprint:2026-11-30", "sprint:2026-01-05"]),
    ],
  });
  const orphans = page.getByTestId("orphan-labels");
  await orphans.waitFor();
  assert.match(await orphans.innerText(), /2 beads outside any sprint/);
  assert.match(await orphans.innerText(), /sprint:2026-01-05/);
  assert.match(await page.getByTestId("multiple-sprint-labels").innerText(), /1 bead carries more than one sprint label/);
  await s.context.close();

  step = "beads read failure shows alert and never claims a sprint is empty";
  s = await openScenario({
    sprints: [sprint("2026-11-30", "Sprint W49", "planned", { end: "2026-12-06", capacity: 20 })],
    beadsFail: true,
  });
  await page.getByRole("alert").filter({ hasText: "Couldn’t read the beads" }).waitFor();
  await rowIn(plannedSec(), "Sprint W49").getByText("Beads not counted").waitFor();
  assert.ok(!(await rowIn(plannedSec(), "Sprint W49").innerText()).includes("empty"));
  await s.context.close();

  step = "viewer mode via viewer-mode cookie disables create row, edit controls, and open edit dialog";
  s = await openScenario({
    sprints: [
      sprint("2026-11-24", "Sprint W48", "closing", { end: "2026-11-29", pending: [stuck] }),
      sprint("2026-11-30", "Sprint W49", "planned", { end: "2026-12-06", capacity: 20 }),
    ],
    readOnlyCookie: true,
  });
  await page.getByRole("button", { name: "Read Only Mode", exact: true }).waitFor();
  await createRow().waitFor();
  assert.equal(await createRow().getByLabel("New sprint name").isDisabled(), true, "create name disabled in viewer mode");
  assert.equal(await createRow().getByLabel("New sprint start date").isDisabled(), true, "create start disabled in viewer mode");
  assert.equal(await createRow().getByLabel("New sprint end date").isDisabled(), true, "create end disabled in viewer mode");
  assert.equal(await createRow().getByLabel("New sprint capacity").isDisabled(), true, "create capacity disabled in viewer mode");
  assert.equal(await createRow().getByRole("button", { name: "Create sprint", exact: true }).isDisabled(), true, "create button disabled in viewer mode");
  assert.equal(await page.getByRole("button", { name: "Edit Sprint W49", exact: true }).isDisabled(), true, "edit button disabled in viewer mode");
  assert.equal(await page.getByRole("button", { name: "Add beads to Sprint W49", exact: true }).isDisabled(), true, "add beads disabled in viewer mode");
  assert.equal(await runningSec().getByTestId("closing-alert").getByRole("button", { name: "Try again" }).count(), 0, "retry hidden in viewer mode");
  await createRow().getByRole("button", { name: "Create sprint", exact: true }).click({ force: true });
  await page.getByRole("button", { name: "Edit Sprint W49", exact: true }).click({ force: true });
  assert.equal(await dialog().count(), 0, "edit dialog cannot be opened in viewer mode");
  assert.deepEqual(s.state.requests, [], "no write left the page in viewer mode");
  await s.context.close();

  step = "enabling viewer-mode cookie while edit dialog is open disables the edit dialog";
  s = await openScenario({
    sprints: [sprint("2026-11-30", "Sprint W49", "planned", { end: "2026-12-06", capacity: 20 })],
  });
  await page.getByRole("button", { name: "Edit Sprint W49", exact: true }).click();
  await dialog().waitFor();
  assert.equal(await dialog().getByRole("button", { name: "Save", exact: true }).isEnabled(), true);
  const flip = await s.context.request.put(`${base}/api/viewer-mode`, { data: { readOnly: true } });
  assert.equal(flip.status(), 200);
  await page.evaluate(() => {
    const ch = new BroadcastChannel("scotty-viewer-mode");
    ch.postMessage("changed");
    ch.close();
  });
  await eventually(() => dialog().getByRole("button", { name: "Save", exact: true }).isDisabled(), "edit dialog Save disables in viewer mode");
  assert.equal(await dialog().getByLabel("Name").isDisabled(), true, "edit dialog Name disabled");
  assert.equal(await dialog().getByLabel("End date").isDisabled(), true, "edit dialog End date disabled");
  assert.equal(await dialog().getByLabel("Capacity").isDisabled(), true, "edit dialog Capacity disabled");
  assert.equal(await dialog().getByRole("button", { name: "Delete sprint", exact: true }).isDisabled(), true, "edit dialog Delete disabled");
  assert.deepEqual(s.state.requests, [], "no write sent from disabled edit dialog");
  await s.context.close();

  console.log("PASS: /sprints sections, closing alert, closed summaries, inline create suggestions, edit/delete dialog, orphans, and viewer mode");
} catch (error) {
  const body = page ? await page.locator("body").innerText().catch(() => "") : "";
  console.error(`FAIL at step "${step}":`, { url: page?.url(), body: body.slice(0, 3000) });
  throw error;
} finally {
  await browser.close();
}
