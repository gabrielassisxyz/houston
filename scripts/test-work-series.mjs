// Pure tests for Madrugada (lib/work-series.ts and lib/work-overnight.ts),
// without a build.
//
// Runs with TZ=Asia/Tokyo so any date, night-band or hour-mark calculation
// that reads the machine's timezone instead of America/Sao_Paulo fails.
//
// Covers:
// - Night-band stretches (single stretch, two stretches when end_at falls
//   inside 00:00–06:00 São Paulo, exact 00:00 and 06:00 boundaries, UTC input)
// - Hour marks derived from end_at (not hardcoded 09h)
// - Series cell rendering: full series, nulls splitting segments (no bridging),
//   trailing nulls, isolated single points around nulls, one value, empty/all-null,
//   all-zero (no peak), absent metric
// - Services view modes: complete series, repeated service marking series or
//   fallback source incomplete, absent/not_collected fallback to logs + APM
//   with dashes in the HTTP columns, partial series with note, failed series holding
//   historical records vs failed empty falling back under error note, confirmed
//   empty series, historical snapshot overlay (series and fallback)
// - Overnight daily load: all five DayStatus values, yesterday summary after
//   midnight, auth_expired ("Madrugada indisponível"), error, not_collected,
//   today excluded from previous 4 days, previous-day glyphs independent of
//   deployment state names, historical snapshot
// - New incidents selection and compact priority code formatting
//
// Run with: node scripts/test-work-series.mjs
process.env.TZ = "Asia/Tokyo";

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
    const wrapper = vm.runInThisContext(`(function (exports, require) {\n${code}\n})`, { filename: `lib/${name}.ts` });
    wrapper(exports, (id) => (id.startsWith("./") ? load(id.slice(2)) : external(id)));
    return exports;
  }
  return load;
}

const load = makeLoader((id) => require(id));
const {
  SERIES_TIME_ZONE,
  SERIES_VIEWBOX_WIDTH,
  buildFallbackCell,
  buildSeriesCell,
  computeHourMarks,
  computeNightBands,
  formatSeriesValue,
} = load("work-series");
const {
  buildOvernightServicesView,
  describeOvernightLoad,
  formatOvernightHeaderDate,
  formatOvernightLoadDayLabel,
  formatOvernightPriority,
  selectNewIncidents,
} = load("work-overnight");
const { readSnapshotDocument } = load("snapshot-format");
const { summarizeSnapshot } = load("work-summary");

const DASH = "—";
const EN_DASH = "–";
const SETTINGS = { serviceNowHost: "example.com", githubOrgs: ["org"] };
const SAMPLE_DOC = JSON.parse(fs.readFileSync(new URL("./fixtures/snapshot-full.json", import.meta.url), "utf8"));
const MORNING = new Date("2026-11-19T09:13:00-03:00");
const AFTER_MIDNIGHT = new Date("2026-11-20T00:05:00-03:00");
const TOKYO_NEXT_DAY = new Date("2026-11-19T13:30:00-03:00");

function summaryFrom(doc) {
  const parsed = readSnapshotDocument(doc);
  assert.ok(parsed.ok, `fixture parses: ${parsed.reason}`);
  return summarizeSnapshot(parsed.snapshot, SETTINGS);
}

// --- 1. Timezone pinning and compact priority code ---
assert.equal(SERIES_TIME_ZONE, "America/Sao_Paulo", "series module pins America/Sao_Paulo");
assert.equal(new Date("2026-11-19T16:30:00Z").getDate(), 20, "process runs in Asia/Tokyo (next calendar day)");
assert.equal(
  formatOvernightHeaderDate(TOKYO_NEXT_DAY),
  "Quinta-feira, 19 de novembro",
  "header date uses São Paulo even when Tokyo is already on the 20th",
);
assert.equal(formatOvernightLoadDayLabel("2026-11-18"), "qua 18/11", "previous day label in pt-BR");
assert.equal(formatOvernightLoadDayLabel("2026-11-14"), "sáb 14/11", "Saturday label in pt-BR");
assert.equal(formatOvernightPriority("P3 (Moderada)"), "P3", "priority code drops description text");
assert.equal(formatOvernightPriority("2 - High"), "2", "numeric priority keeps leading code");
assert.equal(formatOvernightPriority("P1"), "P1", "single-token priority kept as-is");
assert.equal(formatOvernightPriority("   "), DASH, "blank priority renders as dash");
assert.equal(formatOvernightPriority(undefined), DASH, "missing priority renders as dash");

