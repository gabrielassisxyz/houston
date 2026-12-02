// Pure tests for lib/work-observability.ts, Rules table G, one case per bullet:
// the union of the three sources' services in the order logs, APM, monitors,
// a service in one block only, a repeated service, the two deltas, the APM
// numbers and a record with no data, every monitor state, every monitor
// absent and some absent, a failed log block with and without the records of
// an earlier success, plus the filter on the service name and the empty
// wordings of table A over the three blocks together.
// Run with: node scripts/test-work-observability.mjs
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
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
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
const {
  OBSERVABILITY_COLUMNS,
  OBSERVABILITY_LEGEND,
  buildObservabilityView,
  describeObservabilityMonitor,
  formatObservabilityDelta,
  formatObservabilityErrorRate,
  formatObservabilityLatency,
  formatObservabilityNumber,
} = load("work-observability");
const { readSnapshotDocument } = load("snapshot-format");
const { summarizeSnapshot } = load("work-summary");

const plain = (value) => JSON.parse(JSON.stringify(value));
const DASH = "—";
const MINUS = "−";
const EARLIER = "2026-11-18T09:10:30-03:00";

function src(records, over = {}) {
  return {
    label: "Synthetic",
    provider: "monitoring",
    status: "ok",
    complete: true,
    last_attempt_at: "2026-11-19T09:10:00-03:00",
    last_success_at: "2026-11-19T09:10:30-03:00",
    error: null,
    source_url: null,
    dropped: 0,
    records,
    ...over,
  };
}

const NOT_COLLECTED = {
  status: "not_collected",
  complete: false,
  last_attempt_at: null,
  last_success_at: null,
  records: [],
};
const FAILED_EMPTY = { status: "error", complete: false, error: "Synthetic collection failure", records: [] };

const services = (view) => view.rows.map((row) => row.service);
const rowOf = (view, service) => view.rows.find((row) => row.service === service);
const blockOf = (view, id) => view.blocks.find((block) => block.id === id);

// --- The columns and the legend, as the design writes them ---
assert.deepEqual(
  plain(OBSERVABILITY_COLUMNS),
  ["Serviço", "Erros/h", "Δ D-1", "Δ D-7", "Latência APM (p95)", "Taxa de erro APM", "Monitores"],
  "the seven columns",
);
assert.equal(
  OBSERVABILITY_LEGEND,
  `Δ = erros na última hora ${MINUS} erros na mesma hora de ontem (D-1) ou de 7 dias atrás (D-7).`,
  "the legend of the two deltas",
);

// --- G1: the union of the three sources, in the order logs, APM, monitors, first appearance ---
{
  const view = buildObservabilityView({
    logs: src([{ service: "service-c", errors_last_hour: 1 }, { service: "service-a", errors_last_hour: 2 }]),
    apm: src([
      { service: "service-b", status: "ok", latency_p95_ms: 10 },
      { service: "service-a", status: "ok", latency_p95_ms: 20 },
      { service: "service-d", status: "ok" },
    ]),
    monitors: src([
      { service: "service-e", monitors: [{ id: 1, state: "OK" }] },
      { service: "service-b", monitors: [] },
    ]),
  });
  assert.deepEqual(
    services(view),
    ["service-c", "service-a", "service-b", "service-d", "service-e"],
    "G1: the union in the order logs, APM, monitors, each service at its first appearance",
  );
  assert.equal(view.total, 5, "G1: every service of the union counts");
  const onlyMonitors = rowOf(view, "service-e");
  assert.deepEqual(
    [onlyMonitors.errorsLastHour, onlyMonitors.deltaD1, onlyMonitors.deltaD7, onlyMonitors.latencyP95, onlyMonitors.errorRate],
    [DASH, DASH, DASH, DASH, DASH],
    "G1: a service in the monitor block only has a dash in every log and APM cell",
  );
  assert.deepEqual(plain(onlyMonitors.monitors.map((m) => m.text)), ["#1 OK"], "G1: and its monitors");
  const onlyLogs = rowOf(view, "service-c");
  assert.equal(onlyLogs.latencyP95, DASH, "G1: a service in the log block only has no latency");
  assert.equal(onlyLogs.monitorsText, "Sem monitor", "G1: and, the monitor block being complete, no monitor");
  assert.equal(rowOf(view, "service-a").latencyP95, "20 ms", "G1: a service in two blocks joins both records");
  assert.equal(rowOf(view, "service-a").errorsLastHour, "2", "G1: the log record of the joined service");
}
{
  // The service is compared exactly: case and spacing make another service.
  const view = buildObservabilityView({
    logs: src([{ service: "service-a", errors_last_hour: 1 }]),
    apm: src([{ service: "Service-A", status: "ok", latency_p95_ms: 5 }]),
    monitors: src([]),
  });
  assert.deepEqual(services(view), ["service-a", "Service-A"], "G1: a service is its string compared exactly");
}

