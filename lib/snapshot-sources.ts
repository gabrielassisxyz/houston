// The newer sources and blocks of the snapshot contract: the daily load, the three
// observability sources, the optional 24-hour series and the comparison block.
// Pure on purpose (no `server-only`), importing only `./snapshot-detail` for the time
// kinds, so the transpile-then-`vm` loader of the pure tests can load it.
import {
  isCalendarDate,
  isIsoDateTime,
  isPlainObject,
  sameInstant,
  truncateUtf8Bytes,
  MAX_DETAIL_TEXT_BYTES,
} from "./snapshot-detail";

// The five values of the daily table. `ok` and `not_expected` are evidenced by the
// fixtures and the contract's mapping table; the other three are this bead's decision,
// reported as such, because the plan names the count but not the values.
export const DAY_STATUSES = ["ok", "late", "not_run", "failed", "not_expected"] as const;
export type DayStatus = (typeof DAY_STATUSES)[number];

export interface DailyLoadSummary {
  date: string;
  day_status: DayStatus;
  started_at?: string;
  finished_at?: string;
  state?: string;
  failures?: number;
  failures_since?: string;
}

export interface DailyLoadDay {
  date: string;
  started_at?: string;
  finished_at?: string;
  state?: string;
}

export interface DisplayPair {
  label: string;
  value: string;
}

export interface DailyLoadData {
  summary?: DailyLoadSummary;
  days: DailyLoadDay[];
  dispatch: DisplayPair[];
  alarms: DisplayPair[];
  dispatch_expected?: boolean;
}

export interface ObservabilityLogRecord {
  service: string;
  errors_last_hour?: number;
  errors_d1?: number;
  errors_d7?: number;
}

export interface ObservabilityApmRecord {
  service: string;
  status: "ok" | "no_data";
  latency_p95_ms?: number;
  error_rate?: number;
}

export interface ObservabilityMonitor {
  id: number;
  state: string;
}

export interface ObservabilityMonitorRecord {
  service: string;
  monitors: ObservabilityMonitor[];
}

export type SeriesMetricName = "log_errors" | "latency_p95_ms" | "requests" | "errors_5xx";
export interface SeriesRecord {
  service: string;
  metrics: Partial<Record<SeriesMetricName, (number | null)[]>>;
}

export interface SeriesData {
  interval_minutes?: number;
  end_at?: string;
}

export type ComparisonKind = "new" | "changed" | "same";
export type ComparisonChanged = "state" | "priority" | "group" | "assignee";
export interface ComparisonEntry {
  kind: ComparisonKind;
  changed: ComparisonChanged[];
  chronic: boolean;
}
export interface ComparisonLeft {
  key: string;
  label: string;
}
export interface ComparisonSourceResult {
  available: true;
  records: Record<string, ComparisonEntry>;
  left: ComparisonLeft[];
}
export interface ComparisonBlock {
  snapshot_at: string;
  reference: "yesterday" | "previous" | null;
  reference_at?: string;
  sources: Record<string, ComparisonSourceResult>;
}

function isNonNegativeSafeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isPositiveSafeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function serviceOf(record: unknown): string | undefined {
  if (!isPlainObject(record)) return undefined;
  if (typeof record.service !== "string" || record.service.trim().length === 0) return undefined;
  return record.service;
}

function optionalInstant(value: unknown): string | undefined {
  return typeof value === "string" && isIsoDateTime(value) ? value : undefined;
}

function optionalCalendarDate(value: unknown): string | undefined {
  return typeof value === "string" && isCalendarDate(value) ? value : undefined;
}

function truncateDisplay(value: string): string {
  // Display text outside the detail is kept verbatim except for the detail's own bound;
  // dispatch pairs are short label/value pairs, so cut them as the detail does to keep
  // one hostile 100 KB label from dominating the parsed snapshot.
  return truncateUtf8Bytes(value, MAX_DETAIL_TEXT_BYTES).text;
}

