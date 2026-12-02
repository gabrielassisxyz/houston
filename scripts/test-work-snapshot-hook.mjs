// Browser tests for hooks/use-work-snapshot.ts in real Chromium via Playwright.
//
// No app page mounts the hook yet (hou-0cn.10 and hou-0cn.13 are the first
// consumers), so this script compiles the hook together with the real
// FrameCapabilitiesProvider (`components/shell/frame-capabilities.tsx`),
// `hooks/use-capabilities.ts` and `lib/api-client.ts` into a throwaway bundle
// in os.tmpdir() and serves a test-only harness page via Playwright route
// interception on the isolated server's origin. No app route is added and no
// existing page is touched.
//
// Covers every acceptance criterion and test case:
// - all five hook states (unconfigured, loading, ready, historical, unavailable);
// - single ["capabilities"] subscription even with multiple hook consumers;
// - two 304 answers in a row keeping `ready`, and a 304 after failure returning `ready`;
// - failed capabilities giving `unavailable` (not endless `loading`) and recovering on tick;
// - pathId change discarding held data and cached details;
// - `work` turning false discarding held data;
// - focus during an in-flight fetch deduplicating without flickering or racing;
// - available: false never stored in the incident detail cache;
// - historical snapshot opening a previously cached detail (marked historical) and
//   refusing an uncached one with the exact message and zero server fetches;
// - a good read with a new revision dropping details cached for the older revision.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { chromium } from "playwright";
import {
  answerShared,
  capabilitiesBody,
  failUnknown,
  snapshotBody,
  takeUnknown,
} from "./lib/api-responders.mjs";

const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, "Set SCOTTY_TEST_URL to an isolated server started from the current build");

const require = createRequire(import.meta.url);
const { webpack } = require("next/dist/compiled/webpack/webpack.js");

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HARNESS_PATH = "/__work-snapshot-hook-harness";
const HISTORICAL_DETAIL_MSG =
  "Detalhe indisponível: o snapshot não pôde ser lido e este incidente não tinha sido aberto antes.";

const SOURCE_FILES = [
  "lib/api-client.ts",
  "hooks/use-capabilities.ts",
  "components/shell/frame-capabilities.tsx",
  "hooks/use-work-snapshot.ts",
];

function transpileTo(srcRoot, outRoot, relPath) {
  const fullSrc = path.join(srcRoot, relPath);
  const source = fs.readFileSync(fullSrc, "utf8");
  const isTsx = relPath.endsWith(".tsx");
  const outRel = relPath.replace(/\.tsx?$/, ".js");
  const fullOut = path.join(outRoot, outRel);
  fs.mkdirSync(path.dirname(fullOut), { recursive: true });
  const result = ts.transpileModule(source, {
    fileName: fullSrc,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2020,
      jsx: isTsx ? ts.JsxEmit.ReactJSX : ts.JsxEmit.Preserve,
      esModuleInterop: true,
    },
  });
  fs.writeFileSync(fullOut, result.outputText, "utf8");
}

