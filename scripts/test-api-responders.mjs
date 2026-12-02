// The shared responders fail an unknown request by name.
//
// Every browser script answers the five shared reads from
// scripts/lib/api-responders.mjs and fails anything else with its method and
// path. This test proves that contract directly: it installs the shared
// answers, asks for a path no responder knows, and asserts the failure names
// the method and the path.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chromium } from "playwright";
import {
  answerShared,
  allBeadsBody,
  capabilitiesBody,
  failUnknown,
  snapshotBody,
  sprintsBody,
  takeUnknown,
  viewerModeBody,
} from "./lib/api-responders.mjs";

const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, "Set SCOTTY_TEST_URL to an isolated server started from the current build");

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);

  // Fallback first so the specific answers below override it, the same order
  // every converted script uses.
  await page.route("**/api/**", (route) => failUnknown(route));
  await page.route("**/api/capabilities", (route) =>
    route.fulfill({ json: capabilitiesBody() }),
  );
  await page.route("**/api/viewer-mode", (route) => route.fulfill({ json: viewerModeBody({ readOnly: false }) }));
  await page.route("**/api/all/beads", (route) =>
    route.fulfill({
      json: allBeadsBody({ beads: [], projects: [], failed: [], readOnly: false }),
    }),
  );
  await page.route("**/api/sprints", (route) => route.fulfill({ json: sprintsBody() }));
  await page.route("**/api/work/snapshot", (route) =>
    route.fulfill({ json: snapshotBody() }),
  );

  // The five shared reads answer from fixtures. Fetch in the page so the
  // routes above intercept it; page.request would bypass page.route.
  async function getInPage(path) {
    return page.evaluate(async (url) => {
      const res = await fetch(url);
      return { status: res.status, body: await res.json() };
    }, `${base}${path}`);
  }
  async function postInPage(path) {
    return page.evaluate(async (url) => {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      return { status: res.status, body: await res.json() };
    }, `${base}${path}`);
  }
  // The five shared reads answer from fixtures.
  for (const path of ["/api/capabilities", "/api/viewer-mode", "/api/all/beads", "/api/sprints", "/api/work/snapshot"]) {
    const res = await getInPage(path);
    assert.equal(res.status, 200, `${path} answers 200`);
  }
  assert.deepEqual((await getInPage("/api/capabilities")).body, { work: false, collect: false, humanActor: "reviewer", chain: false, notes: false, obsidianVault: null, workRenewCommand: null }, "capabilities answers the shared shape");
  assert.deepEqual((await getInPage("/api/viewer-mode")).body, { readOnly: false }, "viewer-mode answers the shared shape");
  assert.deepEqual((await getInPage("/api/all/beads")).body.meta.kind, "all", "all-beads answers the shared kind");
  assert.deepEqual((await getInPage("/api/sprints")).body, { sprints: [] }, "sprints answers the shared shape");
  assert.deepEqual((await getInPage("/api/work/snapshot")).body, { available: false, pathId: null, reason: "unconfigured" }, "snapshot answers the shared unconfigured shape");

  // answerShared agrees with the routes above for a known path.
  {
    let fulfilled = null;
    const fake = {
      request: () => ({ method: () => "GET", url: () => `${base}/api/viewer-mode` }),
      fulfill: async (arg) => {
        fulfilled = arg;
      },
    };
    assert.equal(await answerShared(fake, { readOnly: false }), true, "answerShared handles viewer-mode");
    assert.deepEqual(fulfilled.json, { readOnly: false }, "answerShared answers viewer-mode from fixtures");
  }

  // An unknown request fails with its method and path in the message.
  // The expected strings are literals, not built with unexpectedError(), so
  // breaking the shared message turns this test red.
  const unknownPath = "/api/work/unknown-from-responder-test";
  const res = await getInPage(unknownPath);
  assert.equal(res.status, 500, "an unknown request fails");
  assert.equal(res.body.error, `unexpected GET ${unknownPath}`, "the failure names the method and the path");

  const post = await postInPage(unknownPath);
  assert.equal(post.status, 500, "an unknown write fails too");
  assert.equal(post.body.error, `unexpected POST ${unknownPath}`, "a write failure names the method and the path");
  // Both were recorded, so a script that tolerated the 500 would still fail on exit.
  assert.deepEqual(takeUnknown(), [`GET ${unknownPath}`, `POST ${unknownPath}`], "unknown requests are recorded by name");

  // A script that saw an unknown request exits non-zero naming it, even when nothing in the
  // script looked at the answer.
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", [
    `import { failUnknown } from ${JSON.stringify(new URL("./lib/api-responders.mjs", import.meta.url).href)};`,
    `await failUnknown({ request: () => ({ method: () => "GET", url: () => "http://127.0.0.1/api/never-routed" }), fulfill: async () => {} });`,
  ].join("\n")], { encoding: "utf8" });
  assert.equal(child.status, 1, "a script with an unknown request exits 1");
  assert.match(child.stderr, /unexpected GET \/api\/never-routed/, "its exit names the method and the path");

  await context.close();
  console.log("PASS shared API responders: the five reads answer, an unknown request fails by name");
} finally {
  await browser.close();
}