function parseDisplayPairs(raw: unknown): { pairs: DisplayPair[]; dropped: number } {
  if (!Array.isArray(raw)) return { pairs: [], dropped: 0 };
  const pairs: DisplayPair[] = [];
  let dropped = 0;
  for (const entry of raw) {
    if (!isPlainObject(entry) || typeof entry.label !== "string" || typeof entry.value !== "string") {
      dropped += 1;
      continue;
    }
    pairs.push({ label: truncateDisplay(entry.label), value: truncateDisplay(entry.value) });
  }
  return { pairs, dropped };
}

/**
 * Parse the five keys beside a daily-load envelope. `records` is not used. Returns the parsed
 * data with `extraIncomplete` true when the summary is missing or names an unknown status or
 * an unreadable date, when a day is dropped, when a pair entry is dropped, or when more than
 * five days are kept. An absent `dispatch_expected` shows neither of its two sentences and is
 * a valid state, so absent, `null` or non-boolean reads as absent and leaves completeness alone.
 */
export function parseDailyLoad(rawSource: unknown): {
  data: DailyLoadData;
  extraIncomplete: boolean;
  droppedDays: number;
} {
  const data: DailyLoadData = { days: [], dispatch: [], alarms: [] };
  let extraIncomplete = false;
  let droppedDays = 0;
  if (!isPlainObject(rawSource)) return { data, extraIncomplete: true, droppedDays: 0 };

  if (!isPlainObject(rawSource.summary)) {
    extraIncomplete = true;
  } else {
    const summary = rawSource.summary;
    const date = optionalCalendarDate(summary.date);
    const dayStatus =
      typeof summary.day_status === "string" && (DAY_STATUSES as readonly string[]).includes(summary.day_status)
        ? (summary.day_status as DayStatus)
        : undefined;
    if (date === undefined || dayStatus === undefined) {
      extraIncomplete = true;
    } else {
      const parsed: DailyLoadSummary = { date, day_status: dayStatus };
      const startedAt = optionalInstant(summary.started_at);
      if (startedAt !== undefined) parsed.started_at = startedAt;
      const finishedAt = optionalInstant(summary.finished_at);
      if (finishedAt !== undefined) parsed.finished_at = finishedAt;
      if (typeof summary.state === "string") parsed.state = summary.state;
      if (isNonNegativeSafeInt(summary.failures)) parsed.failures = summary.failures;
      const failuresSince = optionalCalendarDate(summary.failures_since);
      if (failuresSince !== undefined) parsed.failures_since = failuresSince;
      data.summary = parsed;
    }
  }

  if (rawSource.days === undefined || rawSource.days === null) {
    data.days = [];
  } else if (!Array.isArray(rawSource.days)) {
    extraIncomplete = true;
    data.days = [];
  } else {
    const seen = new Set<string>();
    const kept: DailyLoadDay[] = [];
    for (const entry of rawSource.days) {
      if (!isPlainObject(entry)) {
        droppedDays += 1;
        continue;
      }
      const date = optionalCalendarDate(entry.date);
      if (date === undefined || seen.has(date)) {
        droppedDays += 1;
        continue;
      }
      seen.add(date);
      const day: DailyLoadDay = { date };
      const startedAt = optionalInstant(entry.started_at);
      if (startedAt !== undefined) day.started_at = startedAt;
      const finishedAt = optionalInstant(entry.finished_at);
      if (finishedAt !== undefined) day.finished_at = finishedAt;
      if (typeof entry.state === "string") day.state = entry.state;
      kept.push(day);
    }
    if (kept.length > 5) {
      droppedDays += kept.length - 5;
      data.days = kept.slice(0, 5);
    } else {
      data.days = kept;
    }
    if (droppedDays > 0) extraIncomplete = true;
  }

  const dispatch = parseDisplayPairs(rawSource.dispatch);
  data.dispatch = dispatch.pairs;
  if (dispatch.dropped > 0) extraIncomplete = true;

  const alarms = parseDisplayPairs(rawSource.alarms);
  data.alarms = alarms.pairs;
  if (alarms.dropped > 0) extraIncomplete = true;

  if (typeof rawSource.dispatch_expected === "boolean") {
    data.dispatch_expected = rawSource.dispatch_expected;
  }

  return { data, extraIncomplete, droppedDays };
}