// --- G2: a service repeated inside one source keeps its first record, and that source becomes incomplete ---
{
  const view = buildObservabilityView({
    logs: src([
      { service: "service-a", errors_last_hour: 7, errors_d1: 5, errors_d7: 9 },
      { service: "service-b", errors_last_hour: 1 },
      { service: "service-a", errors_last_hour: 99, errors_d1: 0, errors_d7: 0 },
    ]),
    apm: src([]),
    monitors: src([]),
  });
  assert.deepEqual(services(view), ["service-a", "service-b"], "G2: the repeat adds no row");
  assert.equal(rowOf(view, "service-a").errorsLastHour, "7", "G2: the first record is kept");
  assert.equal(rowOf(view, "service-a").deltaD1, "+2", "G2: the first record's deltas are kept");
  const logs = blockOf(view, "logs").status;
  assert.equal(logs.isComplete, false, "G2: the source with the repeat is not complete");
  assert.equal(`${logs.glyph} ${logs.label}`, "◐ Coleta parcial", "G2: it reads as a partial collection");
  assert.equal(
    logs.note,
    "1 registro(s) inválido(s) descartado(s): a contagem exibida é um mínimo.",
    "G2: worded as the reader words a repeat it caught",
  );
  assert.equal(blockOf(view, "apm").status.isComplete, true, "G2: the other sources keep their state");
}
{
  // The reader catches a repeat first; the screen then reads the same as when it does it itself.
  const doc = JSON.parse(fs.readFileSync(new URL("./fixtures/snapshot-full.json", import.meta.url), "utf8"));
  doc.sources.observability_apm.records.push({ service: "service-a", status: "no_data" });
  const parsed = readSnapshotDocument(doc);
  assert.ok(parsed.ok, `the day with a repeat parses: ${parsed.reason}`);
  const summary = summarizeSnapshot(parsed.snapshot, { serviceNowHost: "example.com", githubOrgs: ["org"] });
  const view = buildObservabilityView({
    logs: summary.sources.observability_logs,
    apm: summary.sources.observability_apm,
    monitors: summary.sources.observability_monitors,
  });
  assert.equal(rowOf(view, "service-a").latencyP95, "146,2 ms", "G2: through the reader, the first APM record is kept");
  const apm = blockOf(view, "apm").status;
  assert.equal(apm.isComplete, false, "G2: through the reader, the APM block is not complete");
  assert.equal(apm.note, "1 registro(s) inválido(s) descartado(s): a contagem exibida é um mínimo.", "G2: the same note");
}

// --- G3: Erros/h and the two deltas, signed ---
assert.equal(formatObservabilityDelta(12, 3), "+9", "G3: a rise is signed with a plus");
assert.equal(formatObservabilityDelta(3, 7), `${MINUS}4`, "G3: a fall is signed with a minus sign");
assert.equal(formatObservabilityDelta(5, 5), "0", "G3: no change is a bare zero");
assert.equal(formatObservabilityDelta(undefined, 5), DASH, "G3: no last hour, no delta");
assert.equal(formatObservabilityDelta(5, undefined), DASH, "G3: no reference hour, no delta");
{
  const view = buildObservabilityView({
    logs: src([
      { service: "service-a", errors_last_hour: 293, errors_d1: 297, errors_d7: 350 },
      { service: "service-b", errors_last_hour: 0, errors_d1: 0, errors_d7: 1 },
      { service: "service-c", errors_last_hour: 12, errors_d1: 3, errors_d7: 1 },
      { service: "service-d" },
    ]),
    apm: src([]),
    monitors: src([]),
  });
  const cells = (service) => {
    const row = rowOf(view, service);
    return [row.errorsLastHour, row.deltaD1, row.deltaD7];
  };
  assert.deepEqual(cells("service-a"), ["293", `${MINUS}4`, `${MINUS}57`], "G3: the count of the last hour and two falls");
  assert.deepEqual(cells("service-b"), ["0", "0", `${MINUS}1`], "G3: a collected zero is a zero");
  assert.deepEqual(cells("service-c"), ["12", "+9", "+11"], "G3: two rises");
  assert.deepEqual(cells("service-d"), [DASH, DASH, DASH], "G3: a record with no numbers shows dashes");
}

