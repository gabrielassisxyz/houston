// Pure tests for lib/work-status.ts (Rules table A: collection state, counts,
// dropped-records row, count line and empty blocks). Loads the TypeScript
// module via transpile-then-vm without a build or a server.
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
const statusMod = load("work-status");
const formatMod = load("snapshot-format");
const summaryMod = load("work-summary");

const { describeWorkStatus, describeWorkEmptyBlock, WORK_DASH } = statusMod;

const T_ATTEMPT = "2026-11-19T09:10:00-03:00";
const T_SUCCESS = "2026-11-19T09:10:30-03:00";
const T_EARLIER = "2026-11-18T17:02:00-03:00";

function makeSource(overrides = {}) {
  return {
    status: "ok",
    complete: true,
    last_attempt_at: T_ATTEMPT,
    last_success_at: T_SUCCESS,
    error: null,
    dropped: 0,
    records: [{ key: "k1" }, { key: "k2" }, { key: "k3" }],
    ...overrides,
  };
}

// Row 1: complete
{
  const result = describeWorkStatus(makeSource(), { shown: 2 });
  assert.equal(result.state, "complete", "row 1: state");
  assert.equal(result.glyph, "●", "row 1: glyph");
  assert.equal(result.label, "Coleta completa", "row 1: label");
  assert.equal(result.tone, "muted", "row 1: muted tone");
  assert.equal(result.weight, "regular", "row 1: regular weight");
  assert.equal(result.note, null, "row 1: no note");
  assert.equal(result.count, "3", "row 1: numeric count");
  assert.equal(result.countLine, "2 de 3 registros", "row 1: count line");
  assert.equal(result.timestamp, T_SUCCESS, "row 1: timestamp kept");
  assert.equal(result.isComplete, true, "row 1: isComplete");
  assert.equal(result.isHistorical, false, "row 1: not historical");
  assert.equal(result.isNotCollected, false, "row 1: not not_collected");

  // Confirmed zero count is "0", never a dash.
  const emptyComplete = describeWorkStatus(makeSource({ records: [] }));
  assert.equal(emptyComplete.count, "0", "row 1: zero count is '0'");
  assert.equal(emptyComplete.countLine, "0 de 0 registros", "row 1: zero count line");
}

// Row 2: partial, with an earlier success
{
  const result = describeWorkStatus(
    makeSource({ status: "partial", complete: false, last_success_at: T_EARLIER }),
    { shown: 1 },
  );
  assert.equal(result.state, "partial_historical", "row 2: state");
  assert.equal(result.glyph, "◐", "row 2: glyph");
  assert.equal(result.label, "Coleta parcial", "row 2: label");
  assert.equal(result.tone, "primary", "row 2: primary tone");
  assert.equal(result.weight, "semibold", "row 2: semibold weight");
  assert.equal(
    result.note,
    "A coleta foi parcial; o último snapshot completo foi mantido e aparece como histórico.",
    "row 2: exact note",
  );
  assert.equal(result.count, WORK_DASH, "row 2: dash count");
  assert.equal(
    result.countLine,
    "1 de 3 registros históricos · total não confirmado",
    "row 2: historical count line",
  );
  assert.equal(result.isComplete, false, "row 2: not complete");
  assert.equal(result.isHistorical, true, "row 2: historical");

  // A source that says `ok` and is not complete is also partial.
  const okIncomplete = describeWorkStatus(
    makeSource({ status: "ok", complete: false, last_success_at: T_EARLIER }),
  );
  assert.equal(okIncomplete.state, "partial_historical", "ok+incomplete with earlier success -> partial_historical");
  assert.equal(okIncomplete.glyph, "◐", "ok+incomplete: glyph");
  assert.equal(okIncomplete.label, "Coleta parcial", "ok+incomplete: label");
  assert.equal(okIncomplete.count, WORK_DASH, "ok+incomplete: dash count");
}

