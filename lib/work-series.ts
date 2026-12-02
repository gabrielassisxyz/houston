// Madrugada (overnight screen): 24-hour series sparkline geometry, night-band
// stretches in America/Sao_Paulo, hour marks derived from `end_at`, fallback to
// log/APM current values when the `series` source is absent or empty on failure,
// today's daily-load glyph and previous four loads (reusing `lib/work-load.ts`),
// and new-incident selection (reusing `lib/work-compare.ts`).
//
// Pure on purpose (no `server-only`), importing only relative `./` modules so
// the transpile-then-`vm` loader of the pure tests can load it without a build.
import type {
  ComparisonBlock,
  DayStatus,
  ObservabilityApmRecord,
  ObservabilityLogRecord,
  ObservabilityMonitorRecord,
  SeriesMetricName,
  SeriesRecord,
} from "./snapshot-sources";
import { describeWorkComparison } from "./work-compare";
import {
  LOAD_TIME_ZONE,
  LOAD_VERDICTS,
  describeLoadDay,
  formatLoadDate,
  formatLoadDuration,
  formatLoadTime,
  isLoadBeforeToday,
} from "./work-load";
import {
  WORK_DASH,
  describeWorkEmptyBlock,
  describeWorkStatus,
  type WorkEmptyBlock,
  type WorkStatusDisplay,
} from "./work-status";
import type {
  SummaryDailyLoadSource,
  SummaryIncidentRecord,
  SummarySeriesSource,
  SummarySource,
} from "./work-summary";

export const SERIES_TIME_ZONE = LOAD_TIME_ZONE;
export const SERIES_VIEWBOX_WIDTH = 200;
export const SERIES_VIEWBOX_HEIGHT = 44;
export const SERIES_WINDOW_MINUTES = 24 * 60;
const SERIES_WINDOW_MS = SERIES_WINDOW_MINUTES * 60_000;
const NIGHT_START_HOUR = 0;
const NIGHT_END_HOUR = 6;
// Keep the middle 00h mark clear of the left and right edge hour labels.
const MIDDLE_MARK_MIN_PERCENT = 12;
const MIDDLE_MARK_MAX_PERCENT = 88;
const Y_HEADROOM = 1.15;
const Y_BOTTOM_INSET = 1;
const Y_VERTICAL_PAD = 6;

export interface SeriesColumnSpec {
  metric: SeriesMetricName;
  group: "datadog" | "cloudwatch";
  label: string;
}

export interface SeriesGroupSpec {
  id: "datadog" | "cloudwatch";
  label: string;
  columns: readonly SeriesColumnSpec[];
}

export const SERIES_GROUPS: readonly SeriesGroupSpec[] = [
  {
    id: "datadog",
    label: "Datadog",
    columns: [
      { metric: "log_errors", group: "datadog", label: "Erros de log / h" },
      { metric: "latency_p95_ms", group: "datadog", label: "Latência p95 (ms)" },
    ],
  },
  {
    id: "cloudwatch",
    label: "CloudWatch",
    columns: [
      { metric: "requests", group: "cloudwatch", label: "Requisições / h" },
      { metric: "errors_5xx", group: "cloudwatch", label: "Erros 5xx / h" },
    ],
  },
];

export const SERIES_COLUMNS: readonly SeriesColumnSpec[] = SERIES_GROUPS.flatMap((group) => group.columns);

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  date: string;
}

const zonedPartsFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: SERIES_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

const headerDateFormat = new Intl.DateTimeFormat("pt-BR", {
  timeZone: SERIES_TIME_ZONE,
  weekday: "long",
  day: "numeric",
  month: "long",
});

const shortWeekdayFormat = new Intl.DateTimeFormat("pt-BR", {
  timeZone: SERIES_TIME_ZONE,
  weekday: "short",
});

const valueIntFormat = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
const valueDecimalFormat = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function parseInstantMs(value: string | null | undefined): number | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

function zonedParts(ms: number): ZonedParts {
  const map: Record<string, string> = {};
  for (const part of zonedPartsFormat.formatToParts(new Date(ms))) {
    map[part.type] = part.value;
  }
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
    date: `${map.year}-${map.month}-${map.day}`,
  };
}