// --- G4: the APM numbers; a record with status no_data ---
assert.equal(formatObservabilityNumber(146.234), "146,23", "G4: at most two decimals, a decimal comma");
assert.equal(formatObservabilityNumber(88.4), "88,4", "G4: a trailing zero is dropped");
assert.equal(formatObservabilityNumber(143.98), "143,98", "G4: two decimals kept");
assert.equal(formatObservabilityNumber(200), "200", "G4: an integer has no comma");
assert.equal(formatObservabilityNumber(0.1), "0,1", "G4: a fraction under one");
assert.equal(formatObservabilityNumber(0), "0", "G4: zero");
assert.equal(formatObservabilityLatency({ service: "s", status: "ok", latency_p95_ms: 146.23 }), "146,23 ms", "G4: latency in ms");
assert.equal(formatObservabilityLatency({ service: "s", status: "ok", latency_p95_ms: 0.1 }), "0,1 ms", "G4: a small latency");
assert.equal(formatObservabilityLatency({ service: "s", status: "ok" }), DASH, "G4: no latency is a dash");
assert.equal(formatObservabilityLatency(undefined), DASH, "G4: no APM record is a dash");
assert.equal(formatObservabilityErrorRate({ service: "s", status: "ok", error_rate: 0 }), "0%", "G4: a zero rate");
assert.equal(formatObservabilityErrorRate({ service: "s", status: "ok", error_rate: 0.004 }), "0,4%", "G4: the fraction times one hundred");
assert.equal(formatObservabilityErrorRate({ service: "s", status: "ok", error_rate: 1 / 3 }), "33,33%", "G4: two decimals at most");
assert.equal(formatObservabilityErrorRate({ service: "s", status: "ok", error_rate: 0.07 }), "7%", "G4: a float's noise is not a decimal");
assert.equal(formatObservabilityErrorRate({ service: "s", status: "ok" }), DASH, "G4: no rate is a dash");
{
  const view = buildObservabilityView({
    logs: src([]),
    apm: src([
      { service: "service-a", status: "ok", latency_p95_ms: 146.23, error_rate: 0 },
      { service: "service-b", status: "no_data" },
      { service: "service-c", status: "no_data", latency_p95_ms: 12, error_rate: 0.5 },
    ]),
    monitors: src([]),
  });
  const apmCells = (service) => [rowOf(view, service).latencyP95, rowOf(view, service).errorRate];
  assert.deepEqual(apmCells("service-a"), ["146,23 ms", "0%"], "G4: a record with data");
  assert.deepEqual(apmCells("service-b"), ["Sem dados", DASH], "G4: no_data shows Sem dados and a dash for the rate");
  assert.deepEqual(apmCells("service-c"), ["Sem dados", DASH], "G4: no_data wins over any number it carries");
  assert.equal(blockOf(view, "apm").status.isComplete, true, "G4: a no_data record leaves the APM block complete");
}
{
  // An APM block with no record at all: complete is a confirmed empty block, its cells dashes.
  const view = buildObservabilityView({
    logs: src([{ service: "service-a", errors_last_hour: 1 }]),
    apm: src([]),
    monitors: src([]),
  });
  assert.deepEqual([rowOf(view, "service-a").latencyP95, rowOf(view, "service-a").errorRate], [DASH, DASH], "G4: an empty APM block gives dashes");
}