// --- 2. Number formatting ---
assert.equal(formatSeriesValue(293), "293");
assert.equal(formatSeriesValue(146.2), "146", "values >= 100 round to integer");
assert.equal(formatSeriesValue(1184), "1.184", "thousands separator in pt-BR");
assert.equal(formatSeriesValue(7.2), "7,2", "decimal comma below 100");
assert.equal(formatSeriesValue(0.1), "0,1");
assert.equal(formatSeriesValue(0), "0");
assert.equal(formatSeriesValue(-0), "0");
assert.equal(formatSeriesValue(Number.NaN), DASH);

// --- 3. Night bands (00:00–06:00 America/Sao_Paulo), including across midnight ---
{
  const bands = computeNightBands("2026-11-19T09:00:00-03:00");
  assert.equal(bands.length, 1, "09:00 window has one night stretch");
  assert.deepEqual(
    bands[0],
    { startPercent: 62.5, widthPercent: 25, x: 125, width: 50 },
    "09:00 window shades 00:00–06:00 at 62.5%..87.5%",
  );
}
{
  // Window ending strictly inside the night band (03:00 São Paulo):
  // [yesterday 03:00..06:00] and [today 00:00..03:00] -> TWO stretches.
  const bands = computeNightBands("2026-11-19T03:00:00-03:00");
  assert.equal(bands.length, 2, "window ending inside night band shades two stretches");
  assert.deepEqual(
    bands,
    [
      { startPercent: 0, widthPercent: 12.5, x: 0, width: 25 },
      { startPercent: 87.5, widthPercent: 12.5, x: 175, width: 25 },
    ],
    "03:00 window shades end of last night (0..12.5%) and start of this night (87.5..100%)",
  );
}
{
  // UTC instant 05:30Z = 02:30 in São Paulo (inside night band).
  const bands = computeNightBands("2026-11-19T05:30:00Z");
  assert.equal(bands.length, 2, "UTC instant inside São Paulo night band shades two stretches");
  assert.equal(bands[0].startPercent, 0);
  assert.ok(Math.abs(bands[0].widthPercent - 14.58) < 0.05, `first stretch 3.5h, saw ${bands[0].widthPercent}`);
  assert.ok(Math.abs(bands[1].startPercent - 89.58) < 0.05, `second stretch starts at 21.5h, saw ${bands[1].startPercent}`);
  assert.ok(Math.abs(bands[1].widthPercent - 10.42) < 0.05, `second stretch 2.5h, saw ${bands[1].widthPercent}`);
  assert.ok(
    Math.abs(bands[0].widthPercent + bands[1].widthPercent - 25) < 0.05,
    "the two stretches sum to 6 hours (25% of 24h)",
  );
}
{
  // Exact boundaries 00:00 and 06:00 have one stretch each.
  const atMidnight = computeNightBands("2026-11-19T00:00:00-03:00");
  assert.deepEqual(atMidnight, [{ startPercent: 0, widthPercent: 25, x: 0, width: 50 }], "00:00 window shades 0..25%");
  const atSix = computeNightBands("2026-11-19T06:00:00-03:00");
  assert.deepEqual(atSix, [{ startPercent: 75, widthPercent: 25, x: 150, width: 50 }], "06:00 window shades 75..100%");
  assert.deepEqual(computeNightBands("not-a-date"), [], "invalid end_at yields no night band");
}

