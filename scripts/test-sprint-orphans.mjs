// The orphan sprint labels at /sprints: one banner per label that matches no sprint, each with two
// actions. Adopt, offered only for a label that is a real `sprint:YYYY-MM-DD`, opens the inline
// create row with that start and writes nothing until the row is confirmed. Move, offered only
// while a sprint is active (not closing), relabels each bead into it, one write at a time per
// project and projects side by side, and lists every bead it could not move. Beads of a bd
// project are listed with the reason and never written; while a project failed to load the banner
// says the list may be incomplete; viewer mode disables both actions.
//
// Two halves. The first answers every /api/ request from fixtures through page.route (the viewer
// mode goes to the server when the cookie is under test), so it can hold or refuse a label write,
// stage a bd project and a project that failed to load. The second uses the real server and a
// throwaway br tracker under os.tmpdir(), adopts and moves, and reads the labels back with br; it
// writes through the API, so it needs a launch that can edit.
//   SPRINT_ORPHANS_HALF=fixtures|server runs one half alone.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
const half = process.env.SPRINT_ORPHANS_HALF ?? "both";
const BR = process.env.BR_BIN || "br";

const T = "2026-09-01T00:00:00Z";
const alpha = { id: "alpha", name: "Alpha App", kind: "br" };
const beta = { id: "beta", name: "Beta Tools", kind: "br" };
const gamma = { id: "gamma", name: "Gamma Legacy", kind: "bd" };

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
    startedAt: state === "planned" ? null : T,
    closedAt: state === "closed" ? T : null,
    planned: null,
    unreadableAtStart: [],
    summary: null,
    pending: [],
    ...rest,
  };
}

function bead(project, local, labels, extra = {}) {
  return {
    id: `${project.id}:${local}`,
    local_id: local,
    project: { id: project.id, name: project.name },
    title: extra.title ?? `Bead ${local}`,
    description: "",
    status: extra.status ?? "open",
    priority: 2,
    issue_type: "task",
    labels,
    comments: [],
    dependencies: [],
    created_at: T,
    updated_at: T,
  };
}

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
  assert.fail(`${label}${last ? ` (${last.message})` : ""}`);
}