// --- G5: the monitors, every state ---
assert.deepEqual(
  plain(describeObservabilityMonitor({ id: 1003, state: "Alert" })),
  { text: "#1003 Alert", state: "Alert", tone: "alert", weight: "semibold" },
  "G5: Alert in the alert colour and bold",
);
assert.deepEqual(
  plain(describeObservabilityMonitor({ id: 1002, state: "Warn" })),
  { text: "#1002 Warn", state: "Warn", tone: "text", weight: "semibold" },
  "G5: Warn bold",
);
assert.deepEqual(
  plain(describeObservabilityMonitor({ id: 1001, state: "OK" })),
  { text: "#1001 OK", state: "OK", tone: "muted", weight: "regular" },
  "G5: OK regular",
);
assert.deepEqual(
  plain(describeObservabilityMonitor({ id: 1004, state: "No Data" })),
  { text: "#1004 No Data", state: "No Data", tone: "text", weight: "regular" },
  "G5: any other state as it comes, in regular weight",
);
assert.equal(describeObservabilityMonitor({ id: 7, state: "alert" }).weight, "regular", "G5: the three states are matched exactly");
{
  const monitors = [
    { service: "service-a", monitors: [{ id: 1001, state: "OK" }, { id: 1002, state: "Warn" }, { id: 1003, state: "Alert" }] },
    { service: "service-b", monitors: [] },
  ];
  const logs = src([{ service: "service-c", errors_last_hour: 0 }]);
  const complete = buildObservabilityView({ logs, apm: src([]), monitors: src(monitors) });
  assert.deepEqual(
    plain(rowOf(complete, "service-a").monitors.map((m) => m.text)),
    ["#1001 OK", "#1002 Warn", "#1003 Alert"],
    "G5: every monitor of a service, in the order exported",
  );
  assert.equal(rowOf(complete, "service-a").monitorsText, null, "G5: a service with monitors has no Sem monitor");
  assert.equal(rowOf(complete, "service-b").monitorsText, "Sem monitor", "G5: an empty list is Sem monitor");
  assert.equal(rowOf(complete, "service-c").monitorsText, "Sem monitor", "G5: a service the monitor block lacks is Sem monitor");
  for (const over of [
    { status: "partial", complete: false, last_success_at: EARLIER },
    { status: "partial", complete: false, last_success_at: null },
    { status: "error", complete: false, error: "Synthetic failure", last_success_at: EARLIER },
    { status: "auth_expired", complete: false, error: "Synthetic expiry", last_success_at: EARLIER },
  ]) {
    const view = buildObservabilityView({ logs, apm: src([]), monitors: src(monitors, over) });
    assert.equal(rowOf(view, "service-b").monitorsText, "Sem monitor (histórico)", `G5: ${over.status}: an empty list is Sem monitor (histórico)`);
    assert.equal(rowOf(view, "service-c").monitorsText, "Sem monitor (histórico)", `G5: ${over.status}: a missing service too`);
  }
  const historical = buildObservabilityView({ logs, apm: src([]), monitors: src(monitors) }, { historical: true });
  assert.equal(rowOf(historical, "service-b").monitorsText, "Sem monitor (histórico)", "G5: a historical snapshot is not complete");
}

// --- G6: the monitor note ---
{
  const logs = src([{ service: "service-a", errors_last_hour: 1 }, { service: "service-b", errors_last_hour: 2 }]);
  const none = buildObservabilityView({
    logs,
    apm: src([]),
    monitors: src([{ service: "service-a", monitors: [] }]),
  });
  assert.equal(none.monitorNote, "Nenhum monitor configurado para estes serviços", "G6: every monitor absent");
  const some = buildObservabilityView({
    logs,
    apm: src([{ service: "service-c", status: "no_data" }]),
    monitors: src([{ service: "service-a", monitors: [{ id: 1, state: "OK" }] }]),
  });
  assert.equal(some.monitorNote, "Sem monitor em 2 serviço(s)", "G6: some absent, counted over the table's services");
  const filtered = buildObservabilityView(
    { logs, apm: src([{ service: "service-c", status: "no_data" }]), monitors: src([{ service: "service-a", monitors: [{ id: 1, state: "OK" }] }]) },
    { query: "service-b" },
  );
  assert.equal(filtered.monitorNote, "Sem monitor em 2 serviço(s)", "G6: the note counts the collection, not the filter");
  const all = buildObservabilityView({
    logs,
    apm: src([]),
    monitors: src([
      { service: "service-a", monitors: [{ id: 1, state: "OK" }] },
      { service: "service-b", monitors: [{ id: 2, state: "Alert" }] },
    ]),
  });
  assert.equal(all.monitorNote, null, "G6: no note when every service has a monitor");
  const partial = buildObservabilityView({
    logs,
    apm: src([]),
    monitors: src([{ service: "service-a", monitors: [] }], { status: "partial", complete: false, last_success_at: EARLIER }),
  });
  assert.equal(partial.monitorNote, "Sem monitor em 2 serviço(s)", "G6: an incomplete monitor block never says none is configured");
  const emptyComplete = buildObservabilityView({ logs, apm: src([]), monitors: src([]) });
  assert.equal(emptyComplete.monitorNote, "Sem monitor em 2 serviço(s)", "G6: a monitor block with no service is not 'none configured'");
  const noRows = buildObservabilityView({ logs: src([]), apm: src([]), monitors: src([]) });
  assert.equal(noRows.monitorNote, null, "G6: no service, no note");
  const unknown = buildObservabilityView({ logs, apm: src([]), monitors: src([], FAILED_EMPTY) });
  assert.equal(unknown.monitorNote, null, "G6: a failed monitor block with no record counts no service as without a monitor");
}