function optionalNonNegativeInt(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  return isNonNegativeSafeInt(value) ? value : undefined;
}

/**
 * Parse one observability-logs record. A missing number reads as absent (a dash on screen);
 * a present number of the wrong type drops the whole record.
 */
export function parseObservabilityLogRecord(raw: unknown): { record?: ObservabilityLogRecord; dropped: boolean } {
  const service = serviceOf(raw);
  if (service === undefined || !isPlainObject(raw)) return { dropped: true };
  const out: ObservabilityLogRecord = { service };
  for (const field of ["errors_last_hour", "errors_d1", "errors_d7"] as const) {
    const value = raw[field];
    if (value === undefined || value === null) continue;
    const parsed = optionalNonNegativeInt(value);
    if (parsed === undefined) return { dropped: true };
    out[field] = parsed;
  }
  return { record: out, dropped: false };
}

export function parseObservabilityApmRecord(raw: unknown): { record?: ObservabilityApmRecord; dropped: boolean } {
  const service = serviceOf(raw);
  if (service === undefined || !isPlainObject(raw)) return { dropped: true };
  const status = raw.status;
  if (status !== "ok" && status !== "no_data") return { dropped: true };
  const out: ObservabilityApmRecord = { service, status };
  const latency = raw.latency_p95_ms;
  if (latency !== undefined && latency !== null) {
    if (!isNonNegativeFinite(latency)) return { dropped: true };
    out.latency_p95_ms = latency;
  }
  const rate = raw.error_rate;
  if (rate !== undefined && rate !== null) {
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate < 0 || rate > 1) return { dropped: true };
    out.error_rate = rate;
  }
  return { record: out, dropped: false };
}

export function parseObservabilityMonitorRecord(raw: unknown): {
  record?: ObservabilityMonitorRecord;
  dropped: boolean;
  droppedEntries: number;
} {
  const service = serviceOf(raw);
  if (service === undefined || !isPlainObject(raw)) return { dropped: true, droppedEntries: 0 };
  const monitorsRaw = raw.monitors;
  if (!Array.isArray(monitorsRaw)) return { dropped: true, droppedEntries: 0 };
  const monitors: ObservabilityMonitor[] = [];
  let droppedEntries = 0;
  for (const entry of monitorsRaw) {
    if (!isPlainObject(entry) || !isPositiveSafeInt(entry.id) || typeof entry.state !== "string") {
      droppedEntries += 1;
      continue;
    }
    monitors.push({ id: entry.id, state: entry.state });
  }
  return { record: { service, monitors }, dropped: false, droppedEntries };
}

/**
 * Parse the records of one observability source. Repeated services keep the first record;
 * the rest are dropped. Malformed monitor entries are dropped inside their record.
 * Returns `extraIncomplete` true when a repeated service or a malformed monitor entry
 * was dropped, so the source reads partial even though no record was dropped.
 */
