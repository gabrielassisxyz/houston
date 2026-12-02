// Shared API responders for browser tests.
//
// Every script under scripts/ that intercepts an /api/ route answers the same
// five reads from here: capabilities, the work snapshot summary, the viewer
// mode, the all-projects beads and the sprints list. The last two are what the
// project switcher and the sprint menu add to the board pages; the first three
// are what the navigation frame adds to every page. A request no responder
// knows fails with its method and path in the message, so a new request fails
// by name instead of by an unrelated assertion.
//
// The snapshot summary route (GET /api/work/snapshot) does not exist on main
// yet; it lands with hou-0cn.5. The responder below answers the shape that
// bead specifies for the unconfigured case, so scripts already fail by name on
// it and the route's bead only has to change the fixture, not the wiring.
// Where this module and a script disagree, the script's previous behaviour is
// kept: the module only builds bodies, it never decides what a page needs.
import assert from "node:assert/strict";

export const DEFAULT_CAPABILITIES = Object.freeze({
  work: false,
  collect: false,
  humanActor: "reviewer",
  chain: false,
  notes: false,
  obsidianVault: null,
  workRenewCommand: null,
});

export const DEFAULT_POLL_INTERVAL_MS = 300_000;

export function capabilitiesBody(overrides = {}) {
  return { ...DEFAULT_CAPABILITIES, ...overrides };
}

export function viewerModeBody({ readOnly = false } = {}) {
  return { readOnly: Boolean(readOnly) };
}

export function snapshotBody({ available = false, pathId = null, reason = "unconfigured" } = {}) {
  if (available) return { available: true, pathId, revision: "test-revision", generatedAt: "2026-09-01T00:00:00Z" };
  return { available: false, pathId, reason };
}

export function allBeadsBody({
  beads = [],
  projects = [],
  failed = [],
  readOnly = false,
  humanActor = "reviewer",
  humanAllowlist = ["reviewer"],
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
} = {}) {
  return {
    beads,
    meta: { kind: "all", readOnly, humanActor, humanAllowlist, pollIntervalMs, projects, failed },
  };
}

export function sprintsBody({ sprints = [] } = {}) {
  return { sprints: structuredClone(sprints) };
}

// The exact message an unknown request fails with. It always carries the
// method and the path, so the failure names the request.
export function unexpectedError(method, path) {
  return `unexpected ${method} ${path}`;
}

// Answer one of the five shared reads. Returns true when the path was
// handled, false when the caller must keep looking. Non-GET methods are never
// handled here: writes belong to the script's own fixtures.
export async function answerShared(route, { readOnly = false, capabilities, snapshot, allBeads, sprints } = {}) {
  const request = route.request();
  const method = request.method();
  const path = new URL(request.url()).pathname;
  if (method !== "GET") return false;
  if (path === "/api/capabilities") {
    await route.fulfill({ json: capabilitiesBody(capabilities) });
    return true;
  }
  if (path === "/api/work/snapshot") {
    await route.fulfill({ json: snapshotBody(snapshot) });
    return true;
  }
  if (path === "/api/viewer-mode") {
    await route.fulfill({ json: viewerModeBody({ readOnly }) });
    return true;
  }
  if (path === "/api/all/beads") {
    await route.fulfill({ json: allBeadsBody(allBeads ?? {}) });
    return true;
  }
  if (path === "/api/sprints") {
    await route.fulfill({ json: sprintsBody(sprints ?? {}) });
    return true;
  }
  return false;
}

// Fail an unknown request by name. Every shared fallback ends here.
// Every unknown request answered so far, as "METHOD path". The 500 alone does not fail a
// script: a page may tolerate it, or trip an unrelated assertion over it, which is the
// failure this module exists to replace. So the process reports them on exit and exits 1.
const unknownSeen = [];
process.on("exit", (code) => {
  if (unknownSeen.length === 0) return;
  console.error(`FAIL: ${unknownSeen.map((r) => `unexpected ${r}`).join("; ")}`);
  if (code === 0) process.exitCode = 1;
});

export async function failUnknown(route) {
  const request = route.request();
  const method = request.method();
  const path = new URL(request.url()).pathname;
  unknownSeen.push(`${method} ${path}`);
  await route.fulfill({ status: 500, json: { error: unexpectedError(method, path) } });
}

// Hand back, and forget, the unknown requests seen so far: for a test that provokes them
// on purpose, so they do not fail it on exit.
export function takeUnknown() {
  return unknownSeen.splice(0, unknownSeen.length);
}

// Assert a recorded list of requests holds no unknown failure. Used by the
// new responder test and available to every script.
export function assertNoUnknown(requests) {
  const unknown = requests.filter((r) => String(r).startsWith("UNROUTED") || String(r).includes("unexpected"));
  assert.deepEqual(unknown, [], `no unknown API request, saw ${JSON.stringify(unknown)}`);
}