// --- G7: a failed source; with no record a dash, never a zero; with an earlier success's records, historical ---
{
  const view = buildObservabilityView({
    logs: src([], FAILED_EMPTY),
    apm: src([{ service: "service-a", status: "ok", latency_p95_ms: 3 }]),
    monitors: src([], { ...FAILED_EMPTY, status: "auth_expired" }),
  });
  const row = rowOf(view, "service-a");
  assert.deepEqual(
    [row.errorsLastHour, row.deltaD1, row.deltaD7],
    [DASH, DASH, DASH],
    "G7: a failed log block with no record gives dashes, never a zero",
  );
  assert.equal(row.monitorsText, DASH, "G7: a failed monitor block with no record gives a dash, not Sem monitor");
  const logs = blockOf(view, "logs").status;
  assert.equal(`${logs.glyph} ${logs.label}`, "✕ Erro na coleta", "G7: the failed block says so");
  assert.equal(logs.tone, "alert", "G7: in the alert colour");
  assert.equal(
    logs.note,
    "A última coleta falhou. Registros exibidos, se houver, são históricos e podem ter mudado.",
    "G7: with table A's note",
  );
  assert.equal(row.historical.logs, true, "G7: the log cells of a failed block are historical");
  assert.equal(row.historical.apm, false, "G7: the APM cells keep their own state");
  assert.equal(`${blockOf(view, "monitors").status.glyph} ${blockOf(view, "monitors").status.label}`, "⊘ Sessão expirada", "G7: an expired monitor block");
}
{
  const view = buildObservabilityView({
    logs: src([{ service: "service-a", errors_last_hour: 4, errors_d1: 1, errors_d7: 8 }], {
      status: "error",
      complete: false,
      error: "Synthetic failure",
      last_success_at: EARLIER,
    }),
    apm: src([]),
    monitors: src([]),
  });
  const row = rowOf(view, "service-a");
  assert.deepEqual([row.errorsLastHour, row.deltaD1, row.deltaD7], ["4", "+3", `${MINUS}4`], "G7: the records of an earlier success are shown");
  const logs = blockOf(view, "logs").status;
  assert.equal(logs.isHistorical, true, "G7: and the block says they are historical");
  assert.equal(logs.timestamp, EARLIER, "G7: at the time of that success");
  assert.equal(row.historical.logs, true, "G7: the row's log cells are historical");
}