async function openScenario({
  sprints = [],
  beads = [],
  projects = [alpha, beta],
  failed = [],
  readOnlyCookie = false,
  holdWrites = false,
  holdSprintWrites = false,
  refuseWrite = null,
} = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 960 } });
  if (readOnlyCookie) {
    const res = await context.request.put(`${base}/api/viewer-mode`, { data: { readOnly: true } });
    assert.equal(res.status(), 200, "set viewer-mode cookie to read-only");
  }
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const state = {
    sprints: structuredClone(sprints),
    beads: structuredClone(beads),
    sprintWrites: [],
    writes: [],
    inFlight: new Map(),
    tooMany: [],
    sideBySide: false,
    holdWrites,
    held: [],
    holdSprintWrites,
    heldSprintWrites: [],
    refuseWrite,
    unrouted: [],
  };

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const method = request.method();
    const pathname = new URL(request.url()).pathname;

    if (pathname === "/api/viewer-mode") {
      if (readOnlyCookie) return route.continue();
      return route.fulfill({ json: viewerModeBody({ readOnly: false }) });
    }
    if (pathname === "/api/all/beads/stream") {
      return route.fulfill({
        status: 200,
        headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
        body: "retry: 600000\n: connected\n\n",
      });
    }
    if (pathname === "/api/all/beads") {
      return route.fulfill({
        json: allBeadsBody({
          beads: structuredClone(state.beads),
          projects: projects.map((p) => ({
            id: p.id,
            name: p.name,
            kind: p.kind,
            count: state.beads.filter((b) => b.project.id === p.id).length,
          })),
          failed,
          readOnly: false,
          humanAllowlist: [],
        }),
      });
    }
    if (pathname.startsWith("/api/sprints")) {
      const body = request.postData() ? JSON.parse(request.postData()) : undefined;
      if (method === "GET") {
        return route.fulfill({ json: sprintsBody({ sprints: state.sprints }) });
      }
      state.sprintWrites.push({ method, path: pathname, body });
      // Held, a create leaves the row as it was, so a write sent too early fails the check on
      // writes instead of hiding behind the reset of the row's fields.
      if (state.holdSprintWrites) await new Promise((resolve) => state.heldSprintWrites.push(resolve));
      if (method === "POST" && pathname === "/api/sprints") {
        const created = sprint(body.start, body.name, "planned", {
          end: body.end,
          capacity: body.capacity ?? null,
        });
        state.sprints.push(created);
        return route.fulfill({ status: 201, json: created });
      }
      state.unrouted.push(`${method} ${pathname}: ${unexpectedError(method, pathname)}`);
      return failUnknown(route);
    }
    const labelMatch = pathname.match(/^\/api\/p\/([^/]+)\/beads\/([^/]+)\/labels$/);
    if (method === "POST" && labelMatch) {
      const write = {
        projectId: labelMatch[1],
        own: decodeURIComponent(labelMatch[2]),
        body: JSON.parse(request.postData() ?? "{}"),
      };
      state.writes.push(write);
      const open = (state.inFlight.get(write.projectId) ?? 0) + 1;
      state.inFlight.set(write.projectId, open);
      if (open > 1) state.tooMany.push(`${write.projectId}/${write.own}`);
      if ([...state.inFlight.values()].filter((n) => n > 0).length > 1) state.sideBySide = true;
      if (state.holdWrites) {
        await new Promise((resolve) => state.held.push({ write, resolve }));
      }
      state.inFlight.set(write.projectId, state.inFlight.get(write.projectId) - 1);
      const refused = state.refuseWrite ? state.refuseWrite(write) : null;
      if (refused) {
        return route.fulfill({ status: refused.status ?? 400, json: { error: refused.error } });
      }
      const target = state.beads.find((b) => b.id === `${write.projectId}:${write.own}`);
      assert.ok(target, `fixture bead exists for ${write.projectId}:${write.own}`);
      target.labels = [
        ...target.labels.filter((l) => !write.body.remove.includes(l)),
        ...write.body.add.filter((l) => !target.labels.includes(l)),
      ];
      return route.fulfill({ json: structuredClone(target) });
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

const banner = (label) => page.locator(`[data-testid="orphan-banner"][data-orphan-label="${label}"]`);
const createRow = () => page.getByTestId("inline-create-sprint");
const plannedSec = () => page.getByTestId("sprints-planned");

async function fixtureHalf() {
  let s;

  // 1. One banner per orphan label; adopt only for valid YYYY-MM-DD (not invalid calendar date or
  //    non-date); prefilling create row writes nothing before confirmation; two-labels warning stays.
  step = "adopt offered only for valid YYYY-MM-DD, prefills inline create row, writes nothing before confirm";
  s = await openScenario({
    sprints: [
      sprint("2026-11-24", "Sprint W48", "active", { end: "2026-11-29", capacity: 40 }),
      sprint("2026-11-30", "Sprint W49", "planned", { end: "2026-12-06", capacity: 20 }),
    ],
    beads: [
      bead(alpha, "a-valid", ["sprint:2026-11-16", "sprint:2026-11-30"]),
      bead(alpha, "a-bad-date", ["sprint:2026-02-30"]),
      bead(beta, "b-non-date", ["sprint:legacy"]),
    ],
    holdSprintWrites: true,
  });
  await banner("sprint:2026-11-16").waitFor();
  assert.equal(await page.getByTestId("orphan-banner").count(), 3, "one banner per orphan label");
  assert.equal(await banner("sprint:2026-11-16").getByTestId("orphan-adopt").count(), 1, "valid date has adopt");
  assert.equal(await banner("sprint:2026-11-16").getByTestId("orphan-move").count(), 1, "valid date has move");
  assert.equal(await banner("sprint:2026-02-30").getByTestId("orphan-adopt").count(), 0, "impossible calendar date has no adopt");
  assert.equal(await banner("sprint:2026-02-30").getByTestId("orphan-move").count(), 1, "impossible calendar date still has move");
  assert.equal(await banner("sprint:legacy").getByTestId("orphan-adopt").count(), 0, "non-date label has no adopt");
  assert.equal(await banner("sprint:legacy").getByTestId("orphan-move").count(), 1, "non-date label still has move");
  assert.match(
    await page.getByTestId("multiple-sprint-labels").innerText(),
    /1 bead carries more than one sprint label/,
    "two-labels warning stays under the banners",
  );

  // Clicking Adopt prefills the inline create row with the label's date, usual name & length (7d), blank capacity.
  await banner("sprint:2026-11-16").getByTestId("orphan-adopt").click();
  await eventually(
    async () => (await createRow().getByLabel("New sprint start date").inputValue()) === "2026-11-16",
    "inline create row start date prefilled with orphan date",
  );
  assert.equal(await createRow().getByLabel("New sprint name").inputValue(), "Sprint W50", "usual suggested name");
  assert.equal(await createRow().getByLabel("New sprint end date").inputValue(), "2026-11-22", "usual suggested 7-day length");
  assert.equal(await createRow().getByLabel("New sprint capacity").inputValue(), "", "capacity left blank");
  assert.deepEqual(s.state.sprintWrites, [], "adopt writes nothing before confirmation");
  assert.deepEqual(s.state.writes, [], "adopt writes no bead label");

  // Confirming the create row writes POST /api/sprints and clears that orphan banner.
  await createRow().getByRole("button", { name: "Create sprint", exact: true }).click();
  await eventually(() => s.state.heldSprintWrites.length === 1, "the confirmed create reaches the server");
  s.state.heldSprintWrites.shift()();
  await banner("sprint:2026-11-16").waitFor({ state: "detached" });
  await plannedSec().locator('[data-sprint-id="2026-11-16"]').waitFor();
  assert.deepEqual(s.state.sprintWrites, [
    {
      method: "POST",
      path: "/api/sprints",
      body: { name: "Sprint W50", start: "2026-11-16", end: "2026-11-22", capacity: null },
    },
  ]);
  assert.deepEqual(s.state.writes, [], "adopt touches only the sprint file");
  assert.deepEqual(s.state.unrouted, []);
  await s.context.close();

  // 2. Move is NOT offered when no sprint is active, and NOT offered while a sprint is closing.
  step = "move is omitted when no sprint is active and when the running sprint is closing";
  s = await openScenario({
    sprints: [sprint("2026-11-30", "Sprint W49", "planned", { end: "2026-12-06" })],
    beads: [bead(alpha, "a-1", ["sprint:2026-11-16"])],
  });
  await banner("sprint:2026-11-16").waitFor();
  assert.equal(await banner("sprint:2026-11-16").getByTestId("orphan-move").count(), 0, "no move when only planned sprint exists");
  assert.equal(await banner("sprint:2026-11-16").getByTestId("orphan-adopt").count(), 1, "adopt still offered without active sprint");
  await s.context.close();

  s = await openScenario({
    sprints: [
      sprint("2026-11-24", "Sprint W48", "closing", {
        end: "2026-11-29",
        pending: [{ projectId: "alpha", projectName: "Alpha App", id: "a-stuck", title: "Stuck", size: "S", points: 1 }],
      }),
    ],
    beads: [bead(alpha, "a-1", ["sprint:2026-11-16"])],
  });
  await banner("sprint:2026-11-16").waitFor();
  assert.equal(await banner("sprint:2026-11-16").getByTestId("orphan-move").count(), 0, "no move while sprint is closing");
  assert.equal(await banner("sprint:2026-11-16").getByTestId("orphan-adopt").count(), 1, "adopt still offered while closing");
  await s.context.close();

  // 3. Two moves in one project go one after another: with the first held, the second is not sent;
  //    different projects run side by side; other sprint labels are removed.
  step = "two moves in one project are serialized while different projects run side by side";
  s = await openScenario({
    sprints: [sprint("2026-11-24", "Sprint W48", "active", { end: "2026-11-29", capacity: 40 })],
    beads: [
      bead(alpha, "a-1", ["sprint:2026-11-16", "sprint:2026-11-09"]),
      bead(alpha, "a-2", ["sprint:2026-11-16"]),
      bead(beta, "b-1", ["sprint:2026-11-16"]),
    ],
    holdWrites: true,
  });
  await banner("sprint:2026-11-16").waitFor();
  await banner("sprint:2026-11-16").getByTestId("orphan-move").click();
  await eventually(() => s.state.held.length >= 2, "one write per project goes out side by side");
  assert.deepEqual(
    s.state.held.map((h) => `${h.write.projectId}/${h.write.own}`).sort(),
    ["alpha/a-1", "beta/b-1"],
    "first bead of alpha and beta go out; alpha/a-2 is not sent while alpha/a-1 is held",
  );
  // Release beta/b-1 and wait for the UI count to drop from 3 to 2 (proves the event loop processed
  // beta's completion without any fixed sleep) while alpha/a-1 is still held.
  const betaIdx = s.state.held.findIndex((h) => h.write.projectId === "beta");
  const [betaHeld] = s.state.held.splice(betaIdx, 1);
  betaHeld.resolve();
  await eventually(
    async () => (await banner("sprint:2026-11-16").innerText()).includes("2 beads outside any sprint"),
    "beta/b-1 settled and left the orphan banner while alpha/a-1 is still held",
  );
  assert.equal(
    s.state.writes.filter((w) => w.projectId === "alpha").length,
    1,
    "alpha/a-2 is still not sent while alpha/a-1 is held",
  );
  assert.deepEqual(s.state.tooMany, [], "never two writes to one project at once");
  assert.equal(s.state.sideBySide, true, "two different projects were written side by side");

  // Release alpha/a-1 -> alpha/a-2 is now sent.
  const [alphaFirst] = s.state.held.splice(0, 1);
  alphaFirst.resolve();
  await eventually(
    () => s.state.held.some((h) => h.write.projectId === "alpha" && h.write.own === "a-2"),
    "alpha/a-2 is sent once alpha/a-1 settles",
  );
  const [alphaSecond] = s.state.held.splice(0, 1);
  alphaSecond.resolve();
  await banner("sprint:2026-11-16").waitFor({ state: "detached" });
  const a1Write = s.state.writes.find((w) => w.projectId === "alpha" && w.own === "a-1");
  assert.deepEqual(
    a1Write.body,
    { add: ["sprint:2026-11-24"], remove: ["sprint:2026-11-16", "sprint:2026-11-09"] },
    "move strips all other sprint labels, leaving the bead in one sprint",
  );
  assert.deepEqual(s.state.tooMany, []);
  assert.deepEqual(s.state.unrouted, []);
  await s.context.close();

  // 4. Move lists EACH failure with project, id, title and reason, while succeeded beads move.
  step = "move lists every failed bead with its reason while moving the rest";
  s = await openScenario({
    sprints: [sprint("2026-11-24", "Sprint W48", "active", { end: "2026-11-29", capacity: 40 })],
    beads: [
      bead(alpha, "a-1", ["sprint:2026-11-16"], { title: "First broken" }),
      bead(alpha, "a-2", ["sprint:2026-11-16"], { title: "Moves fine" }),
      bead(beta, "b-1", ["sprint:2026-11-16"], { title: "Second broken" }),
    ],
    refuseWrite: (w) => {
      if (w.own === "a-1") return { status: 500, error: "tracker is locked" };
      if (w.own === "b-1") return { status: 400, error: "permission denied" };
      return null;
    },
  });
  await banner("sprint:2026-11-16").waitFor();
  await banner("sprint:2026-11-16").getByTestId("orphan-move").click();
  const failBox = banner("sprint:2026-11-16").getByTestId("orphan-move-failures");
  await failBox.waitFor();
  const items = await failBox.getByTestId("orphan-move-failure").allInnerTexts();
  assert.equal(items.length, 2, "lists each failure separately, not only the first");
  assert.match(items[0], /Alpha App.*a-1.*First broken.*tracker is locked/);
  assert.match(items[1], /Beta Tools.*b-1.*Second broken.*permission denied/);
  assert.match(
    await banner("sprint:2026-11-16").innerText(),
    /2 beads outside any sprint/,
    "the bead that succeeded left the orphan banner",
  );
  assert.deepEqual(s.state.unrouted, []);
  await s.context.close();

  // 5. Tracker that cannot edit labels (bd): listed with reason and never moved; adopt still works.
  step = "bd tracker beads are listed with the reason and not moved, while br beads move and adopt works";
  s = await openScenario({
    sprints: [sprint("2026-11-24", "Sprint W48", "active", { end: "2026-11-29", capacity: 40 })],
    projects: [alpha, gamma],
    beads: [
      bead(alpha, "a-1", ["sprint:2026-11-16"], { title: "Movable br task" }),
      bead(gamma, "g-1", ["sprint:2026-11-16"], { title: "Uneditable bd task" }),
      bead(gamma, "g-2", ["sprint:2026-11-09"], { title: "Only bd in this orphan" }),
    ],
  });
  await banner("sprint:2026-11-16").waitFor();
  // Mixed banner: lists gamma:g-1 with reason, offers move for alpha:a-1.
  const mixedUneditable = banner("sprint:2026-11-16").getByTestId("orphan-uneditable");
  await eventually(async () => (await mixedUneditable.count()) === 1, "the bd beads are listed with the reason");
  assert.match(await mixedUneditable.innerText(), /labels cannot be edited on a bd project/i);
  assert.match(await mixedUneditable.innerText(), /Gamma Legacy.*g-1.*Uneditable bd task/);
  assert.equal(await banner("sprint:2026-11-16").getByTestId("orphan-move").count(), 1, "move offered for the br bead");

  // bd-only banner: lists gamma:g-2 with reason, NO move button, HAS adopt button.
  const bdOnly = banner("sprint:2026-11-09");
  assert.equal(await bdOnly.getByTestId("orphan-move").count(), 0, "no move when all beads are bd");
  assert.equal(await bdOnly.getByTestId("orphan-adopt").count(), 1, "adopt still works for a bd-only orphan");
  assert.match(await bdOnly.getByTestId("orphan-uneditable").innerText(), /Gamma Legacy.*g-2.*Only bd in this orphan/);

  // Click Move on mixed banner -> only alpha:a-1 is written, gamma:g-1 is untouched, move button disappears.
  await banner("sprint:2026-11-16").getByTestId("orphan-move").click();
  await eventually(
    async () => (await banner("sprint:2026-11-16").getByTestId("orphan-move").count()) === 0,
    "move disappears once only bd beads remain",
  );
  assert.deepEqual(
    s.state.writes.map((w) => `${w.projectId}/${w.own}`),
    ["alpha/a-1"],
    "only the br bead was moved; the bd bead was never written",
  );
  assert.match(await banner("sprint:2026-11-16").innerText(), /1 bead outside any sprint/);
  assert.deepEqual(s.state.unrouted, []);
  await s.context.close();

  // 6. Failed project: banner says list may be incomplete, and after moving no message claims nothing is left.
  step = "failed project warns list may be incomplete and move never claims nothing is left";
  s = await openScenario({
    sprints: [sprint("2026-11-24", "Sprint W48", "active", { end: "2026-11-29", capacity: 40 })],
    beads: [bead(alpha, "a-1", ["sprint:2026-11-16"])],
    failed: [{ id: beta.id, name: beta.name, error: "tracker unreadable" }],
  });
  await banner("sprint:2026-11-16").waitFor();
  const incompleteNote = banner("sprint:2026-11-16").getByTestId("orphan-incomplete-note");
  await incompleteNote.waitFor();
  assert.match(await incompleteNote.innerText(), /Beta Tools failed to load.*may be incomplete/);
  await banner("sprint:2026-11-16").getByTestId("orphan-move").click();
  await banner("sprint:2026-11-16").waitFor({ state: "detached" });
  const partialNote = page.getByTestId("orphan-partial-move-note");
  await eventually(async () => (await partialNote.count()) === 1, "an emptied banner leaves a note that the list may be incomplete");
  const partialText = await partialNote.innerText();
  assert.match(partialText, /Beta Tools failed to load.*other beads may still carry sprint:2026-11-16/);
  assert.ok(!/nothing (is )?left|all moved|none left/i.test(partialText), "never claims nothing is left");
  assert.deepEqual(s.state.unrouted, []);
  await s.context.close();

  // 7. Viewer mode via the viewer-mode cookie disables both actions and prevents writes/prefill.
  step = "viewer mode disables both move and adopt actions";
  s = await openScenario({
    sprints: [sprint("2026-11-24", "Sprint W48", "active", { end: "2026-11-29", capacity: 40 })],
    beads: [bead(alpha, "a-1", ["sprint:2026-11-16"])],
    readOnlyCookie: true,
  });
  await page.getByRole("button", { name: "Read Only Mode", exact: true }).waitFor();
  await banner("sprint:2026-11-16").waitFor();
  const roMove = banner("sprint:2026-11-16").getByTestId("orphan-move");
  const roAdopt = banner("sprint:2026-11-16").getByTestId("orphan-adopt");
  assert.equal(await roMove.isDisabled(), true, "move disabled in viewer mode");
  assert.equal(await roAdopt.isDisabled(), true, "adopt disabled in viewer mode");
  const startBefore = await createRow().getByLabel("New sprint start date").inputValue();
  await roMove.click({ force: true });
  await roAdopt.click({ force: true });
  assert.equal(
    await createRow().getByLabel("New sprint start date").inputValue(),
    startBefore,
    "force-clicking disabled adopt does not prefill the create row",
  );
  assert.deepEqual(s.state.writes, [], "no label write in viewer mode");
  assert.deepEqual(s.state.sprintWrites, [], "no sprint write in viewer mode");
  assert.deepEqual(s.state.unrouted, []);
  await s.context.close();
}

async function serverHalf() {
  try {
    execFileSync(BR, ["--version"], { stdio: "ignore" });
  } catch {
    assert.fail("the real-server half needs br on PATH (or BR_BIN)");
  }
  step = "real server: throwaway br tracker for adopt and move";
  const br = (dir, args) => execFileSync(BR, args, { cwd: dir, encoding: "utf8" });
  const labelsOf = (dir, id) => [...(JSON.parse(br(dir, ["show", id, "--json"]))[0].labels ?? [])].sort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scotty-orphans-"));
  const activeStart = "2031-04-21";
  const orphanMoveDate = "2031-04-07";
  const orphanAdoptDate = "2031-04-14";
  let projectId;
  const context = await browser.newContext({ viewport: { width: 1360, height: 960 } });
  try {
    execFileSync("git", ["init", "-q"], { cwd: dir });
    br(dir, ["init", "--prefix", "orp"]);
    const createBead = (title, labels) => {
      const id = JSON.parse(br(dir, ["create", title, "--json"])).id;
      if (labels.length > 0) br(dir, ["label", "add", id, "-l", labels.join(",")]);
      return id;
    };
    const activeBead = createBead("Already in active sprint", [`sprint:${activeStart}`, "size:S"]);
    const moveBead1 = createBead("Orphan move one", [`sprint:${orphanMoveDate}`, "sprint:extra"]);
    const moveBead2 = createBead("Orphan move two", [`sprint:${orphanMoveDate}`]);
    const adoptBead = createBead("Orphan adopt target", [`sprint:${orphanAdoptDate}`]);

    const added = await fetch(`${base}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: dir }),
    });
    assert.equal(added.status, 201, `register ${dir}: ${await added.clone().text()}`);
    projectId = (await added.json()).id;

    const made = await fetch(`${base}/api/sprints`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Orphan Active", start: activeStart, end: "2031-04-27", capacity: 20 }),
    });
    assert.equal(made.status, 201, `create active sprint: ${await made.clone().text()}`);
    const started = await fetch(`${base}/api/sprints/${activeStart}/start`, { method: "POST" });
    assert.equal(started.status, 200, `start active sprint: ${await started.clone().text()}`);

    page = await context.newPage();
    page.setDefaultTimeout(10_000);

    const labelPath = new RegExp(`^/api/p/([^/]+)/beads/([^/]+)/labels$`);
    const sent = [];
    const answered = [];
    let open = 0;
    let overlap = false;
    page.on("request", (r) => {
      const m = new URL(r.url()).pathname.match(labelPath);
      if (r.method() !== "POST" || !m) return;
      sent.push({ projectId: m[1], own: decodeURIComponent(m[2]) });
      open += 1;
      if (open > 1) overlap = true;
    });
    page.on("response", (r) => {
      if (r.request().method() !== "POST" || !labelPath.test(new URL(r.url()).pathname)) return;
      open -= 1;
      answered.push(r.status());
    });

    const modeRes = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/viewer-mode");
    await page.goto(`${base}/sprints`);
    assert.equal((await (await modeRes).json()).readOnly, false, "real-server half needs an editing launch");

    // 1. Adopt against real server: prefill writes nothing before confirm; confirm creates sprint only.
    step = "real server: adopt prefills and creates sprint on confirm";
    await banner(`sprint:${orphanAdoptDate}`).waitFor();
    await eventually(
      () => banner(`sprint:${orphanAdoptDate}`).getByTestId("orphan-adopt").isEnabled(),
      "adopt button enabled after viewer mode resolves",
    );
    await banner(`sprint:${orphanAdoptDate}`).getByTestId("orphan-adopt").click();
    await eventually(
      async () => (await createRow().getByLabel("New sprint start date").inputValue()) === orphanAdoptDate,
      "adopt prefilled create row start date",
    );
    assert.equal(await createRow().getByLabel("New sprint end date").inputValue(), "2031-04-20", "7-day length from active sprint");
    assert.equal(await createRow().getByLabel("New sprint capacity").inputValue(), "", "capacity blank");

    const beforeConfirm = await (await fetch(`${base}/api/sprints`)).json();
    assert.ok(
      !beforeConfirm.sprints.some((sp) => sp.id === orphanAdoptDate),
      "nothing written to sprints store before confirmation",
    );

    await createRow().getByRole("button", { name: "Create sprint", exact: true }).click();
    await banner(`sprint:${orphanAdoptDate}`).waitFor({ state: "detached" });
    await plannedSec().locator(`[data-sprint-id="${orphanAdoptDate}"]`).waitFor();
    const afterConfirm = await (await fetch(`${base}/api/sprints`)).json();
    assert.ok(afterConfirm.sprints.some((sp) => sp.id === orphanAdoptDate), "adopted sprint saved on server");
    assert.deepEqual(labelsOf(dir, adoptBead), [`sprint:${orphanAdoptDate}`], "adopt did not touch tracker labels");

    // 2. Move against real server: both beads in one project move one after another into activeSprint.
    step = "real server: move relabels both beads sequentially in the throwaway tracker";
    await banner(`sprint:${orphanMoveDate}`).waitFor();
    await banner(`sprint:${orphanMoveDate}`).getByTestId("orphan-move").click();
    await banner(`sprint:${orphanMoveDate}`).waitFor({ state: "detached", timeout: 20_000 });

    // The page can drop the banner before Node has seen the second response event, so wait for it.
    await eventually(() => answered.length === 2, "both label writes answered");
    assert.equal(overlap, false, "writes to the throwaway tracker never overlapped");
    assert.deepEqual(answered, [200, 200], "both label writes succeeded");
    assert.ok(sent.every((w) => w.projectId === projectId), "writes touched only the registered throwaway project");
    assert.deepEqual(sent.map((w) => w.own).sort(), [moveBead1, moveBead2].sort());
    assert.deepEqual(labelsOf(dir, moveBead1), [`sprint:${activeStart}`], "moveBead1 moved and lost sprint:extra too");
    assert.deepEqual(labelsOf(dir, moveBead2), [`sprint:${activeStart}`], "moveBead2 moved to active sprint");
    assert.deepEqual(labelsOf(dir, activeBead), [`size:S`, `sprint:${activeStart}`], "existing active bead untouched");
    return true;
  } finally {
    await context.close();
    await fetch(`${base}/api/sprints/${orphanAdoptDate}`, { method: "DELETE" }).catch(() => {});
    if (projectId) await fetch(`${base}/api/projects/${projectId}`, { method: "DELETE" }).catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

try {
  const ran = [];
  if (half !== "server") {
    await fixtureHalf();
    ran.push("adopt valid dates only + prefill without writing, move active-only, serial per project / parallel across projects, each failure listed, bd listed and not moved, failed project incomplete notice, viewer mode");
  }
  if (half !== "fixtures" && (await serverHalf())) {
    ran.push("real server: adopt and move against throwaway br tracker");
  }
  console.log(`PASS sprint orphans: ${ran.join("; ")}`);
} catch (error) {
  console.error(`FAIL at step "${step}": ${error.stack ?? error}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