export function parseObservabilityRecords(
  rawRecords: unknown,
  kind: "logs" | "apm" | "monitors",
): { records: (ObservabilityLogRecord | ObservabilityApmRecord | ObservabilityMonitorRecord)[]; dropped: number; extraIncomplete: boolean } {
  const records: (ObservabilityLogRecord | ObservabilityApmRecord | ObservabilityMonitorRecord)[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  let extraIncomplete = false;
  if (!Array.isArray(rawRecords)) return { records, dropped: 0, extraIncomplete: false };
  for (const raw of rawRecords) {
    if (kind === "logs") {
      const parsed = parseObservabilityLogRecord(raw);
      if (parsed.dropped || parsed.record === undefined) {
        dropped += 1;
        continue;
      }
      if (seen.has(parsed.record.service)) {
        dropped += 1;
        extraIncomplete = true;
        continue;
      }
      seen.add(parsed.record.service);
      records.push(parsed.record);
    } else if (kind === "apm") {
      const parsed = parseObservabilityApmRecord(raw);
      if (parsed.dropped || parsed.record === undefined) {
        dropped += 1;
        continue;
      }
      if (seen.has(parsed.record.service)) {
        dropped += 1;
        extraIncomplete = true;
        continue;
      }
      seen.add(parsed.record.service);
      records.push(parsed.record);
    } else {
      const parsed = parseObservabilityMonitorRecord(raw);
      if (parsed.dropped || parsed.record === undefined) {
        dropped += 1;
        continue;
      }
      if (seen.has(parsed.record.service)) {
        dropped += 1;
        extraIncomplete = true;
        continue;
      }
      seen.add(parsed.record.service);
      if (parsed.droppedEntries > 0) extraIncomplete = true;
      records.push(parsed.record);
    }
  }
  return { records, dropped, extraIncomplete };
}

const SERIES_METRICS: readonly SeriesMetricName[] = ["log_errors", "latency_p95_ms", "requests", "errors_5xx"];

/**
 * A metric is a list of at most 48 numbers or nulls. A negative value drops its metric
 * and leaves the source complete; a list that is not numbers-or-nulls, or longer than
 * 48, drops its metric and makes the source incomplete. Returns the kept metrics with
 * `metricsDropped` true only when a metric was dropped for incompleteness.
 */
export function parseSeriesMetrics(rawMetrics: unknown): {
  metrics: Partial<Record<SeriesMetricName, (number | null)[]>>;
  metricsDropped: boolean;
} {
  const metrics: Partial<Record<SeriesMetricName, (number | null)[]>> = {};
  let metricsDropped = false;
  if (!isPlainObject(rawMetrics)) return { metrics, metricsDropped: false };
  for (const name of SERIES_METRICS) {
    const raw = rawMetrics[name];
    if (raw === undefined || raw === null) continue;
    if (!Array.isArray(raw) || raw.length > 48) {
      metricsDropped = true;
      continue;
    }
    const kept: (number | null)[] = [];
    let bad = false;
    let negative = false;
    for (const bucket of raw) {
      if (bucket === null) {
        kept.push(null);
        continue;
      }
      if (typeof bucket !== "number" || !Number.isFinite(bucket)) {
        bad = true;
        break;
      }
      if (bucket < 0) {
        negative = true;
        break;
      }
      kept.push(bucket);
    }
    if (bad) {
      metricsDropped = true;
      continue;
    }
    if (negative) {
      continue;
    }
    metrics[name] = kept;
  }
  return { metrics, metricsDropped };
}

export function parseSeriesExtras(rawSource: unknown): {
  interval_minutes?: number;
  end_at?: string;
  extrasInvalid: boolean;
} {
  if (!isPlainObject(rawSource)) return { extrasInvalid: true };
  const interval = rawSource.interval_minutes;
  const endAt = rawSource.end_at;
  if (!isPositiveSafeInt(interval)) return { extrasInvalid: true };
  if (typeof endAt !== "string" || !isIsoDateTime(endAt)) return { extrasInvalid: true };
  return { interval_minutes: interval, end_at: endAt, extrasInvalid: false };
}

/**
 * Parse the records of the series source. A service repeated keeps its first record;
 * a metric that is not a list of numbers-or-nulls is dropped. Either makes the source
 * incomplete. A negative value drops its metric and leaves the source complete.
 */
export function parseSeriesRecords(rawRecords: unknown): {
  records: SeriesRecord[];
  dropped: number;
  metricsDropped: boolean;
  longestList: number;
} {
  const records: SeriesRecord[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  let metricsDropped = false;
  let longestList = 0;
  if (!Array.isArray(rawRecords)) return { records, dropped: 0, metricsDropped: false, longestList: 0 };
  for (const raw of rawRecords) {
    const service = serviceOf(raw);
    if (service === undefined || !isPlainObject(raw)) {
      dropped += 1;
      continue;
    }
    if (seen.has(service)) {
      dropped += 1;
      metricsDropped = true;
      continue;
    }
    seen.add(service);
    const parsed = parseSeriesMetrics(raw.metrics);
    if (parsed.metricsDropped) metricsDropped = true;
    for (const list of Object.values(parsed.metrics)) {
      if (list.length > longestList) longestList = list.length;
    }
    records.push({ service, metrics: parsed.metrics });
  }
  return { records, dropped, metricsDropped, longestList };
}

const COMPARISON_KINDS: readonly string[] = ["new", "changed", "same"];
const COMPARISON_CHANGED: readonly string[] = ["state", "priority", "group", "assignee"];

/**
 * Parse the optional comparison block. The block's `snapshot_at` must be the same instant
 * as the file's `generated_at`, compared as instants so two offsets of one moment agree;
 * otherwise the whole block is ignored. An entry whose key is not in its source's records
 * is ignored. A source missing from `sources`, or with `available: false`, has no comparison.
 * Malformed entries are ignored; malformed blocks are ignored whole. `reference: null`
 * is a valid first collection with nothing to compare against, so an absent or `null`
 * `reference_at` is fine there; otherwise `reference_at` must be an instant.
 * Optional entry fields follow the compatibility rule: a wrong value reads as absent
 * with the record kept.
 */
export function parseComparison(
  raw: unknown,
  generatedAt: string | undefined,
  validKeysBySource: ReadonlyMap<string, ReadonlySet<string>>,
): ComparisonBlock | undefined {
  if (!isPlainObject(raw)) return undefined;
  const snapshotAt = raw.snapshot_at;
  if (typeof snapshotAt !== "string" || !isIsoDateTime(snapshotAt)) return undefined;
  if (generatedAt === undefined || !sameInstant(snapshotAt, generatedAt)) return undefined;
  const reference = raw.reference;
  if (reference !== "yesterday" && reference !== "previous" && reference !== null) return undefined;
  const referenceAt = raw.reference_at;
  let keptReferenceAt: string | undefined;
  if (reference === null) {
    if (referenceAt === undefined || referenceAt === null) {
      keptReferenceAt = undefined;
    } else if (typeof referenceAt === "string" && isIsoDateTime(referenceAt)) {
      keptReferenceAt = referenceAt;
    } else {
      return undefined;
    }
  } else {
    if (typeof referenceAt !== "string" || !isIsoDateTime(referenceAt)) return undefined;
    keptReferenceAt = referenceAt;
  }
  if (!isPlainObject(raw.sources)) return undefined;

  const sources: Record<string, ComparisonSourceResult> = {};
  for (const [name, rawSource] of Object.entries(raw.sources)) {
    if (!isPlainObject(rawSource)) continue;
    if (rawSource.available !== true) continue;
    const validKeys = validKeysBySource.get(name);
    if (validKeys === undefined) continue;
    const rawRecords = isPlainObject(rawSource.records) ? rawSource.records : {};
    const records: Record<string, ComparisonEntry> = {};
    for (const [key, entry] of Object.entries(rawRecords)) {
      if (!validKeys.has(key)) continue;
      if (!isPlainObject(entry)) continue;
      if (typeof entry.kind !== "string" || !COMPARISON_KINDS.includes(entry.kind)) continue;
      const changed: ComparisonChanged[] = [];
      if (Array.isArray(entry.changed)) {
        for (const item of entry.changed) {
          if (typeof item === "string" && COMPARISON_CHANGED.includes(item)) {
            changed.push(item as ComparisonChanged);
          }
        }
      }
      const chronic = typeof entry.chronic === "boolean" ? entry.chronic : false;
      records[key] = { kind: entry.kind as ComparisonKind, changed, chronic };
    }
    const left: ComparisonLeft[] = [];
    if (Array.isArray(rawSource.left)) {
      for (const item of rawSource.left) {
        if (!isPlainObject(item) || typeof item.key !== "string" || typeof item.label !== "string") continue;
        left.push({ key: item.key, label: item.label });
      }
    }
    sources[name] = { available: true, records, left };
  }
  return {
    snapshot_at: snapshotAt,
    reference,
    ...(keptReferenceAt === undefined ? {} : { reference_at: keptReferenceAt }),
    sources,
  };
}