// --- Each block: its own state and time, table A, and the historical snapshot ---
{
  const view = buildObservabilityView({
    logs: src([], { last_success_at: "2026-11-19T09:12:00-03:00" }),
    apm: src([], { status: "partial", complete: false, last_success_at: null, last_attempt_at: "2026-11-19T09:13:00-03:00" }),
    monitors: src([], NOT_COLLECTED),
  });
  assert.deepEqual(plain(view.blocks.map((b) => b.name)), ["Erros de log", "APM", "Monitores"], "the three blocks, in order");
  assert.deepEqual(
    plain(view.blocks.map((b) => `${b.status.glyph} ${b.status.label}`)),
    ["● Coleta completa", "◐ Coleta parcial", "○ Não coletado"],
    "each block carries its own state",
  );
  assert.deepEqual(
    plain(view.blocks.map((b) => b.status.timestamp)),
    ["2026-11-19T09:12:00-03:00", "2026-11-19T09:13:00-03:00", null],
    "each block carries its own time; not collected has none",
  );
  assert.equal(view.blocks[1].status.note, "Primeira tentativa, incompleta: a contagem exibida é um mínimo.", "a first partial attempt's note");
  const historical = buildObservabilityView(
    { logs: src([]), apm: src([]), monitors: src([], NOT_COLLECTED) },
    { historical: true },
  );
  assert.deepEqual(
    plain(historical.blocks.map((b) => `${b.status.glyph} ${b.status.label}`)),
    ["◌ Histórico", "◌ Histórico", "○ Não coletado"],
    "a historical snapshot reads Histórico, except where nothing was collected",
  );
  const missing = buildObservabilityView({ logs: undefined, apm: null, monitors: undefined });
  assert.deepEqual(
    plain(missing.blocks.map((b) => b.status.state)),
    ["not_collected", "not_collected", "not_collected"],
    "an absent source reads not collected",
  );
}

// --- The filter: the service name only, accents and case ignored, order kept ---
{
  const sources = {
    logs: src([{ service: "serviço-pagamento", errors_last_hour: 12 }, { service: "service-a", errors_last_hour: 3 }]),
    apm: src([{ service: "service-b", status: "no_data" }]),
    monitors: src([{ service: "service-c", monitors: [{ id: 12, state: "Alert" }] }]),
  };
  assert.deepEqual(services(buildObservabilityView(sources, { query: "SERVICO" })), ["serviço-pagamento"], "the name, accents and case ignored");
  assert.deepEqual(services(buildObservabilityView(sources, { query: "  service-  " })), ["service-a", "service-b", "service-c"], "trimmed, order kept");
  assert.deepEqual(services(buildObservabilityView(sources, { query: "12" })), [], "a count or a monitor id is not searched");
  assert.deepEqual(services(buildObservabilityView(sources, { query: "alert" })), [], "a monitor state is not searched");
  assert.deepEqual(services(buildObservabilityView(sources, { query: "sem dados" })), [], "a cell's wording is not searched");
  assert.equal(buildObservabilityView(sources, { query: "zzz" }).total, 4, "the filter leaves the union's size");
}

// --- The empty wordings of table A, over the three blocks together ---
{
  const notCollected = buildObservabilityView({ logs: src([], NOT_COLLECTED), apm: src([], NOT_COLLECTED), monitors: src([], NOT_COLLECTED) });
  assert.deepEqual(
    plain(notCollected.empty),
    { title: "Ainda não coletado", body: "Nenhuma tentativa utilizável até agora. O total é desconhecido, não zero.", clearLabel: null },
    "nothing collected anywhere",
  );
  const zero = buildObservabilityView({ logs: src([]), apm: src([]), monitors: src([]) });
  assert.deepEqual(
    plain(zero.empty),
    {
      title: "Nenhum registro nesta coleta",
      body: "A coleta completa retornou 0 registros para o escopo configurado. É um zero confirmado.",
      clearLabel: null,
    },
    "a confirmed zero only when all three are complete",
  );
  const unconfirmed = buildObservabilityView({ logs: src([]), apm: src([], FAILED_EMPTY), monitors: src([], NOT_COLLECTED) });
  assert.deepEqual(
    plain(unconfirmed.empty),
    { title: "Nenhum registro nesta coleta", body: "Não há registros históricos para mostrar. O total não está confirmado.", clearLabel: null },
    "nothing to show and a block not complete: the total is not confirmed",
  );
  const noMatch = buildObservabilityView({ logs: src([{ service: "service-a" }]), apm: src([]), monitors: src([]) }, { query: "xyz" });
  assert.deepEqual(
    plain(noMatch.empty),
    { title: "Nenhum registro corresponde ao filtro", body: 'Nada encontrado para "xyz". Os registros continuam na coleta.', clearLabel: "Limpar filtro" },
    "a filter with no match",
  );
  assert.equal(buildObservabilityView({ logs: src([{ service: "service-a" }]), apm: src([]), monitors: src([]) }).empty, null, "rows, no empty block");
}

console.log("PASS work-observability: table G (every bullet), each block's state and time, the filter on the service name, the empty wordings");