// --- 4. Hour marks derived from end_at ---
{
  assert.deepEqual(
    computeHourMarks("2026-11-19T09:00:00-03:00"),
    [
      { label: "09h", percent: 0, align: "start" },
      { label: "00h", percent: 62.5, align: "center" },
      { label: "09h", percent: 100, align: "end" },
    ],
    "09:00 hour marks",
  );
  assert.deepEqual(
    computeHourMarks("2026-11-19T14:00:00-03:00"),
    [
      { label: "14h", percent: 0, align: "start" },
      { label: "00h", percent: 41.67, align: "center" },
      { label: "14h", percent: 100, align: "end" },
    ],
    "14:00 hour marks come from end_at, not hardcoded 09h",
  );
  assert.deepEqual(
    computeHourMarks("2026-11-19T03:00:00-03:00"),
    [
      { label: "03h", percent: 0, align: "start" },
      { label: "00h", percent: 87.5, align: "center" },
      { label: "03h", percent: 100, align: "end" },
    ],
    "03:00 hour marks keep 00h at 87.5%",
  );
  assert.deepEqual(
    computeHourMarks("2026-11-19T00:30:00-03:00"),
    [
      { label: "00:30", percent: 0, align: "start" },
      { label: "00:30", percent: 100, align: "end" },
    ],
    "00:30 suppresses colliding 00h near the edge and shows minutes",
  );
}

// --- 5. Series cell: full, nulls, isolated points, one value, none, zeros, absent ---
const END_AT = "2026-11-19T09:00:00-03:00";
{
  // Full 48-point series
  const full = Array.from({ length: 48 }, (_, i) => (i === 10 ? 363 : 100 + i));
  full[47] = 293;
  const cell = buildSeriesCell(full, { intervalMinutes: 30, endAt: END_AT });
  assert.equal(cell.kind, "series");
  assert.equal(cell.current, "293");
  assert.equal(cell.peak, "pico 363");
  assert.equal(cell.hasData, true);
  assert.equal(cell.segments.length, 1, "contiguous series produces one polyline segment");
  assert.equal(cell.segments[0].points.length, 48);
  assert.equal(cell.dots.length, 0);
  assert.equal(cell.nightBands.length, 1);
  assert.ok(cell.segments[0].points[0].x > 0 && cell.segments[0].points[47].x < SERIES_VIEWBOX_WIDTH);
}
{
  // Series with null gap splits into two segments (never bridges null)
  const cell = buildSeriesCell([10, 20, null, 30, 40], { intervalMinutes: 30, endAt: END_AT });
  assert.equal(cell.kind, "series");
  assert.equal(cell.current, "40");
  assert.equal(cell.peak, "pico 40");
  assert.equal(cell.segments.length, 2, "null splits the sparkline into two segments");
  assert.equal(cell.segments[0].points.length, 2);
  assert.equal(cell.segments[1].points.length, 2);
  assert.equal(cell.dots.length, 0);
}
{
  // Trailing null: current value is the last non-null
  const cell = buildSeriesCell([10, 50, null], { intervalMinutes: 30, endAt: END_AT });
  assert.equal(cell.current, "50", "current value skips trailing null");
  assert.equal(cell.peak, "pico 50");
  assert.equal(cell.segments.length, 1);
  assert.equal(cell.segments[0].points.length, 2);
}
{
  // Isolated single points around a null (snapshot-full.json log_errors = [20, null, 12])
  const cell = buildSeriesCell([20, null, 12], { intervalMinutes: 30, endAt: END_AT });
  assert.equal(cell.current, "12");
  assert.equal(cell.peak, "pico 20");
  assert.equal(cell.segments.length, 0, "singletons do not form polylines across nulls");
  assert.equal(cell.dots.length, 2, "two isolated readings render as two dots");
  assert.ok(cell.dots[0].x < cell.dots[1].x, "dots are ordered oldest first");
}
{
  // One value (alone, and surrounded by nulls)
  const alone = buildSeriesCell([146.2], { intervalMinutes: 30, endAt: END_AT });
  assert.equal(alone.kind, "series");
  assert.equal(alone.current, "146");
  assert.equal(alone.peak, "pico 146");
  assert.equal(alone.hasData, true);
  assert.equal(alone.segments.length, 0);
  assert.equal(alone.dots.length, 1, "one value renders as a dot");
  assert.ok(Number.isFinite(alone.dots[0].x) && Number.isFinite(alone.dots[0].y));

  const padded = buildSeriesCell([null, 42, null], { intervalMinutes: 30, endAt: END_AT });
  assert.equal(padded.current, "42");
  assert.equal(padded.peak, "pico 42");
  assert.equal(padded.dots.length, 1);
}
{
  // None: empty list and all-null list both render safely with night band and dash
  for (const emptyValues of [[], [null, null, null]]) {
    const cell = buildSeriesCell(emptyValues, { intervalMinutes: 30, endAt: END_AT });
    assert.equal(cell.kind, "series");
    assert.equal(cell.current, DASH);
    assert.equal(cell.peak, null);
    assert.equal(cell.hasData, false);
    assert.equal(cell.segments.length, 0);
    assert.equal(cell.dots.length, 0);
    assert.equal(cell.nightBands.length, 1, "empty series still keeps the night band");
  }
}
{
  // All zeros: current is "0", no peak text, flat line segment
  const zeros = buildSeriesCell([0, 0, 0], { intervalMinutes: 30, endAt: END_AT });
  assert.equal(zeros.current, "0");
  assert.equal(zeros.peak, null, "peak is omitted when max is zero");
  assert.equal(zeros.segments.length, 1);
}
{
  // Absent metric
  const absent = buildSeriesCell(undefined, { intervalMinutes: 30, endAt: END_AT });
  assert.equal(absent.kind, "absent");
  assert.equal(absent.current, DASH);
  assert.equal(absent.peak, null);
  assert.equal(absent.nightBands.length, 0);
}
{
  // Fallback cell
  const fb = buildFallbackCell(12);
  assert.equal(fb.kind, "fallback");
  assert.equal(fb.current, "12");
  assert.equal(fb.peak, null);
  assert.equal(fb.segments.length, 0);
  assert.equal(buildFallbackCell(undefined).current, DASH);
}