/**
 * Convert a São Paulo wall-clock date + hour into its epoch millisecond instant,
 * derived through Intl without assuming a fixed UTC offset.
 */
function zonedHourToMs(year: number, month: number, day: number, hour: number): number {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, 0, 0);
  // Two refinement steps converge exactly even across any historical DST boundary.
  let guess = targetAsUtc;
  for (let step = 0; step < 2; step += 1) {
    const actual = zonedParts(guess);
    const actualAsUtc = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, actual.second);
    guess += targetAsUtc - actualAsUtc;
  }
  return guess;
}

function nextCalendarDay(year: number, month: number, day: number): { year: number; month: number; day: number } {
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate() };
}

function calendarDatesInWindow(startMs: number, endMs: number): { year: number; month: number; day: number }[] {
  const first = zonedParts(startMs);
  const last = zonedParts(endMs);
  const dates: { year: number; month: number; day: number }[] = [];
  let cursor = { year: first.year, month: first.month, day: first.day };
  for (let guard = 0; guard < 4; guard += 1) {
    dates.push(cursor);
    const key = `${String(cursor.year).padStart(4, "0")}-${String(cursor.month).padStart(2, "0")}-${String(cursor.day).padStart(2, "0")}`;
    if (key >= last.date) break;
    cursor = nextCalendarDay(cursor.year, cursor.month, cursor.day);
  }
  return dates;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatHourMark(parts: ZonedParts): string {
  return parts.minute === 0 ? `${pad2(parts.hour)}h` : `${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

/** Format a series number in pt-BR: integers at >= 100, up to one decimal below. */
export function formatSeriesValue(value: number): string {
  if (!Number.isFinite(value)) return WORK_DASH;
  const normalized = Object.is(value, -0) ? 0 : value;
  return normalized >= 100 ? valueIntFormat.format(normalized) : valueDecimalFormat.format(normalized);
}

/** Header subtitle for Madrugada: "Quinta-feira, 19 de novembro", in São Paulo. */
export function formatOvernightHeaderDate(now: Date): string {
  const raw = headerDateFormat.format(now);
  return raw.length > 0 ? raw[0].toUpperCase() + raw.slice(1) : raw;
}

/** Previous-load column heading: "qua 18/11", read from `YYYY-MM-DD`. */
export function formatOvernightLoadDayLabel(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return formatLoadDate(date);
  const weekday = shortWeekdayFormat
    .format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0)))
    .replace(/\.$/, "");
  return `${weekday} ${match[3]}/${match[2]}`;
}

export interface NightBand {
  startPercent: number;
  widthPercent: number;
  x: number;
  width: number;
}

/**
 * Shaded 00:00–06:00 stretches in `America/Sao_Paulo` inside the 24-hour
 * window ending at `endAt`. A window ending strictly inside the night band
 * holds two stretches: the end of last night and the start of this one.
 */
export function computeNightBands(endAt: string, width = SERIES_VIEWBOX_WIDTH): NightBand[] {
  const endMs = parseInstantMs(endAt);
  if (endMs === null) return [];
  const startMs = endMs - SERIES_WINDOW_MS;
  const bands: NightBand[] = [];
  for (const cal of calendarDatesInWindow(startMs, endMs)) {
    const nightStart = zonedHourToMs(cal.year, cal.month, cal.day, NIGHT_START_HOUR);
    const nightEnd = zonedHourToMs(cal.year, cal.month, cal.day, NIGHT_END_HOUR);
    const left = Math.max(startMs, nightStart);
    const right = Math.min(endMs, nightEnd);
    if (right <= left) continue;
    const startShare = (left - startMs) / SERIES_WINDOW_MS;
    const widthShare = (right - left) / SERIES_WINDOW_MS;
    bands.push({
      startPercent: round2(startShare * 100),
      widthPercent: round2(widthShare * 100),
      x: round1(startShare * width),
      width: round1(widthShare * width),
    });
  }
  return bands;
}

export interface SeriesHourMark {
  label: string;
  percent: number;
  align: "start" | "center" | "end";
}

/**
 * The hour marks beneath a 24-hour sparkline, derived from `endAt` in
 * `America/Sao_Paulo`: the window start, midnight ("00h") when it sits clear
 * of the two edges, and the window end.
 */
export function computeHourMarks(endAt: string): SeriesHourMark[] {
  const endMs = parseInstantMs(endAt);
  if (endMs === null) return [];
  const startMs = endMs - SERIES_WINDOW_MS;
  const startParts = zonedParts(startMs);
  const endParts = zonedParts(endMs);
  const marks: SeriesHourMark[] = [{ label: formatHourMark(startParts), percent: 0, align: "start" }];

  for (const cal of calendarDatesInWindow(startMs, endMs)) {
    const midnightMs = zonedHourToMs(cal.year, cal.month, cal.day, 0);
    if (midnightMs <= startMs || midnightMs >= endMs) continue;
    const percent = round2(((midnightMs - startMs) / SERIES_WINDOW_MS) * 100);
    if (percent >= MIDDLE_MARK_MIN_PERCENT && percent <= MIDDLE_MARK_MAX_PERCENT) {
      marks.push({ label: "00h", percent, align: "center" });
      break;
    }
  }

  marks.push({ label: formatHourMark(endParts), percent: 100, align: "end" });
  return marks;
}

export interface SeriesPoint {
  index: number;
  value: number;
  x: number;
  y: number;
}

export interface SeriesSegment {
  points: SeriesPoint[];
  polyline: string;
  polygon: string;
}

export interface SeriesCellView {
  kind: "series" | "fallback" | "absent";
  current: string;
  peak: string | null;
  hasData: boolean;
  segments: SeriesSegment[];
  dots: SeriesPoint[];
  nightBands: NightBand[];
  historical: boolean;
}

export interface SeriesCellOptions {
  intervalMinutes: number;
  endAt: string;
  historical?: boolean;
  width?: number;
  height?: number;
}

/**
 * Compute one sparkline cell from a metric's buckets (oldest first, last
 * bucket ending at `endAt`). Nulls split the line so missing readings are
 * never bridged; a single isolated value becomes a dot; an empty or all-null
 * list still renders the night band and baseline with a dash for current.
 */
export function buildSeriesCell(
  values: readonly (number | null)[] | undefined,
  options: SeriesCellOptions,
): SeriesCellView {
  const historical = options.historical === true;
  if (values === undefined) {
    return {
      kind: "absent",
      current: WORK_DASH,
      peak: null,
      hasData: false,
      segments: [],
      dots: [],
      nightBands: [],
      historical,
    };
  }

  const width = options.width ?? SERIES_VIEWBOX_WIDTH;
  const height = options.height ?? SERIES_VIEWBOX_HEIGHT;
  const interval = options.intervalMinutes;
  const nightBands = computeNightBands(options.endAt, width);

  let lastNonNull: number | null = null;
  let maxVal = -Infinity;
  for (const entry of values) {
    if (typeof entry === "number" && Number.isFinite(entry)) {
      lastNonNull = entry;
      if (entry > maxVal) maxVal = entry;
    }
  }

  if (lastNonNull === null) {
    return {
      kind: "series",
      current: WORK_DASH,
      peak: null,
      hasData: false,
      segments: [],
      dots: [],
      nightBands,
      historical,
    };
  }

  const top = (maxVal > 0 ? maxVal : 1) * Y_HEADROOM;
  const count = values.length;
  const runs: SeriesPoint[][] = [];
  let currentRun: SeriesPoint[] = [];

  for (let i = 0; i < count; i += 1) {
    const raw = values[i];
    if (typeof raw !== "number" || !Number.isFinite(raw)) {
      if (currentRun.length > 0) {
        runs.push(currentRun);
        currentRun = [];
      }
      continue;
    }
    // Center each bucket inside its [start, end] interval in the 24-hour window.
    const minutesFromStart = Math.min(
      SERIES_WINDOW_MINUTES,
      Math.max(0, SERIES_WINDOW_MINUTES - (count - i - 0.5) * interval),
    );
    const x = round1((minutesFromStart / SERIES_WINDOW_MINUTES) * width);
    const y = round1(height - Y_BOTTOM_INSET - (raw / top) * (height - Y_VERTICAL_PAD));
    currentRun.push({ index: i, value: raw, x, y });
  }
  if (currentRun.length > 0) runs.push(currentRun);

  const segments: SeriesSegment[] = [];
  const dots: SeriesPoint[] = [];
  for (const run of runs) {
    if (run.length === 1) {
      dots.push(run[0]);
    } else {
      const polyline = run.map((pt) => `${pt.x},${pt.y}`).join(" ");
      const polygon = `${run[0].x},${height} ${polyline} ${run[run.length - 1].x},${height}`;
      segments.push({ points: run, polyline, polygon });
    }
  }

  return {
    kind: "series",
    current: formatSeriesValue(lastNonNull),
    peak: maxVal > 0 ? `pico ${formatSeriesValue(maxVal)}` : null,
    hasData: true,
    segments,
    dots,
    nightBands,
    historical,
  };
}

/** A cell without a 24-hour series: current value from another source (or a dash), no line, no peak. */
export function buildFallbackCell(value: number | null | undefined, historical = false): SeriesCellView {
  return {
    kind: "fallback",
    current: typeof value === "number" && Number.isFinite(value) ? formatSeriesValue(value) : WORK_DASH,
    peak: null,
    hasData: false,
    segments: [],
    dots: [],
    nightBands: [],
    historical,
  };
}

export interface OvernightServiceRow {
  service: string;
  cells: Record<SeriesMetricName, SeriesCellView>;
}

export interface OvernightServicesSources {
  series: SummarySeriesSource | null | undefined;
  logs: SummarySource<ObservabilityLogRecord> | null | undefined;
  apm: SummarySource<ObservabilityApmRecord> | null | undefined;
  monitors: SummarySource<ObservabilityMonitorRecord> | null | undefined;
}

export interface OvernightServicesView {
  mode: "series" | "fallback" | "empty";
  status: WorkStatusDisplay;
  rows: OvernightServiceRow[];
  hourMarks: SeriesHourMark[];
  empty: WorkEmptyBlock | null;
}

function indexByService<R extends { service: string }>(records: readonly R[] | undefined): Map<string, R> {
  const byService = new Map<string, R>();
  if (!Array.isArray(records)) return byService;
  for (const record of records) {
    if (!byService.has(record.service)) byService.set(record.service, record);
  }
  return byService;
}

function unionServices(...maps: Map<string, unknown>[]): string[] {
  const seen = new Set<string>();
  for (const map of maps) {
    for (const service of map.keys()) seen.add(service);
  }
  return [...seen];
}

function hasValidSeriesWindow(series: SummarySeriesSource | null | undefined): series is SummarySeriesSource & {
  interval_minutes: number;
  end_at: string;
} {
  if (!series) return false;
  return (
    typeof series.interval_minutes === "number" &&
    Number.isSafeInteger(series.interval_minutes) &&
    series.interval_minutes > 0 &&
    parseInstantMs(series.end_at) !== null
  );
}

/**
 * Build the Services section of Madrugada. Uses `series` when it carries
 * records with a valid window; shows Table A's confirmed empty block when
 * `series` is complete with zero records; otherwise falls back to current
 * values from `observability_logs` and `observability_apm` with dashes in the
 * two CloudWatch columns, keeping the `series` source's own Table A state.
 */
export function buildOvernightServicesView(
  sources: OvernightServicesSources,
  options: { historical?: boolean } = {},
): OvernightServicesView {
  const historical = options.historical === true;
  const seriesStatus = describeWorkStatus(sources.series, { historical });
  const seriesRecords = sources.series?.records ?? [];

  if (!seriesStatus.isNotCollected && seriesRecords.length > 0 && hasValidSeriesWindow(sources.series)) {
    const byService = indexByService<SeriesRecord>(seriesRecords);
    const intervalMinutes = sources.series.interval_minutes;
    const endAt = sources.series.end_at;
    const rows: OvernightServiceRow[] = [...byService.values()].map((record) => ({
      service: record.service,
      cells: {
        log_errors: buildSeriesCell(record.metrics.log_errors, {
          intervalMinutes,
          endAt,
          historical: seriesStatus.isHistorical,
        }),
        latency_p95_ms: buildSeriesCell(record.metrics.latency_p95_ms, {
          intervalMinutes,
          endAt,
          historical: seriesStatus.isHistorical,
        }),
        requests: buildSeriesCell(record.metrics.requests, {
          intervalMinutes,
          endAt,
          historical: seriesStatus.isHistorical,
        }),
        errors_5xx: buildSeriesCell(record.metrics.errors_5xx, {
          intervalMinutes,
          endAt,
          historical: seriesStatus.isHistorical,
        }),
      },
    }));
    return {
      mode: "series",
      status: seriesStatus,
      rows,
      hourMarks: computeHourMarks(endAt),
      empty: null,
    };
  }

  if (seriesStatus.isComplete && seriesRecords.length === 0) {
    return {
      mode: "empty",
      status: seriesStatus,
      rows: [],
      hourMarks: [],
      empty: describeWorkEmptyBlock(seriesStatus, { total: 0 }),
    };
  }

  const logsStatus = describeWorkStatus(sources.logs, { historical });
  const apmStatus = describeWorkStatus(sources.apm, { historical });
  const monitorsStatus = describeWorkStatus(sources.monitors, { historical });
  const logsByService = indexByService(sources.logs?.records);
  const apmByService = indexByService(sources.apm?.records);
  const monitorsByService = indexByService(sources.monitors?.records);
  const services = unionServices(logsByService, apmByService, monitorsByService);

  if (services.length === 0) {
    const allNotCollected =
      seriesStatus.isNotCollected &&
      logsStatus.isNotCollected &&
      apmStatus.isNotCollected &&
      monitorsStatus.isNotCollected;
    const fallbackConfirmedEmpty =
      seriesStatus.isNotCollected &&
      logsStatus.isComplete &&
      apmStatus.isComplete &&
      monitorsStatus.isComplete;
    return {
      mode: "empty",
      status: seriesStatus,
      rows: [],
      hourMarks: [],
      empty: describeWorkEmptyBlock({ isNotCollected: allNotCollected, isComplete: fallbackConfirmedEmpty }, { total: 0 }),
    };
  }

  const rows: OvernightServiceRow[] = services.map((service) => {
    const log = logsByService.get(service);
    const apm = apmByService.get(service);
    return {
      service,
      cells: {
        log_errors: buildFallbackCell(log?.errors_last_hour, logsStatus.isHistorical),
        latency_p95_ms: buildFallbackCell(apm?.status === "ok" ? apm.latency_p95_ms : undefined, apmStatus.isHistorical),
        requests: buildFallbackCell(undefined, false),
        errors_5xx: buildFallbackCell(undefined, false),
      },
    };
  });

  return {
    mode: "fallback",
    status: seriesStatus,
    rows,
    hourMarks: [],
    empty: null,
  };
}

export type OvernightLoadGlyphTone = "text" | "muted" | "alert";
export type OvernightLoadCardBg = "brand" | "text" | "alert" | "muted";

export interface OvernightLoadTodayView {
  available: boolean;
  frameGlyph: string;
  frameTone: OvernightLoadGlyphTone;
  cardGlyph: string;
  cardBg: OvernightLoadCardBg;
  label: string;
  dayStatus: DayStatus | null;
  start: string;
  end: string;
  duration: string;
}

export interface OvernightLoadPreviousDay {
  date: string;
  label: string;
  glyph: string;
  glyphAlert: boolean;
  start: string;
  end: string;
  duration: string;
}

export interface OvernightLoadView {
  status: WorkStatusDisplay;
  today: OvernightLoadTodayView;
  previous: OvernightLoadPreviousDay[];
}

const DAY_STATUS_GLYPH: Record<
  DayStatus,
  { frameGlyph: string; frameTone: OvernightLoadGlyphTone; cardGlyph: string; cardBg: OvernightLoadCardBg }
> = {
  ok: { frameGlyph: "✓", frameTone: "text", cardGlyph: "✓", cardBg: "brand" },
  late: { frameGlyph: "!", frameTone: "text", cardGlyph: "!", cardBg: "text" },
  failed: { frameGlyph: "✕", frameTone: "alert", cardGlyph: "✕", cardBg: "alert" },
  not_run: { frameGlyph: "!", frameTone: "alert", cardGlyph: "!", cardBg: "alert" },
  not_expected: { frameGlyph: WORK_DASH, frameTone: "muted", cardGlyph: WORK_DASH, cardBg: "muted" },
};

function unavailableToday(
  frameGlyph: string,
  frameTone: OvernightLoadGlyphTone,
  cardGlyph: string,
  cardBg: OvernightLoadCardBg,
  reason: string,
): OvernightLoadTodayView {
  return {
    available: false,
    frameGlyph,
    frameTone,
    cardGlyph,
    cardBg,
    label: `Carga diária: ${reason}`,
    dayStatus: null,
    start: WORK_DASH,
    end: WORK_DASH,
    duration: WORK_DASH,
  };
}

function previousDayGlyph(state: string | undefined): { glyph: string; glyphAlert: boolean } {
  if (state === "SUCCEEDED") return { glyph: "✓", glyphAlert: false };
  if (state === "FAILED") return { glyph: "✕", glyphAlert: true };
  if (typeof state === "string" && state.trim() !== "") return { glyph: "◐", glyphAlert: false };
  return { glyph: WORK_DASH, glyphAlert: false };
}

/**
 * Derive today's load card + frame entry glyph and the four previous loads
 * from `daily_load`, delegating all day verdicts, time formatting and day
 * boundaries in São Paulo to `lib/work-load.ts`.
 */
export function describeOvernightLoad(
  source: SummaryDailyLoadSource | null | undefined,
  now: Date,
  options: { historical?: boolean } = {},
): OvernightLoadView {
  const historical = options.historical === true;
  const status = describeWorkStatus(source, { historical, total: 0 });

  let today: OvernightLoadTodayView;
  if (!source || status.isNotCollected) {
    today = unavailableToday(WORK_DASH, "muted", WORK_DASH, "muted", "Não coletado");
  } else if (historical) {
    today = unavailableToday("⊘", "alert", "!", "alert", "Histórico");
  } else if (status.state === "auth_expired") {
    today = unavailableToday("⊘", "alert", "!", "alert", "Sessão expirada");
  } else if (status.state === "error") {
    today = unavailableToday("✕", "alert", "!", "alert", "Erro na coleta");
  } else if (source.summary === undefined || isLoadBeforeToday(source.summary.date, now)) {
    today = unavailableToday("⊘", "alert", "!", "alert", "Sem dado de hoje");
  } else {
    const summary = source.summary;
    const style = DAY_STATUS_GLYPH[summary.day_status];
    today = {
      available: true,
      frameGlyph: style.frameGlyph,
      frameTone: style.frameTone,
      cardGlyph: style.cardGlyph,
      cardBg: style.cardBg,
      label: `Carga diária: ${LOAD_VERDICTS[summary.day_status]}`,
      dayStatus: summary.day_status,
      start: formatLoadTime(summary.started_at, summary.date),
      end: formatLoadTime(summary.finished_at, summary.date),
      duration: formatLoadDuration(summary.started_at, summary.finished_at),
    };
  }

  const previous = (source?.days ?? [])
    .filter((day) => isLoadBeforeToday(day.date, now))
    .slice(0, 4)
    .map((day) => {
      const described = describeLoadDay(day);
      const mark = previousDayGlyph(day.state);
      return {
        date: day.date,
        label: formatOvernightLoadDayLabel(day.date),
        glyph: mark.glyph,
        glyphAlert: mark.glyphAlert,
        start: described.start,
        end: described.end,
        duration: described.duration,
      };
    });

  return { status, today, previous };
}

/**
 * Incidents marked `new` by an available comparison on a complete (and
 * non-historical) incidents source. Empty whenever the comparison is
 * unavailable or there are no new incidents.
 */
export function selectNewIncidents(
  source: SummarySource<SummaryIncidentRecord> | null | undefined,
  comparison: ComparisonBlock | null | undefined,
  options: { historical?: boolean } = {},
): SummaryIncidentRecord[] {
  const comp = describeWorkComparison(source, comparison, "incidents", options);
  if (!comp.available) return [];
  return (source?.records ?? []).filter((record) => comp.marksFor(record.key).isNew);
}