function buildHarnessBundle(tmpDir) {
  for (const rel of SOURCE_FILES) {
    transpileTo(REPO_ROOT, tmpDir, rel);
  }
  const entryPath = path.join(tmpDir, "harness-entry.jsx");
  const entrySource = [
    'import * as React from "react";',
    'import { createRoot } from "react-dom/client";',
    'import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";',
    'import { useCapabilities } from "@/hooks/use-capabilities";',
    'import { FrameCapabilitiesProvider } from "@/components/shell/frame-capabilities";',
    'import {',
    '  useWorkSnapshot,',
    '  useWorkIncidentDetail,',
    '  workIncidentQueryKey,',
    '} from "@/hooks/use-work-snapshot";',
    "",
    "const params = new URLSearchParams(window.location.search);",
    'const pollParam = Number(params.get("pollMs") || "30000");',
    "const pollIntervalMs = Number.isFinite(pollParam) && pollParam > 0 ? pollParam : 30000;",
    "",
    "function FrameHost({ children }) {",
    "  const caps = useCapabilities();",
    "  const data = caps.data;",
    "  return (",
    "    <FrameCapabilitiesProvider",
    "      value={{",
    "        caps: {",
    "          work: data?.work ?? false,",
    "          collect: data?.collect ?? false,",
    '          humanActor: data?.humanActor ?? "you",',
    "          chain: data?.chain ?? false,",
    "          notes: data?.notes ?? false,",
    "          obsidianVault: data?.obsidianVault ?? null,",
    "        },",
    "        isPending: caps.isPending,",
    "        isError: caps.isError,",
    "      }}",
    "    >",
    "      {children}",
    "    </FrameCapabilitiesProvider>",
    "  );",
    "}",
    "",
    "function SecondaryConsumer() {",
    "  const snap = useWorkSnapshot({ pollIntervalMs });",
    '  return <div data-testid="secondary-state">{snap.state}</div>;',
    "}",
    "",
    "function Harness() {",
    "  const client = useQueryClient();",
    "  const [selectedKey, setSelectedKey] = React.useState(null);",
    "  const snap = useWorkSnapshot({ pollIntervalMs });",
    "  const detail = useWorkIncidentDetail(selectedKey, { pollIntervalMs });",
    "",
    "  React.useEffect(() => {",
    "    window.__harness = {",
    "      selectKey: (k) => setSelectedKey(k),",
    "      refetchSnapshot: () => snap.refetch(),",
    '      refetchCapabilities: () => client.refetchQueries({ queryKey: ["capabilities"] }),',
    "      triggerFocus: () => window.dispatchEvent(new Event(\"visibilitychange\")),",
    "      capabilitiesObserverCount: () =>",
    '        client.getQueryCache().find({ queryKey: ["capabilities"] })?.getObserversCount() ?? 0,',
    "      cachedDetail: (pathId, revision, key) =>",
    "        client.getQueryData(workIncidentQueryKey(pathId, revision, key)) ?? null,",
    "    };",
    "  }, [client, snap]);",
    "",
    "  return (",
    "    <div>",
    '      <div data-testid="state">{snap.state}</div>',
    '      <div data-testid="fetching">{String(snap.isFetching)}</div>',
    '      <div data-testid="failure-reason">{snap.failureReason ?? ""}</div>',
    '      <div data-testid="path-id">{snap.data?.pathId ?? ""}</div>',
    '      <div data-testid="revision">{snap.data?.revision ?? ""}</div>',
    '      <div data-testid="incident-count">',
    "        {snap.data ? String(snap.data.sources.incidents.records.length) : \"\"}",
    "      </div>",
    '      <div data-testid="detail-state">{detail.state}</div>',
    '      <div data-testid="detail-historical">{String(detail.historical)}</div>',
    '      <div data-testid="detail-message">{detail.message ?? ""}</div>',
    '      <div data-testid="detail-number">{detail.data?.incident.number ?? ""}</div>',
    "      <SecondaryConsumer />",
    "    </div>",
    "  );",
    "}",
    "",
    "const client = new QueryClient({",
    "  defaultOptions: { queries: { refetchOnWindowFocus: true, staleTime: 2000 } },",
    "});",
    'createRoot(document.getElementById("root")).render(',
    "  <QueryClientProvider client={client}>",
    "    <FrameHost>",
    "      <Harness />",
    "    </FrameHost>",
    "  </QueryClientProvider>,",
    ");",
  ].join("\n");

  const entryJs = ts.transpileModule(entrySource, {
    fileName: entryPath,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const compiledEntry = path.join(tmpDir, "harness-entry.js");
  fs.writeFileSync(compiledEntry, entryJs, "utf8");

  return new Promise((resolve, reject) => {
    const compiler = webpack({
      mode: "development",
      devtool: false,
      entry: compiledEntry,
      output: { path: tmpDir, filename: "bundle.js" },
      resolve: {
        alias: { "@": tmpDir },
        extensions: [".js", ".json"],
        modules: [path.join(REPO_ROOT, "node_modules"), "node_modules"],
      },
    });
    compiler.run((err, stats) => {
      compiler.close(() => {});
      if (err) return reject(err);
      if (stats?.hasErrors()) {
        return reject(new Error(stats.toString("errors-only")));
      }
      resolve(fs.readFileSync(path.join(tmpDir, "bundle.js"), "utf8"));
    });
  });
}

function makeGoodSnapshot({ pathId, revision, incidents }) {
  const emptySource = (label) => ({
    label,
    provider: "servicenow",
    status: "ok",
    complete: true,
    last_attempt_at: "2026-11-19T09:10:00-03:00",
    last_success_at: "2026-11-19T09:10:30-03:00",
    error: null,
    source_url: null,
    dropped: 0,
    records: [],
  });
  return {
    available: true,
    pathId,
    revision,
    generatedAt: "2026-11-19T09:11:00-03:00",
    sources: {
      incidents: { ...emptySource("Incidents"), records: incidents },
      changes: emptySource("Changes"),
      work_tracker_stories: emptySource("Stories"),
      work_tracker_bugs: emptySource("Bugs"),
      work_tracker_tasks: emptySource("Tasks"),
      work_tracker_subtasks: emptySource("Subtasks"),
      ritms: emptySource("RITMs"),
      approvals: emptySource("Approvals"),
      pipeline: emptySource("Pipeline"),
      daily_load: { ...emptySource("Daily load"), days: [], dispatch: [], alarms: [] },
      observability_logs: emptySource("Logs"),
      observability_apm: emptySource("APM"),
      observability_monitors: emptySource("Monitors"),
      series: emptySource("Series"),
    },
    comparison: null,
  };
}

function makeIncidentRecord(key, number) {
  return {
    key,
    number,
    title: `Synthetic incident ${number}`,
    state: "In Progress",
    link: null,
    searchText: "",
  };
}

function makeDetailResponse({ pathId, revision, key, number }) {
  return {
    available: true,
    pathId,
    revision,
    generatedAt: "2026-11-19T09:11:00-03:00",
    incident: {
      key,
      number,
      title: `Synthetic incident ${number}`,
      state: "In Progress",
      link: null,
      detail: {
        description: `Synthetic description for ${number}.`,
      },
    },
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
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
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail(`${label}${last ? ` (${last.message})` : ""}`);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "houston-work-hook-"));
const browser = await chromium.launch();

try {
  const bundleCode = await buildHarnessBundle(tmpDir);
  const harnessHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body><div id="root"></div><script src="${HARNESS_PATH}.js"></script></body></html>`;

  async function openHarness({ pollMs = 30_000, apiHandler }) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.route(`**${HARNESS_PATH}*`, (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === `${HARNESS_PATH}.js`) {
        return route.fulfill({ contentType: "application/javascript; charset=utf-8", body: bundleCode });
      }
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: harnessHtml });
    });

    await page.route("**/api/**", async (route) => {
      const handled = await apiHandler(route);
      if (handled) return;
      if (await answerShared(route, {})) return;
      return failUnknown(route);
    });

    await page.goto(`${base}${HARNESS_PATH}?pollMs=${pollMs}`, { waitUntil: "domcontentloaded" });
    await eventually(
      () => page.evaluate(() => Boolean(window.__harness)),
      "harness mounted",
    );

    const readText = (id) => page.getByTestId(id).textContent();
    return { context, page, pageErrors, readText };
  }

  // ------------------------------------------------------------------
  // Case 1: unconfigured -> nothing fetched; work turning false discards held
  // ------------------------------------------------------------------
  {
    let workCap = false;
    let snapshotCalls = 0;
    const seenIfNoneMatch = [];
    const { context, page, pageErrors, readText } = await openHarness({
      apiHandler: async (route) => {
        const req = route.request();
        const pathname = new URL(req.url()).pathname;
        if (pathname === "/api/capabilities") {
          await route.fulfill({ json: capabilitiesBody({ work: workCap }) });
          return true;
        }
        if (pathname === "/api/work/snapshot") {
          snapshotCalls += 1;
          seenIfNoneMatch.push(req.headers()["if-none-match"] ?? null);
          await route.fulfill({
            headers: { ETag: '"rev-1"' },
            json: makeGoodSnapshot({
              pathId: "path-1",
              revision: "rev-1",
              incidents: [makeIncidentRecord("k1", "INC00000001")],
            }),
          });
          return true;
        }
        return false;
      },
    });
    try {
      await eventually(async () => (await readText("state")) === "unconfigured", "case 1: unconfigured");
      assert.equal(snapshotCalls, 0, "case 1: unconfigured fetches nothing");
      assert.equal(await readText("secondary-state"), "unconfigured", "case 1: second consumer agrees");
      assert.equal(
        await page.evaluate(() => window.__harness.capabilitiesObserverCount()),
        1,
        "case 1: exactly one observer on ['capabilities'] across multiple hook consumers",
      );

      // Enable work -> fetches and becomes ready.
      workCap = true;
      await page.evaluate(() => window.__harness.refetchCapabilities());
      await eventually(async () => (await readText("state")) === "ready", "case 1: ready after work=true");
      assert.equal(await readText("path-id"), "path-1", "case 1: holds path-1");
      assert.equal(snapshotCalls, 1, "case 1: fetched once");

      // Turn work back to false -> discards held data immediately.
      workCap = false;
      await page.evaluate(() => window.__harness.refetchCapabilities());
      await eventually(async () => (await readText("state")) === "unconfigured", "case 1: returns to unconfigured");
      assert.equal(await readText("path-id"), "", "case 1: held data discarded when work turns false");

      // Turn work on again -> fresh fetch without stale If-None-Match.
      workCap = true;
      await page.evaluate(() => window.__harness.refetchCapabilities());
      await eventually(
        async () => (await readText("state")) === "ready" && snapshotCalls === 2,
        "case 1: fresh fetch after re-enable",
      );
      assert.equal(seenIfNoneMatch[1], null, "case 1: no stale If-None-Match after work turned false");
      assert.deepEqual(pageErrors, [], "case 1: no uncaught page errors");
    } finally {
      await context.close();
    }
  }

  // ------------------------------------------------------------------
  // Case 2: failed capabilities -> unavailable (never endless loading), then recovers on tick
  // ------------------------------------------------------------------
  {
    let capsCalls = 0;
    let snapshotCalls = 0;
    const { context, pageErrors, readText } = await openHarness({
      pollMs: 150,
      apiHandler: async (route) => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname === "/api/capabilities") {
          capsCalls += 1;
          if (capsCalls === 1) {
            await route.fulfill({ status: 500, json: { error: "capabilities down" } });
          } else {
            await route.fulfill({ json: capabilitiesBody({ work: true }) });
          }
          return true;
        }
        if (pathname === "/api/work/snapshot") {
          snapshotCalls += 1;
          await route.fulfill({
            headers: { ETag: '"rev-cap"' },
            json: makeGoodSnapshot({
              pathId: "path-cap",
              revision: "rev-cap",
              incidents: [makeIncidentRecord("k1", "INC00000001")],
            }),
          });
          return true;
        }
        return false;
      },
    });
    try {
      await eventually(
        async () => (await readText("state")) === "unavailable",
        "case 2: failed capabilities produces unavailable, not endless loading",
      );
      assert.equal(await readText("failure-reason"), "capabilities", "case 2: failure reason is capabilities");
      assert.equal(snapshotCalls, 0, "case 2: snapshot not fetched while capabilities failed");

      // The next tick refetches capabilities and transitions to ready.
      await eventually(
        async () => (await readText("state")) === "ready",
        "case 2: recovers to ready on next capabilities tick",
      );
      assert.ok(capsCalls >= 2, "case 2: capabilities was retried on tick");
      assert.equal(await readText("revision"), "rev-cap", "case 2: snapshot loaded after recovery");
      assert.deepEqual(pageErrors, [], "case 2: no uncaught page errors");
    } finally {
      await context.close();
    }
  }

  // ------------------------------------------------------------------
  // Case 2b: a capabilities refetch that fails after a good answer keeps what
  // the hook holds; only a pathId change or `work` turning false discards it
  // ------------------------------------------------------------------
  {
    let capsCalls = 0;
    let capsFail = false;
    const { context, page, pageErrors, readText } = await openHarness({
      pollMs: 30000,
      apiHandler: async (route) => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname === "/api/capabilities") {
          capsCalls += 1;
          if (capsFail) {
            await route.fulfill({ status: 500, json: { error: "capabilities down" } });
          } else {
            await route.fulfill({ json: capabilitiesBody({ work: true }) });
          }
          return true;
        }
        if (pathname === "/api/work/snapshot") {
          await route.fulfill({
            headers: { ETag: '"rev-keep"' },
            json: makeGoodSnapshot({
              pathId: "path-keep",
              revision: "rev-keep",
              incidents: [makeIncidentRecord("k1", "INC00000001")],
            }),
          });
          return true;
        }
        return false;
      },
    });
    try {
      await eventually(
        async () => (await readText("state")) === "ready",
        "case 2b: ready before the capabilities refetch",
      );
      const callsBefore = capsCalls;
      capsFail = true;
      await page.evaluate(() => window.__harness.refetchCapabilities());
      assert.ok(capsCalls > callsBefore, "case 2b: the capabilities refetch was answered with a failure");
      // Two animation frames let React commit the render the failed refetch scheduled.
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await readText("state"), "ready", "case 2b: a failed capabilities refetch keeps the held snapshot");
      assert.equal(await readText("revision"), "rev-keep", "case 2b: the held revision survives a failed capabilities refetch");
      assert.deepEqual(pageErrors, [], "case 2b: no uncaught page errors");
    } finally {
      await context.close();
    }
  }

  // ------------------------------------------------------------------
  // Case 3: focus during an in-flight fetch (initial load and refetch),
  //         and first-read failure -> unavailable -> recovery
  // ------------------------------------------------------------------
  {
    const gate1 = deferred();
    const gate2 = deferred();
    let snapshotCalls = 0;
    const { context, page, pageErrors, readText } = await openHarness({
      apiHandler: async (route) => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname === "/api/capabilities") {
          await route.fulfill({ json: capabilitiesBody({ work: true }) });
          return true;
        }
        if (pathname === "/api/work/snapshot") {
          snapshotCalls += 1;
          if (snapshotCalls === 1) {
            await gate1.promise;
            await route.fulfill({
              json: snapshotBody({ available: false, pathId: "path-focus", reason: "missing" }),
            });
            return true;
          }
          if (snapshotCalls === 2) {
            await route.fulfill({
              headers: { ETag: '"rev-focus"' },
              json: makeGoodSnapshot({
                pathId: "path-focus",
                revision: "rev-focus",
                incidents: [makeIncidentRecord("k1", "INC00000001")],
              }),
            });
            return true;
          }
          await gate2.promise;
          await route.fulfill({ status: 304, headers: { ETag: '"rev-focus"' } });
          return true;
        }
        return false;
      },
    });
    try {
      await eventually(() => snapshotCalls === 1, "case 3: first snapshot fetch in flight");
      assert.equal(await readText("state"), "loading", "case 3: state is loading while in flight");

      // Dispatch window focus while initial fetch is still open.
      await page.evaluate(() => {
        window.__harness.triggerFocus();
        window.__harness.triggerFocus();
        return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      assert.equal(snapshotCalls, 1, "case 3: focus during in-flight initial fetch does not fire a duplicate request");
      assert.equal(await readText("state"), "loading", "case 3: state stays loading during in-flight focus");

      // First read fails with nothing held -> unavailable.
      gate1.resolve();
      await eventually(async () => (await readText("state")) === "unavailable", "case 3: first read failure -> unavailable");
      assert.equal(await readText("failure-reason"), "missing", "case 3: failure reason is missing");

      // Focus triggers a good read -> ready.
      await page.evaluate(() => window.__harness.triggerFocus());
      await eventually(async () => (await readText("state")) === "ready" && snapshotCalls === 2, "case 3: recovers to ready");
      assert.equal(await readText("revision"), "rev-focus", "case 3: revision held");

      // Start a refetch and fire focus while it is in flight: state stays ready, no duplicate request.
      await page.evaluate(() => window.__harness.triggerFocus());
      await eventually(() => snapshotCalls === 3, "case 3: refetch in flight");
      await page.evaluate(() => {
        window.__harness.triggerFocus();
        return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      assert.equal(snapshotCalls, 3, "case 3: focus during in-flight refetch does not fire a duplicate request");
      assert.equal(await readText("state"), "ready", "case 3: state stays ready while refetch is in flight");

      gate2.resolve();
      await eventually(async () => (await readText("fetching")) === "false", "case 3: refetch settled");
      assert.equal(await readText("state"), "ready", "case 3: still ready after 304 refetch");
      assert.equal(snapshotCalls, 3, "case 3: still three requests total");
      assert.deepEqual(pageErrors, [], "case 3: no uncaught page errors");
    } finally {
      await context.close();
    }
  }

  // ------------------------------------------------------------------
  // Case 4: two 304 in a row keep ready; failure then 304 recovery returns to ready;
  //         empty good read replaces held; pathId change discards held
  // ------------------------------------------------------------------
  {
    const responses = [
      // 1: initial good read
      {
        status: 200,
        headers: { ETag: '"rev-a"' },
        json: makeGoodSnapshot({
          pathId: "path-a",
          revision: "rev-a",
          incidents: [makeIncidentRecord("k1", "INC00000001"), makeIncidentRecord("k2", "INC00000002")],
        }),
      },
      // 2: first 304
      { status: 304, headers: { ETag: '"rev-a"' } },
      // 3: second 304 in a row
      { status: 304, headers: { ETag: '"rev-a"' } },
      // 4: failure with same pathId -> historical
      { status: 200, json: snapshotBody({ available: false, pathId: "path-a", reason: "unreadable" }) },
      // 5: 304 after failure -> returns to ready
      { status: 304, headers: { ETag: '"rev-a"' } },
      // 6: HTTP 500 failure -> historical
      { status: 500, json: { error: "temporary error" } },
      // 7: good empty read -> replaces held data
      {
        status: 200,
        headers: { ETag: '"rev-b"' },
        json: makeGoodSnapshot({ pathId: "path-a", revision: "rev-b", incidents: [] }),
      },
      // 8: failure with a DIFFERENT pathId -> discards held, becomes unavailable
      { status: 200, json: snapshotBody({ available: false, pathId: "path-other", reason: "missing" }) },
      // 9: next read after discard must NOT send If-None-Match
      {
        status: 200,
        headers: { ETag: '"rev-c"' },
        json: makeGoodSnapshot({
          pathId: "path-other",
          revision: "rev-c",
          incidents: [makeIncidentRecord("k9", "INC00000009")],
        }),
      },
    ];
    let idx = 0;
    const seenIfNoneMatch = [];

    const { context, page, pageErrors, readText } = await openHarness({
      apiHandler: async (route) => {
        const req = route.request();
        const pathname = new URL(req.url()).pathname;
        if (pathname === "/api/capabilities") {
          await route.fulfill({ json: capabilitiesBody({ work: true }) });
          return true;
        }
        if (pathname === "/api/work/snapshot") {
          seenIfNoneMatch.push(req.headers()["if-none-match"] ?? null);
          const next = responses[idx];
          assert.ok(next, `case 4: unexpected snapshot fetch #${idx + 1}`);
          idx += 1;
          await route.fulfill(next);
          return true;
        }
        return false;
      },
    });
    try {
      // 1: initial good read
      await eventually(async () => (await readText("state")) === "ready" && idx === 1, "case 4.1: ready");
      assert.equal(seenIfNoneMatch[0], null, "case 4.1: initial read sends no If-None-Match");
      assert.equal(await readText("incident-count"), "2", "case 4.1: 2 incidents held");

      // 2: first 304 via focus
      await page.evaluate(() => window.__harness.triggerFocus());
      await eventually(() => idx === 2, "case 4.2: first 304 fetched");
      await eventually(async () => (await readText("fetching")) === "false", "case 4.2: settled");
      assert.equal(seenIfNoneMatch[1], '"rev-a"', "case 4.2: sends If-None-Match for rev-a");
      assert.equal(await readText("state"), "ready", "case 4.2: first 304 keeps state ready");
      assert.equal(await readText("incident-count"), "2", "case 4.2: held data preserved");

      // 3: second 304 in a row via focus
      await page.evaluate(() => window.__harness.triggerFocus());
      await eventually(() => idx === 3, "case 4.3: second 304 fetched");
      await eventually(async () => (await readText("fetching")) === "false", "case 4.3: settled");
      assert.equal(seenIfNoneMatch[2], '"rev-a"', "case 4.3: sends If-None-Match for rev-a");
      assert.equal(await readText("state"), "ready", "case 4.3: two 304s in a row keep state ready");

      // 4: failure with same pathId -> historical
      await page.evaluate(() => window.__harness.triggerFocus());
      await eventually(async () => (await readText("state")) === "historical", "case 4.4: becomes historical");
      assert.equal(await readText("failure-reason"), "unreadable", "case 4.4: failure reason recorded");
      assert.equal(await readText("revision"), "rev-a", "case 4.4: keeps rev-a held");
      assert.equal(await readText("incident-count"), "2", "case 4.4: keeps 2 incidents held");

      // 5: 304 after failure -> returns to ready
      await page.evaluate(() => window.__harness.triggerFocus());
      await eventually(async () => (await readText("state")) === "ready" && idx === 5, "case 4.5: 304 recovers to ready");
      assert.equal(seenIfNoneMatch[4], '"rev-a"', "case 4.5: sends If-None-Match even from historical");
      assert.equal(await readText("failure-reason"), "", "case 4.5: failure reason cleared");

      // 6: HTTP 500 -> historical
      await page.evaluate(() => window.__harness.triggerFocus());
      await eventually(async () => (await readText("state")) === "historical" && idx === 6, "case 4.6: 500 -> historical");
      assert.equal(await readText("failure-reason"), "http_error", "case 4.6: http_error recorded");
      assert.equal(await readText("incident-count"), "2", "case 4.6: held data preserved on 500");

      // 7: good empty read replaces held data
      await page.evaluate(() => window.__harness.triggerFocus());
      await eventually(async () => (await readText("state")) === "ready" && idx === 7, "case 4.7: empty good read -> ready");
      assert.equal(await readText("revision"), "rev-b", "case 4.7: revision updated to rev-b");
      assert.equal(await readText("incident-count"), "0", "case 4.7: empty read replaced held 2 incidents");

      // 8: failure with a different pathId -> discards held, becomes unavailable
      await page.evaluate(() => window.__harness.triggerFocus());
      await eventually(
        async () => (await readText("state")) === "unavailable" && idx === 8,
        "case 4.8: pathId change on failure discards held -> unavailable",
      );
      assert.equal(await readText("path-id"), "", "case 4.8: held pathId discarded");
      assert.equal(await readText("revision"), "", "case 4.8: held revision discarded");

      // 9: recovery on the new pathId sends no If-None-Match
      await page.evaluate(() => window.__harness.triggerFocus());
      await eventually(async () => (await readText("state")) === "ready" && idx === 9, "case 4.9: ready on path-other");
      assert.equal(seenIfNoneMatch[8], null, "case 4.9: no If-None-Match sent after pathId discard");
      assert.equal(await readText("path-id"), "path-other", "case 4.9: new pathId active");
      assert.equal(await readText("incident-count"), "1", "case 4.9: new data loaded");
      assert.deepEqual(pageErrors, [], "case 4: no uncaught page errors");
    } finally {
      await context.close();
    }
  }

  // ------------------------------------------------------------------
  // Case 5: incident detail — available:false never stored, historical snapshot
  //         with one opened before and one not, and new revision drops older details
  // ------------------------------------------------------------------
  {
    let snapshotMode = "r1";
    const detailCalls = [];
    const { context, page, pageErrors, readText } = await openHarness({
      apiHandler: async (route) => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname === "/api/capabilities") {
          await route.fulfill({ json: capabilitiesBody({ work: true }) });
          return true;
        }
        if (pathname === "/api/work/snapshot") {
          if (snapshotMode === "r1") {
            await route.fulfill({
              headers: { ETag: '"rev-1"' },
              json: makeGoodSnapshot({
                pathId: "path-d",
                revision: "rev-1",
                incidents: [
                  makeIncidentRecord("k1", "INC00000001"),
                  makeIncidentRecord("k2", "INC00000002"),
                  makeIncidentRecord("k3", "INC00000003"),
                ],
              }),
            });
          } else if (snapshotMode === "fail-same-path") {
            await route.fulfill({
              json: snapshotBody({ available: false, pathId: "path-d", reason: "unreadable" }),
            });
          } else if (snapshotMode === "r2") {
            await route.fulfill({
              headers: { ETag: '"rev-2"' },
              json: makeGoodSnapshot({
                pathId: "path-d",
                revision: "rev-2",
                incidents: [makeIncidentRecord("k1", "INC00000001")],
              }),
            });
          }
          return true;
        }
        if (pathname.startsWith("/api/work/incidents/")) {
          const key = decodeURIComponent(pathname.slice("/api/work/incidents/".length));
          detailCalls.push(key);
          if (key === "k1") {
            await route.fulfill({
              json: makeDetailResponse({
                pathId: "path-d",
                revision: snapshotMode === "r2" ? "rev-2" : "rev-1",
                key: "k1",
                number: "INC00000001",
              }),
            });
            return true;
          }
          if (key === "k3") {
            // Answer with available: false — must NEVER be stored as a detail!
            await route.fulfill({
              json: { available: false, pathId: "path-d", reason: "unreadable" },
            });
            return true;
          }
          if (key === "k4") {
            // Even with a decoy incident object beside available: false, never store it.
            await route.fulfill({
              json: {
                available: false,
                pathId: "path-d",
                revision: "rev-1",
                reason: "unreadable",
                incident: {
                  key: "k4",
                  number: "INC00000004",
                  title: "Decoy",
                  state: "New",
                  link: null,
                },
              },
            });
            return true;
          }
          await route.fulfill({ status: 404, json: { missing: true } });
          return true;
        }
        return false;
      },
    });
    try {
      await eventually(async () => (await readText("state")) === "ready", "case 5: snapshot ready");

      // Open k1 while ready -> fetched and cached.
      await page.evaluate(() => window.__harness.selectKey("k1"));
      await eventually(
        async () => (await readText("detail-state")) === "ready" && (await readText("detail-number")) === "INC00000001",
        "case 5: k1 detail loaded",
      );
      assert.equal(await readText("detail-historical"), "false", "case 5: k1 not historical while ready");
      assert.ok(
        await page.evaluate(() => window.__harness.cachedDetail("path-d", "rev-1", "k1") !== null),
        "case 5: k1 detail cached under (path-d, rev-1, k1)",
      );

      // Open k3 and k4 which answer available: false -> never stored in detail cache!
      await page.evaluate(() => window.__harness.selectKey("k3"));
      await eventually(
        async () => (await readText("detail-state")) === "unavailable",
        "case 5: k3 available:false -> unavailable",
      );
      assert.equal(
        await page.evaluate(() => window.__harness.cachedDetail("path-d", "rev-1", "k3")),
        null,
        "case 5: available:false answer is never stored as an incident detail",
      );
      await page.evaluate(() => window.__harness.selectKey("k4"));
      await eventually(
        async () =>
          (await readText("detail-state")) === "unavailable" &&
          detailCalls.includes("k4"),
        "case 5: k4 available:false with decoy payload -> unavailable",
      );
      assert.equal(
        await page.evaluate(() => window.__harness.cachedDetail("path-d", "rev-1", "k4")),
        null,
        "case 5: available:false with decoy incident payload is never stored",
      );

      // Transition snapshot to historical (same pathId).
      snapshotMode = "fail-same-path";
      await page.evaluate(() => window.__harness.triggerFocus());
      await eventually(async () => (await readText("state")) === "historical", "case 5: snapshot historical");

      const callsBeforeHistorical = detailCalls.length;

      // Open k1 (opened before) while historical -> serves cached detail marked historical, zero fetches.
      await page.evaluate(() => window.__harness.selectKey("k1"));
      await eventually(
        async () => (await readText("detail-state")) === "historical",
        "case 5: cached k1 opens in historical state",
      );
      assert.equal(await readText("detail-historical"), "true", "case 5: k1 marked historical");
      assert.equal(await readText("detail-number"), "INC00000001", "case 5: cached k1 data displayed");
      assert.equal(await readText("detail-message"), "", "case 5: no unavailable message for cached k1");
      assert.equal(detailCalls.length, callsBeforeHistorical, "case 5: zero server fetch for cached k1 while historical");

      // Open k2 (NOT opened before) while historical -> exact unavailable message, zero fetches.
      await page.evaluate(() => window.__harness.selectKey("k2"));
      await eventually(
        async () => (await readText("detail-state")) === "unavailable",
        "case 5: uncached k2 unavailable while historical",
      );
      assert.equal(await readText("detail-historical"), "true", "case 5: uncached k2 marked historical");
      assert.equal(await readText("detail-message"), HISTORICAL_DETAIL_MSG, "case 5: exact unavailable detail message");
      assert.equal(await readText("detail-number"), "", "case 5: no detail data for uncached k2");
      assert.equal(detailCalls.length, callsBeforeHistorical, "case 5: zero server fetch for uncached k2 while historical");

      // Open k3 (previously answered available: false) while historical -> still uncached!
      await page.evaluate(() => window.__harness.selectKey("k3"));
      await eventually(
        async () => (await readText("detail-state")) === "unavailable",
        "case 5: k3 remains uncached while historical",
      );
      assert.equal(await readText("detail-message"), HISTORICAL_DETAIL_MSG, "case 5: k3 shows unavailable message");

      // Recover with a new revision rev-2 -> drops cached details from rev-1.
      snapshotMode = "r2";
      await page.evaluate(() => window.__harness.selectKey(null));
      await page.evaluate(() => window.__harness.triggerFocus());
      await eventually(
        async () => (await readText("state")) === "ready" && (await readText("revision")) === "rev-2",
        "case 5: recovers with rev-2",
      );
      assert.equal(
        await page.evaluate(() => window.__harness.cachedDetail("path-d", "rev-1", "k1")),
        null,
        "case 5: good read with new revision drops older revision details",
      );
      assert.deepEqual(pageErrors, [], "case 5: no uncaught page errors");
    } finally {
      await context.close();
    }
  }

  assert.deepEqual(takeUnknown(), [], "no unexpected API requests were made");
  console.log("PASS (browser): work snapshot hook states, conditional 304, pathId, focus and detail cache");
} finally {
  await browser.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