// Row 3: partial, with no earlier success (first attempt incomplete)
{
  const result = describeWorkStatus(
    makeSource({ status: "partial", complete: false, last_success_at: null }),
    { shown: 2 },
  );
  assert.equal(result.state, "partial_first", "row 3: state");
  assert.equal(result.glyph, "◐", "row 3: glyph");
  assert.equal(result.label, "Coleta parcial", "row 3: label");
  assert.equal(result.tone, "primary", "row 3: primary tone");
  assert.equal(result.weight, "semibold", "row 3: semibold weight");
  assert.equal(
    result.note,
    "Primeira tentativa, incompleta: a contagem exibida é um mínimo.",
    "row 3: exact note",
  );
  assert.equal(result.count, "3+", "row 3: number and '+' count");
  assert.equal(
    result.countLine,
    "2 de 3+ registros · contagem mínima",
    "row 3: minimum count line",
  );
  assert.equal(result.timestamp, T_ATTEMPT, "row 3: falls back to last_attempt_at");
  assert.equal(result.isMinimum, true, "row 3: isMinimum");
  assert.equal(result.isHistorical, false, "row 3: not historical");

  // `ok` and not complete with no earlier success -> partial_first as well.
  const okFirst = describeWorkStatus(
    makeSource({ status: "ok", complete: false, last_success_at: null }),
  );
  assert.equal(okFirst.state, "partial_first", "ok+incomplete without earlier success -> partial_first");
  assert.equal(okFirst.count, "3+", "ok+incomplete first attempt: number and '+'");
}

// Dropped-records row: `ok` + `complete` with one record dropped, and real summary output from snapshot-keys.json
{
  const okDropped = describeWorkStatus(makeSource({ status: "ok", complete: true, dropped: 1 }), { shown: 2 });
  assert.equal(okDropped.state, "dropped", "ok with dropped=1 -> dropped state");
  assert.equal(okDropped.glyph, "◐", "dropped: glyph");
  assert.equal(okDropped.label, "Coleta parcial", "dropped: label");
  assert.equal(okDropped.tone, "primary", "dropped: primary tone");
  assert.equal(okDropped.weight, "semibold", "dropped: semibold weight");
  assert.equal(
    okDropped.note,
    "1 registro(s) inválido(s) descartado(s): a contagem exibida é um mínimo.",
    "dropped: exact note",
  );
  assert.equal(okDropped.count, "3+", "dropped: number and '+' count");
  assert.equal(
    okDropped.countLine,
    "2 de 3+ registros · contagem mínima",
    "dropped: minimum count line",
  );
  assert.equal(okDropped.isComplete, false, "dropped: not complete");
  assert.equal(okDropped.isMinimum, true, "dropped: isMinimum");

  // Real shaped output from lib/snapshot-format.ts + lib/work-summary.ts over scripts/fixtures/snapshot-keys.json
  const keysRaw = fs.readFileSync(new URL("./fixtures/snapshot-keys.json", import.meta.url), "utf8");
  const parsed = formatMod.parseSnapshot(keysRaw);
  assert.equal(parsed.ok, true, "snapshot-keys.json parses");
  const summarized = summaryMod.summarizeSnapshot(parsed.snapshot, {
    serviceNowHost: "example.com",
    githubOrgs: ["org"],
  });
  const fromKeys = describeWorkStatus(summarized.sources.incidents);
  assert.equal(fromKeys.state, "dropped", "snapshot-keys incidents -> dropped state");
  assert.equal(
    fromKeys.note,
    "2 registro(s) inválido(s) descartado(s): a contagem exibida é um mínimo.",
    "snapshot-keys incidents: exact dropped note with count 2",
  );
  assert.equal(fromKeys.count, "1+", "snapshot-keys incidents: 1+ count");

  // Partial with a collector error AND dropped records is not dropped-only.
  const partialWithError = describeWorkStatus(
    makeSource({
      status: "partial",
      complete: false,
      dropped: 1,
      error: "collector timeout on page 2",
      last_success_at: T_EARLIER,
    }),
  );
  assert.equal(partialWithError.state, "partial_historical", "partial with collector error keeps partial_historical note");
  assert.equal(partialWithError.count, WORK_DASH, "partial with collector error: dash count");
}

// Row 4: error
{
  const result = describeWorkStatus(
    makeSource({ status: "error", complete: false, error: "500 upstream" }),
    { shown: 3 },
  );
  assert.equal(result.state, "error", "row 4: state");
  assert.equal(result.glyph, "✕", "row 4: glyph");
  assert.equal(result.label, "Erro na coleta", "row 4: label");
  assert.equal(result.tone, "alert", "row 4: alert colour");
  assert.equal(result.weight, "semibold", "row 4: semibold weight");
  assert.equal(
    result.note,
    "A última coleta falhou. Registros exibidos, se houver, são históricos e podem ter mudado.",
    "row 4: exact note",
  );
  assert.equal(result.count, WORK_DASH, "row 4: dash count");
  assert.equal(
    result.countLine,
    "3 de 3 registros históricos · total não confirmado",
    "row 4: historical count line",
  );
  assert.equal(result.isHistorical, true, "row 4: historical");
}