// --- 6. buildOvernightServicesView ---
{
  // Sample fixture WITH series
  const snap = summaryFrom(SAMPLE_DOC);
  const view = buildOvernightServicesView({
    series: snap.sources.series,
    logs: snap.sources.observability_logs,
    apm: snap.sources.observability_apm,
    monitors: snap.sources.observability_monitors,
  });
  assert.equal(view.mode, "series");
  assert.equal(view.status.state, "complete");
  assert.equal(view.rows.length, 1);
  assert.equal(view.rows[0].service, "service-a");
  assert.equal(view.rows[0].cells.log_errors.current, "12");
  assert.equal(view.rows[0].cells.log_errors.peak, "pico 20");
  assert.equal(view.rows[0].cells.log_errors.dots.length, 2);
  assert.equal(view.rows[0].cells.latency_p95_ms.current, "142");
  assert.equal(view.rows[0].cells.requests.current, "1.195");
  assert.equal(view.rows[0].cells.errors_5xx.current, "2");
  assert.equal(view.hourMarks.length, 3);
}
{
  // Repeated service in a shaped series source keeps first record and marks the source incomplete.
  const snap = summaryFrom(SAMPLE_DOC);
  const repeatedSeries = {
    ...snap.sources.series,
    records: [
      snap.sources.series.records[0],
      { service: "service-a", metrics: { log_errors: [999] } },
    ],
  };
  const view = buildOvernightServicesView({
    series: repeatedSeries,
    logs: snap.sources.observability_logs,
    apm: snap.sources.observability_apm,
    monitors: snap.sources.observability_monitors,
  });
  assert.equal(view.mode, "series");
  assert.equal(view.status.isComplete, false, "repeated service makes series source incomplete");
  assert.equal(view.status.state, "dropped");
  assert.ok(view.status.note?.includes("1 registro(s) inválido(s) descartado(s)"));
  assert.equal(view.rows.length, 1);
  assert.equal(view.rows[0].cells.log_errors.current, "12", "first record wins on repeat");
}
{
  // Absent series -> fallback to logs + APM, dashes in the HTTP columns, no line, no peak
  const doc = structuredClone(SAMPLE_DOC);
  delete doc.sources.series;
  const snap = summaryFrom(doc);
  const view = buildOvernightServicesView({
    series: snap.sources.series,
    logs: snap.sources.observability_logs,
    apm: snap.sources.observability_apm,
    monitors: snap.sources.observability_monitors,
  });
  assert.equal(view.mode, "fallback");
  assert.equal(view.status.state, "not_collected");
  assert.equal(view.hourMarks.length, 0, "no hour marks in fallback mode");
  assert.deepEqual(
    view.rows.map((r) => r.service),
    ["service-a", "service-b"],
    "union of logs, APM and monitors",
  );
  assert.equal(view.rows[0].cells.log_errors.kind, "fallback");
  assert.equal(view.rows[0].cells.log_errors.current, "12");
  assert.equal(view.rows[0].cells.log_errors.peak, null);
  assert.equal(view.rows[0].cells.latency_p95_ms.current, "146");
  assert.equal(view.rows[0].cells.requests.current, DASH);
  assert.equal(view.rows[0].cells.errors_5xx.current, DASH);
  // service-b has APM status no_data -> dash
  assert.equal(view.rows[1].cells.log_errors.current, DASH);
  assert.equal(view.rows[1].cells.latency_p95_ms.current, DASH);
  assert.equal(view.rows[1].cells.requests.current, DASH);
  assert.equal(view.rows[1].cells.errors_5xx.current, DASH);
}
{
  // Repeated service in fallback logs keeps first record and marks logs incomplete (via joinObservabilitySources).
  const doc = structuredClone(SAMPLE_DOC);
  delete doc.sources.series;
  const snap = summaryFrom(doc);
  const repeatedLogs = {
    ...snap.sources.observability_logs,
    error: "Synthetic duplicate warning",
    records: [
      { service: "service-a", errors_last_hour: 12 },
      { service: "service-a", errors_last_hour: 999 },
    ],
  };
  const view = buildOvernightServicesView({
    series: snap.sources.series,
    logs: repeatedLogs,
    apm: snap.sources.observability_apm,
    monitors: snap.sources.observability_monitors,
  });
  assert.equal(view.mode, "fallback");
  assert.equal(view.rows[0].cells.log_errors.current, "12", "first log record wins on repeat");
  assert.equal(
    view.rows[0].cells.log_errors.historical,
    true,
    "repeated log service makes logs partial_historical when error + last_success_at exist",
  );
  assert.equal(view.rows[0].cells.latency_p95_ms.historical, false, "complete APM stays non-historical");
}
{
  // Partial series draws the services it has under Table A's partial note
  const doc = structuredClone(SAMPLE_DOC);
  doc.sources.series.status = "partial";
  doc.sources.series.complete = false;
  const snap = summaryFrom(doc);
  const view = buildOvernightServicesView({
    series: snap.sources.series,
    logs: snap.sources.observability_logs,
    apm: snap.sources.observability_apm,
    monitors: snap.sources.observability_monitors,
  });
  assert.equal(view.mode, "series");
  assert.equal(view.status.state, "partial_historical");
  assert.ok(view.status.note && view.status.note.includes("parcial"));
  assert.equal(view.rows.length, 1);
  assert.equal(view.rows[0].cells.log_errors.historical, true);
}
{
  // Failed series keeping earlier records draws them as historical under error note
  const doc = structuredClone(SAMPLE_DOC);
  doc.sources.series.status = "error";
  doc.sources.series.complete = false;
  doc.sources.series.error = "Upstream timeout";
  const snap = summaryFrom(doc);
  const view = buildOvernightServicesView({
    series: snap.sources.series,
    logs: snap.sources.observability_logs,
    apm: snap.sources.observability_apm,
    monitors: snap.sources.observability_monitors,
  });
  assert.equal(view.mode, "series");
  assert.equal(view.status.state, "error");
  assert.ok(view.status.note && view.status.note.includes("falhou"));
  assert.equal(view.rows[0].cells.log_errors.historical, true);
}
{
  // Failed series holding nothing falls back to current values under error note
  const doc = structuredClone(SAMPLE_DOC);
  doc.sources.series.status = "error";
  doc.sources.series.complete = false;
  doc.sources.series.error = "Upstream timeout";
  doc.sources.series.records = [];
  const snap = summaryFrom(doc);
  const view = buildOvernightServicesView({
    series: snap.sources.series,
    logs: snap.sources.observability_logs,
    apm: snap.sources.observability_apm,
    monitors: snap.sources.observability_monitors,
  });
  assert.equal(view.mode, "fallback");
  assert.equal(view.status.state, "error");
  assert.ok(view.status.note && view.status.note.includes("falhou"));
  assert.equal(view.rows[0].service, "service-a");
  assert.equal(view.rows[0].cells.log_errors.current, "12");
  assert.equal(view.rows[0].cells.requests.current, DASH);
}
{
  // Complete series with zero records is a confirmed empty series (never falls back)
  const doc = structuredClone(SAMPLE_DOC);
  doc.sources.series.records = [];
  const snap = summaryFrom(doc);
  const view = buildOvernightServicesView({
    series: snap.sources.series,
    logs: snap.sources.observability_logs,
    apm: snap.sources.observability_apm,
    monitors: snap.sources.observability_monitors,
  });
  assert.equal(view.mode, "empty");
  assert.equal(view.rows.length, 0);
  assert.equal(view.empty?.title, "Nenhum registro nesta coleta");
  assert.ok(view.empty?.body.includes("zero confirmado"));
}
{
  // Historical snapshot overlay over services (both series mode and fallback mode)
  const snap = summaryFrom(SAMPLE_DOC);
  const histSeries = buildOvernightServicesView(
    {
      series: snap.sources.series,
      logs: snap.sources.observability_logs,
      apm: snap.sources.observability_apm,
      monitors: snap.sources.observability_monitors,
    },
    { historical: true },
  );
  assert.equal(histSeries.mode, "series");
  assert.equal(histSeries.status.state, "historical", "historical overlay marks collected series historical");
  assert.equal(histSeries.status.glyph, "◌");
  assert.equal(histSeries.rows[0].cells.log_errors.historical, true, "series cells marked historical");
  assert.equal(histSeries.rows[0].cells.requests.historical, true);

  const noSeriesDoc = structuredClone(SAMPLE_DOC);
  delete noSeriesDoc.sources.series;
  const noSeriesSnap = summaryFrom(noSeriesDoc);
  const histFallback = buildOvernightServicesView(
    {
      series: noSeriesSnap.sources.series,
      logs: noSeriesSnap.sources.observability_logs,
      apm: noSeriesSnap.sources.observability_apm,
      monitors: noSeriesSnap.sources.observability_monitors,
    },
    { historical: true },
  );
  assert.equal(histFallback.mode, "fallback");
  assert.equal(histFallback.status.state, "not_collected", "not_collected series stays not_collected under historical overlay");
  assert.equal(histFallback.rows[0].cells.log_errors.historical, true, "fallback log cells marked historical");
  assert.equal(histFallback.rows[0].cells.latency_p95_ms.historical, true, "fallback APM cells marked historical");
}

