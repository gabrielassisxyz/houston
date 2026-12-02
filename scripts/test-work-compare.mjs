// Pure tests for lib/work-compare.ts (Rules table A: four left-the-scope
// wordings, singular for one, null for not_collected, and new/chronic marks
// gated on a complete source with an available comparison).
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);

function makeLoader(external) {
  const moduleCache = new Map();
  function load(name) {
    if (moduleCache.has(name)) return moduleCache.get(name);
    const exports = {};
    moduleCache.set(name, exports);
    const source = fs.readFileSync(new URL(`../lib/${name}.ts`, import.meta.url), "utf8");
    const code = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText;
    const wrapper = vm.runInThisContext(`(function (exports, require) {\n${code}\n})`, {
      filename: `lib/${name}.ts`,
    });
    wrapper(exports, (id) => (id.startsWith("./") ? load(id.slice(2)) : external(id)));
    return exports;
  }
  return load;
}

const load = makeLoader((id) => require(id));
const compareMod = load("work-compare");
const { describeWorkComparison, formatLeftScope } = compareMod;

const T_SNAP = "2026-11-19T09:11:00-03:00";
const T_REF = "2026-11-18T09:10:00-03:00";

function completeSource(overrides = {}) {
  return {
    status: "ok",
    complete: true,
    last_attempt_at: T_SNAP,
    last_success_at: T_SNAP,
    error: null,
    dropped: 0,
    records: [{ key: "k-new" }, { key: "k-chronic" }, { key: "k-same" }],
    ...overrides,
  };
}

function makeComparison(reference, leftCount, sourceOverrides = {}) {
  const left = Array.from({ length: leftCount }, (_, i) => ({
    key: `left-${i + 1}`,
    label: `INC0000010${i + 1}`,
  }));
  return {
    snapshot_at: T_SNAP,
    reference,
    ...(reference === null ? {} : { reference_at: T_REF }),
    sources: {
      incidents: {
        available: true,
        records: {
          "k-new": { kind: "new", changed: [], chronic: false },
          "k-chronic": { kind: "changed", changed: ["state", "assignee"], chronic: true },
          "k-same": { kind: "same", changed: [], chronic: false },
        },
        left,
        ...sourceOverrides,
      },
    },
  };
}

// Wording 1: reference "yesterday" (0, 1 singular, plural)
{
  const zero = describeWorkComparison(completeSource(), makeComparison("yesterday", 0), "incidents");
  assert.equal(zero.available, true, "yesterday/0: available");
  assert.equal(zero.leftScopeText, "0 saíram do escopo desde ontem", "yesterday/0: exact wording");

  const one = describeWorkComparison(completeSource(), makeComparison("yesterday", 1), "incidents");
  assert.equal(one.available, true, "yesterday/1: available");
  assert.equal(one.leftScopeText, "1 saiu do escopo desde ontem", "yesterday/1: singular verb");
  assert.equal(one.left.length, 1, "yesterday/1: left list preserved");

  const many = describeWorkComparison(completeSource(), makeComparison("yesterday", 4), "incidents");
  assert.equal(many.leftScopeText, "4 saíram do escopo desde ontem", "yesterday/4: plural verb");

  // New and chronic marks appear for a complete source with an available comparison.
  assert.deepEqual(
    one.marksFor("k-new"),
    { isNew: true, isChronic: false, kind: "new", changed: [] },
    "complete + available: new record gets isNew=true",
  );
  assert.deepEqual(
    one.marksFor("k-chronic"),
    { isNew: false, isChronic: true, kind: "changed", changed: ["state", "assignee"] },
    "complete + available: chronic record gets isChronic=true and changed fields",
  );
  assert.deepEqual(
    one.marksFor("k-same"),
    { isNew: false, isChronic: false, kind: "same", changed: [] },
    "complete + available: unchanged record gets both false",
  );
  assert.deepEqual(
    one.marksFor("missing-key"),
    { isNew: false, isChronic: false, kind: null, changed: [] },
    "complete + available: unknown key gets empty marks",
  );
  assert.deepEqual(
    one.marksFor("toString"),
    { isNew: false, isChronic: false, kind: null, changed: [] },
    "complete + available: Object.prototype key is ignored",
  );
}

// Wording 2: reference "previous" (0, 1 singular, plural)
{
  const zero = describeWorkComparison(completeSource(), makeComparison("previous", 0), "incidents");
  assert.equal(zero.available, true, "previous/0: available");
  assert.equal(
    zero.leftScopeText,
    "0 saíram do escopo desde a coleta anterior (sem referência de ontem)",
    "previous/0: exact wording",
  );

  const one = describeWorkComparison(completeSource(), makeComparison("previous", 1), "incidents");
  assert.equal(
    one.leftScopeText,
    "1 saiu do escopo desde a coleta anterior (sem referência de ontem)",
    "previous/1: singular verb",
  );

  const many = describeWorkComparison(completeSource(), makeComparison("previous", 3), "incidents");
  assert.equal(
    many.leftScopeText,
    "3 saíram do escopo desde a coleta anterior (sem referência de ontem)",
    "previous/3: plural verb",
  );
  assert.equal(many.marksFor("k-new").isNew, true, "previous: marks still available");
  assert.equal(many.marksFor("k-chronic").isChronic, true, "previous: chronic mark still available");
}

