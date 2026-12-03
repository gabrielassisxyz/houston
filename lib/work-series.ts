// 24-hour series sparkline geometry, night-band stretches in America/Sao_Paulo,
// hour marks derived from `end_at`, number formatting, and cell view builders
// for Madrugada's services grid.
//
// Pure on purpose (no `server-only`), importing only relative `./` modules so
// the transpile-then-`vm` loader of the pure tests can load it without a build.
import type { SeriesMetricName } from "./snapshot-sources";
import { LOAD_TIME_ZONE, parseInstant, zoned, type ZonedTime } from "./work-load";
import { WORK_DASH } from "./work-status";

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
  group: "logs_apm" | "http_server";
  label: string;
}

export interface SeriesGroupSpec {
  id: "logs_apm" | "http_server";
  label: string;
  columns: readonly SeriesColumnSpec[];
}

export const SERIES_GROUPS: readonly SeriesGroupSpec[] = [
  {
    id: "logs_apm",
    label: "Logs e APM",
    columns: [
      { metric: "log_errors", group: "logs_apm", label: "Erros de log / h" },
      { metric: "latency_p95_ms", group: "logs_apm", label: "Latência p95 (ms)" },
    ],
  },
  {
    id: "http_server",
    label: "HTTP do servidor",
    columns: [
      { metric: "requests", group: "http_server", label: "Requisições / h" },
      { metric: "errors_5xx", group: "http_server", label: "Erros 5xx / h" },
    ],
  },
];

export const SERIES_COLUMNS: readonly SeriesColumnSpec[] = SERIES_GROUPS.flatMap((group) => group.columns);

const valueIntFormat = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
const valueDecimalFormat = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function parseCalendarDate(date: string): { year: number; month: number; day: number } {
  const [year, month, day] = date.split("-").map(Number);
  return { year, month, day };
}

/**
 * Convert a São Paulo wall-clock date + hour into its epoch millisecond instant,
 * derived through `zoned` from `lib/work-load.ts` without assuming a fixed UTC offset.
 */
function zonedHourToMs(year: number, month: number, day: number, hour: number): number {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, 0, 0);
  // Two refinement steps converge exactly even across any historical DST boundary.
  let guess = targetAsUtc;
  for (let step = 0; step < 2; step += 1) {
    const actual = zoned(new Date(guess));
    const actualAsUtc = Date.parse(`${actual.date}T00:00:00Z`) + Math.round(actual.minutes * 60_000);
    guess += targetAsUtc - actualAsUtc;
  }
  return guess;
}

function nextCalendarDay(year: number, month: number, day: number): { year: number; month: number; day: number } {
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate() };
}

function calendarDatesInWindow(startMs: number, endMs: number): { year: number; month: number; day: number }[] {
  const first = zoned(new Date(startMs));
  const last = zoned(new Date(endMs));
  const dates: { year: number; month: number; day: number }[] = [];
  let cursor = parseCalendarDate(first.date);
  for (let guard = 0; guard < 4; guard += 1) {
    dates.push(cursor);
    const key = `${String(cursor.year).padStart(4, "0")}-${String(cursor.month).padStart(2, "0")}-${String(cursor.day).padStart(2, "0")}`;
    if (key >= last.date) break;
    cursor = nextCalendarDay(cursor.year, cursor.month, cursor.day);
  }
  return dates;
}

function formatHourMark(time: ZonedTime): string {
  return time.clock.endsWith(":00") ? `${time.clock.slice(0, 2)}h` : time.clock;
}

/** Format a series number in pt-BR: integers at >= 100, up to one decimal below. */
export function formatSeriesValue(value: number): string {
  if (!Number.isFinite(value)) return WORK_DASH;
  const normalized = Object.is(value, -0) ? 0 : value;
  return normalized >= 100 ? valueIntFormat.format(normalized) : valueDecimalFormat.format(normalized);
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
  const endInstant = parseInstant(endAt);
  if (endInstant === null) return [];
  const endMs = endInstant.getTime();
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
  const endInstant = parseInstant(endAt);
  if (endInstant === null) return [];
  const endMs = endInstant.getTime();
  const startMs = endMs - SERIES_WINDOW_MS;
  const startParts = zoned(new Date(startMs));
  const endParts = zoned(endInstant);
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