// --- 7. describeOvernightLoad ---
{
  const snap = summaryFrom(SAMPLE_DOC);
  const view = describeOvernightLoad(snap.sources.daily_load, MORNING);
  assert.equal(view.status.state, "complete");
  assert.equal(view.today.available, true);
  assert.equal(view.today.frameGlyph, "✓");
  assert.equal(view.today.frameTone, "text");
  assert.equal(view.today.cardGlyph, "✓");
  assert.equal(view.today.cardBg, "brand");
  assert.equal(view.today.label, "Carga diária: Rodou no horário");
  assert.equal(view.today.start, "04:15");
  assert.equal(view.today.end, "05:05");
  assert.equal(view.today.duration, "50 min 0 s");
  // Sample fixture has [2026-11-19, 2026-11-18] -> today excluded, 1 previous
  assert.equal(view.previous.length, 1);
  assert.equal(view.previous[0].date, "2026-11-18");
  assert.equal(view.previous[0].label, "qua 18/11");
  assert.equal(view.previous[0].glyph, "✓");
  assert.equal(view.previous[0].start, "04:20");
  assert.equal(view.previous[0].end, "05:10");
  assert.equal(view.previous[0].duration, "50 min 0 s");
}
{
  // All five day statuses follow prototype glyph set and Table F verdicts
  const expected = {
    ok: { frameGlyph: "✓", frameTone: "text", cardGlyph: "✓", cardBg: "brand", verdict: "Rodou no horário" },
    late: { frameGlyph: "!", frameTone: "text", cardGlyph: "!", cardBg: "alert", verdict: "Rodou atrasada" },
    failed: { frameGlyph: "!", frameTone: "alert", cardGlyph: "!", cardBg: "alert", verdict: "Falhou" },
    not_run: { frameGlyph: "!", frameTone: "alert", cardGlyph: "!", cardBg: "alert", verdict: "Não rodou" },
    not_expected: {
      frameGlyph: DASH,
      frameTone: "muted",
      cardGlyph: EN_DASH,
      cardBg: "muted",
      verdict: "Sem carga esperada",
    },
  };
  for (const [dayStatus, spec] of Object.entries(expected)) {
    const doc = structuredClone(SAMPLE_DOC);
    doc.sources.daily_load.summary.day_status = dayStatus;
    const snap = summaryFrom(doc);
    const { today } = describeOvernightLoad(snap.sources.daily_load, MORNING);
    assert.equal(today.available, true, `${dayStatus}: available`);
    assert.equal(today.frameGlyph, spec.frameGlyph, `${dayStatus}: frameGlyph`);
    assert.equal(today.frameTone, spec.frameTone, `${dayStatus}: frameTone`);
    assert.equal(today.cardGlyph, spec.cardGlyph, `${dayStatus}: cardGlyph`);
    assert.equal(today.cardBg, spec.cardBg, `${dayStatus}: cardBg`);
    assert.equal(today.label, `Carga diária: ${spec.verdict}`, `${dayStatus}: label`);
  }
}
{
  // Previous days draw ✓ as the prototype does, never branching on deployment-specific state strings
  const doc = structuredClone(SAMPLE_DOC);
  doc.sources.daily_load.days = [
    { date: "2026-11-18", started_at: "2026-11-18T07:25:00-03:00", finished_at: "2026-11-18T08:11:37-03:00", state: "FAILED" },
    { date: "2026-11-17", started_at: "2026-11-17T03:25:00-03:00", finished_at: "2026-11-17T04:08:59-03:00", state: "CUSTOM_STATE" },
    { date: "2026-11-14", started_at: "2026-11-14T03:18:00-03:00", finished_at: "2026-11-14T04:00:59-03:00" },
  ];
  const snap = summaryFrom(doc);
  const view = describeOvernightLoad(snap.sources.daily_load, MORNING);
  assert.deepEqual(
    view.previous.map((d) => d.glyph),
    ["✓", "✓", "✓"],
    "previous day glyph follows prototype without matching deployment-specific run state names",
  );
}
{
  // Tokyo next day is still 19/11 in São Paulo -> still available
  const snap = summaryFrom(SAMPLE_DOC);
  assert.equal(describeOvernightLoad(snap.sources.daily_load, TOKYO_NEXT_DAY).today.available, true);
  // Just after midnight in São Paulo -> 19/11 is before today -> unavailable
  const stale = describeOvernightLoad(snap.sources.daily_load, AFTER_MIDNIGHT);
  assert.equal(stale.today.available, false);
  assert.equal(stale.today.frameGlyph, "⊘");
  assert.equal(stale.today.cardGlyph, "!");
  assert.equal(stale.today.start, DASH);
  assert.equal(stale.today.end, DASH);
  assert.equal(stale.today.duration, DASH);
}
{
  // not_collected daily load (null source and explicit not_collected source)
  for (const src of [null, { ...summaryFrom(SAMPLE_DOC).sources.daily_load, status: "not_collected", complete: false }]) {
    const view = describeOvernightLoad(src, MORNING);
    assert.equal(view.status.state, "not_collected");
    assert.equal(view.today.available, false);
    assert.equal(view.today.frameGlyph, DASH, "not_collected frame glyph is em dash");
    assert.equal(view.today.frameTone, "muted");
    assert.equal(view.today.cardGlyph, EN_DASH, "not_collected card glyph is en dash per prototype");
    assert.equal(view.today.cardBg, "muted");
    assert.equal(view.today.label, "Carga diária: Não coletado");
    assert.equal(view.today.start, DASH);
    assert.equal(view.today.end, DASH);
    assert.equal(view.today.duration, DASH);
  }
}
{
  // error daily load -> unavailable with prototype's ⊘ (frame) and ! (card)
  const doc = structuredClone(SAMPLE_DOC);
  doc.sources.daily_load.status = "error";
  doc.sources.daily_load.complete = false;
  doc.sources.daily_load.error = "Synthetic AWS error";
  const snap = summaryFrom(doc);
  const view = describeOvernightLoad(snap.sources.daily_load, MORNING);
  assert.equal(view.status.state, "error");
  assert.equal(view.today.available, false);
  assert.equal(view.today.frameGlyph, "⊘", "error frame glyph matches prototype ⊘");
  assert.equal(view.today.frameTone, "alert");
  assert.equal(view.today.cardGlyph, "!");
  assert.equal(view.today.cardBg, "alert");
  assert.equal(view.today.label, "Carga diária: Erro na coleta");
  assert.equal(view.today.start, DASH);
  assert.equal(view.today.end, DASH);
  assert.equal(view.today.duration, DASH);
}
{
  // auth_expired ("Madrugada indisponível") with 5 prior days -> today unavailable, 4 previous kept
  const doc = structuredClone(SAMPLE_DOC);
  doc.sources.daily_load.status = "auth_expired";
  doc.sources.daily_load.complete = false;
  doc.sources.daily_load.summary = { date: "2026-11-18", day_status: "late" };
  doc.sources.daily_load.days = [
    { date: "2026-11-18", started_at: "2026-11-18T07:25:00-03:00", finished_at: "2026-11-18T08:11:37-03:00", state: "SUCCEEDED" },
    { date: "2026-11-17", started_at: "2026-11-17T03:25:00-03:00", finished_at: "2026-11-17T04:08:59-03:00", state: "SUCCEEDED" },
    { date: "2026-11-14", started_at: "2026-11-14T03:18:00-03:00", finished_at: "2026-11-14T04:00:59-03:00", state: "SUCCEEDED" },
    { date: "2026-11-13", started_at: "2026-11-13T03:53:00-03:00", finished_at: "2026-11-13T04:39:51-03:00", state: "SUCCEEDED" },
    { date: "2026-11-12", started_at: "2026-11-12T03:53:00-03:00", finished_at: "2026-11-12T04:35:38-03:00", state: "SUCCEEDED" },
  ];
  const snap = summaryFrom(doc);
  const view = describeOvernightLoad(snap.sources.daily_load, MORNING);
  assert.equal(view.status.state, "auth_expired");
  assert.equal(view.today.available, false);
  assert.equal(view.today.frameGlyph, "⊘");
  assert.equal(view.today.frameTone, "alert");
  assert.equal(view.today.cardGlyph, "!");
  assert.equal(view.today.cardBg, "alert");
  assert.equal(view.today.start, DASH);
  assert.equal(view.previous.length, 4, "exactly 4 previous loads kept");
  assert.deepEqual(
    view.previous.map((d) => d.label),
    ["qua 18/11", "ter 17/11", "sáb 14/11", "sex 13/11"],
  );
}
{
  // Historical snapshot marks today unavailable
  const snap = summaryFrom(SAMPLE_DOC);
  const view = describeOvernightLoad(snap.sources.daily_load, MORNING, { historical: true });
  assert.equal(view.status.state, "historical");
  assert.equal(view.today.available, false);
  assert.equal(view.today.frameGlyph, "⊘");
  assert.equal(view.today.cardGlyph, "!");
}

// --- 8. selectNewIncidents ---
{
  const snap = summaryFrom(SAMPLE_DOC);
  const news = selectNewIncidents(snap.sources.incidents, snap.comparison);
  assert.deepEqual(
    news.map((r) => r.number),
    ["INC00000001"],
    "only incidents with comparison kind === new are returned",
  );
  assert.deepEqual(
    selectNewIncidents(snap.sources.incidents, null),
    [],
    "hidden when comparison is absent",
  );
  assert.deepEqual(
    selectNewIncidents(snap.sources.incidents, snap.comparison, { historical: true }),
    [],
    "hidden when snapshot is historical",
  );
  const partialSource = { ...snap.sources.incidents, status: "partial", complete: false };
  assert.deepEqual(
    selectNewIncidents(partialSource, snap.comparison),
    [],
    "hidden when incidents source is not complete",
  );
}

console.log(
  "PASS work-series: night bands across midnight, hour marks from end_at, nulls/one/none cells, repeated-service incompleteness, fallback and historical services, overnight load (all statuses, error, not_collected) and new incidents",
);