// Row 5: session expired
{
  const result = describeWorkStatus(
    makeSource({ status: "auth_expired", complete: false, error: "session expired" }),
    { shown: 1 },
  );
  assert.equal(result.state, "auth_expired", "row 5: state");
  assert.equal(result.glyph, "⊘", "row 5: glyph");
  assert.equal(result.label, "Sessão expirada", "row 5: label");
  assert.equal(result.tone, "alert", "row 5: alert colour");
  assert.equal(result.weight, "semibold", "row 5: semibold weight");
  assert.equal(
    result.note,
    "A última coleta falhou: a sessão precisa ser renovada fora do Houston. Registros exibidos, se houver, são históricos e podem ter mudado.",
    "row 5: exact note",
  );
  assert.equal(result.count, WORK_DASH, "row 5: dash count");
  assert.equal(
    result.countLine,
    "1 de 3 registros históricos · total não confirmado",
    "row 5: historical count line",
  );
  assert.equal(result.isHistorical, true, "row 5: historical");
}

// Row 6: not collected (including null/undefined source, and still not_collected when snapshot is historical)
{
  const result = describeWorkStatus(
    makeSource({ status: "not_collected", complete: false, records: [], last_attempt_at: T_ATTEMPT, last_success_at: T_SUCCESS }),
  );
  assert.equal(result.state, "not_collected", "row 6: state");
  assert.equal(result.glyph, "○", "row 6: glyph");
  assert.equal(result.label, "Não coletado", "row 6: label");
  assert.equal(result.tone, "primary", "row 6: primary tone");
  assert.equal(result.weight, "semibold", "row 6: semibold weight");
  assert.equal(result.note, null, "row 6: no note");
  assert.equal(result.timestamp, null, "row 6: time is a dash (null)");
  assert.equal(result.count, WORK_DASH, "row 6: dash count");
  assert.equal(result.countLine, "Total desconhecido", "row 6: count line");
  assert.equal(result.isNotCollected, true, "row 6: isNotCollected");

  // Even when snapshot is historical, not_collected stays not_collected (row 7 says "any but not collected").
  const histNone = describeWorkStatus(
    makeSource({ status: "not_collected", complete: false, records: [] }),
    { historical: true },
  );
  assert.equal(histNone.state, "not_collected", "row 6 + historical: stays not_collected");
  assert.equal(histNone.glyph, "○", "row 6 + historical: keeps ○");
  assert.equal(histNone.label, "Não coletado", "row 6 + historical: keeps Não coletado");
  assert.equal(histNone.countLine, "Total desconhecido", "row 6 + historical: keeps Total desconhecido");

  // Null/undefined source (unavailable snapshot) reads as not_collected.
  const absent = describeWorkStatus(null);
  assert.equal(absent.state, "not_collected", "null source -> not_collected");
  assert.equal(absent.count, WORK_DASH, "null source: dash count");
}