// Direct formatLeftScope helper sanity check
assert.equal(formatLeftScope(1, "yesterday"), "1 saiu do escopo desde ontem", "formatLeftScope singular yesterday");
assert.equal(
  formatLeftScope(1, "previous"),
  "1 saiu do escopo desde a coleta anterior (sem referência de ontem)",
  "formatLeftScope singular previous",
);

// Wording 3: no reference (first collection)
{
  const withEntry = describeWorkComparison(completeSource(), makeComparison(null, 0), "incidents");
  assert.equal(withEntry.available, false, "no reference: marks suppressed");
  assert.equal(withEntry.leftScopeText, "Sem coleta anterior para comparar.", "no reference (with source): exact wording");
  assert.equal(withEntry.marksFor("k-new").isNew, false, "no reference: isNew suppressed");
  assert.equal(withEntry.marksFor("k-chronic").isChronic, false, "no reference: isChronic suppressed");

  const emptySources = describeWorkComparison(
    completeSource(),
    { snapshot_at: T_SNAP, reference: null, sources: {} },
    "incidents",
  );
  assert.equal(emptySources.leftScopeText, "Sem coleta anterior para comparar.", "no reference (empty sources): exact wording");
}

// Wording 4: every other case -> "Comparação indisponível." and marks suppressed
{
  // Null/missing comparison block
  const noBlock = describeWorkComparison(completeSource(), null, "incidents");
  assert.equal(noBlock.available, false, "null comparison: unavailable");
  assert.equal(noBlock.leftScopeText, "Comparação indisponível.", "null comparison: exact wording");

  // Source absent from comparison.sources
  const missingSource = describeWorkComparison(completeSource(), makeComparison("yesterday", 2), "changes");
  assert.equal(missingSource.available, false, "missing source in comparison: unavailable");
  assert.equal(missingSource.leftScopeText, "Comparação indisponível.", "missing source in comparison: exact wording");

  // Source explicitly marked available: false
  const explicitlyUnavailable = describeWorkComparison(
    completeSource(),
    makeComparison("yesterday", 2, { available: false }),
    "incidents",
  );
  assert.equal(explicitlyUnavailable.available, false, "available=false: unavailable");
  assert.equal(explicitlyUnavailable.leftScopeText, "Comparação indisponível.", "available=false: exact wording");
  assert.equal(explicitlyUnavailable.marksFor("k-new").isNew, false, "available=false: isNew suppressed");
  assert.equal(explicitlyUnavailable.marksFor("k-chronic").isChronic, false, "available=false: isChronic suppressed");

  // Incomplete / partial / dropped / error / auth_expired sources all suppress comparison & marks
  for (const [label, source] of [
    ["partial", completeSource({ status: "partial", complete: false })],
    ["ok+incomplete", completeSource({ status: "ok", complete: false })],
    ["dropped", completeSource({ status: "ok", complete: true, dropped: 1 })],
    ["error", completeSource({ status: "error", complete: false })],
    ["auth_expired", completeSource({ status: "auth_expired", complete: false })],
  ]) {
    const res = describeWorkComparison(source, makeComparison("yesterday", 1), "incidents");
    assert.equal(res.available, false, `${label}: comparison unavailable`);
    assert.equal(res.leftScopeText, "Comparação indisponível.", `${label}: exact wording`);
    assert.equal(res.marksFor("k-new").isNew, false, `${label}: isNew suppressed`);
    assert.equal(res.marksFor("k-chronic").isChronic, false, `${label}: isChronic suppressed`);
    assert.deepEqual(res.left, [], `${label}: left list empty`);
  }

  // Historical snapshot suppresses comparison & marks even if the underlying source was complete
  const hist = describeWorkComparison(completeSource(), makeComparison("yesterday", 1), "incidents", {
    historical: true,
  });
  assert.equal(hist.available, false, "historical snapshot: comparison unavailable");
  assert.equal(hist.leftScopeText, "Comparação indisponível.", "historical snapshot: exact wording");
  assert.equal(hist.marksFor("k-new").isNew, false, "historical snapshot: isNew suppressed");
  assert.equal(hist.marksFor("k-chronic").isChronic, false, "historical snapshot: isChronic suppressed");
}

// Not collected: nothing at all (null) and marks suppressed
{
  const notCollected = describeWorkComparison(
    completeSource({ status: "not_collected", complete: false, records: [] }),
    makeComparison("yesterday", 1),
    "incidents",
  );
  assert.equal(notCollected.available, false, "not_collected: unavailable");
  assert.equal(notCollected.leftScopeText, null, "not_collected: leftScopeText is null");
  assert.equal(notCollected.marksFor("k-new").isNew, false, "not_collected: isNew suppressed");
  assert.equal(notCollected.marksFor("k-chronic").isChronic, false, "not_collected: isChronic suppressed");

  const absent = describeWorkComparison(null, makeComparison("yesterday", 1), "incidents");
  assert.equal(absent.leftScopeText, null, "null source: leftScopeText is null");
}

console.log("PASS (pure): work-compare rules table A");