// Row 7: any but not collected, while the snapshot is historical
{
  const histComplete = describeWorkStatus(makeSource(), { historical: true, shown: 2 });
  assert.equal(histComplete.state, "historical", "row 7 (complete): state");
  assert.equal(histComplete.underlyingState, "complete", "row 7 (complete): underlyingState");
  assert.equal(histComplete.glyph, "◌", "row 7 (complete): glyph");
  assert.equal(histComplete.label, "Histórico", "row 7 (complete): label");
  assert.equal(histComplete.tone, "primary", "row 7 (complete): primary tone");
  assert.equal(histComplete.weight, "semibold", "row 7 (complete): semibold weight");
  assert.equal(histComplete.note, null, "row 7 (complete): no note");
  assert.equal(histComplete.count, "3", "row 7 (complete): count 'as above' -> '3'");
  assert.equal(
    histComplete.countLine,
    "2 de 3 registros históricos · total não confirmado",
    "row 7 (complete): historical count line",
  );
  assert.equal(histComplete.isComplete, false, "row 7 (complete): not complete while historical");
  assert.equal(histComplete.isHistorical, true, "row 7 (complete): isHistorical");

  const histFirst = describeWorkStatus(
    makeSource({ status: "partial", complete: false, last_success_at: null }),
    { historical: true },
  );
  assert.equal(histFirst.state, "historical", "row 7 (partial_first): state");
  assert.equal(histFirst.glyph, "◌", "row 7 (partial_first): glyph");
  assert.equal(histFirst.note, null, "row 7 (partial_first): no note");
  assert.equal(histFirst.count, "3+", "row 7 (partial_first): count 'as above' -> '3+'");

  const histDropped = describeWorkStatus(
    makeSource({ status: "ok", complete: true, dropped: 1 }),
    { historical: true },
  );
  assert.equal(histDropped.state, "historical", "row 7 (dropped): state");
  assert.equal(histDropped.note, null, "row 7 (dropped): no note");
  assert.equal(histDropped.count, "3+", "row 7 (dropped): count 'as above' -> '3+'");

  const histError = describeWorkStatus(
    makeSource({ status: "error", complete: false }),
    { historical: true },
  );
  assert.equal(histError.state, "historical", "row 7 (error): state");
  assert.equal(histError.glyph, "◌", "row 7 (error): glyph");
  assert.equal(histError.tone, "primary", "row 7 (error): non-alert tone while historical");
  assert.equal(histError.note, null, "row 7 (error): no note");
  assert.equal(histError.count, WORK_DASH, "row 7 (error): count 'as above' -> dash");

  const histAuth = describeWorkStatus(
    makeSource({ status: "auth_expired", complete: false }),
    { historical: true },
  );
  assert.equal(histAuth.state, "historical", "row 7 (auth_expired): state");
  assert.equal(histAuth.count, WORK_DASH, "row 7 (auth_expired): count 'as above' -> dash");
}

// Empty blocks: all five wordings of Rules table A
{
  const notCollectedStatus = describeWorkStatus(makeSource({ status: "not_collected", complete: false, records: [] }));
  const completeStatus = describeWorkStatus(makeSource({ records: [] }));
  const historicalStatus = describeWorkStatus(makeSource({ records: [] }), { historical: true });
  const errorStatus = describeWorkStatus(makeSource({ status: "error", complete: false, records: [] }));

  assert.deepEqual(
    describeWorkEmptyBlock(notCollectedStatus, { total: 0 }),
    {
      title: "Ainda não coletado",
      body: "Nenhuma tentativa utilizável até agora. O total é desconhecido, não zero.",
      clearLabel: null,
    },
    "empty block: not collected",
  );

  assert.deepEqual(
    describeWorkEmptyBlock(completeStatus, { total: 5, filter: "zzz" }),
    {
      title: "Nenhum registro corresponde ao filtro",
      body: 'Nada encontrado para "zzz". Os registros continuam na coleta.',
      clearLabel: "Limpar filtro",
    },
    "empty block: filter with no match",
  );

  assert.deepEqual(
    describeWorkEmptyBlock(completeStatus, { total: 5, filter: "" }),
    {
      title: "Nenhum registro deste tipo",
      body: "Os outros tipos continuam na coleta.",
      clearLabel: null,
    },
    "empty block: chip with no record",
  );

  assert.deepEqual(
    describeWorkEmptyBlock(completeStatus, { total: 0 }),
    {
      title: "Nenhum registro nesta coleta",
      body: "A coleta completa retornou 0 registros para o escopo configurado. É um zero confirmado.",
      clearLabel: null,
    },
    "empty block: confirmed zero",
  );

  assert.deepEqual(
    describeWorkEmptyBlock(historicalStatus, { total: 0 }),
    {
      title: "Nenhum registro nesta coleta",
      body: "Não há registros históricos para mostrar. O total não está confirmado.",
      clearLabel: null,
    },
    "empty block: historical snapshot with nothing",
  );

  assert.deepEqual(
    describeWorkEmptyBlock(errorStatus, { total: 0 }),
    {
      title: "Nenhum registro nesta coleta",
      body: "Não há registros históricos para mostrar. O total não está confirmado.",
      clearLabel: null,
    },
    "empty block: errored source with nothing",
  );
}

console.log("PASS (pure): work-status rules table A");
