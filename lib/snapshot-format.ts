// Format version 1 of the snapshot file a local collector writes on the work machine: the part
// of it Houston reads, validated, and the one lookup of a ticket number across its ticket
// sources. Pure on purpose (no `server-only`), importing only relative `./` modules, so a
// test loads it without a build and the browser could share its types.
import { z } from "zod";
import {
  isCalendarDate,
  isIsoDateTime,
  isPlainObject,
  parseDetail,
  sameInstant,
  type IncidentDetail,
} from "./snapshot-detail";
import {
  parseComparison,
  parseDailyLoad,
  parseObservabilityRecords,
  parseSeriesExtras,
  parseSeriesRecords,
  type ComparisonBlock,
  type DailyLoadDay,
  type DailyLoadSummary,
  type DisplayPair,
  type ObservabilityApmRecord,
  type ObservabilityLogRecord,
  type ObservabilityMonitorRecord,
  type SeriesRecord,
} from "./snapshot-sources";

export { isCalendarDate, isIsoDateTime, sameInstant };
export type { IncidentDetail };

/** The ticket sources, in the order a lookup searches them. */
export const TICKET_SOURCES = [
  "incidents",
  "changes",
  "work_tracker_stories",
  "work_tracker_bugs",
  "work_tracker_tasks",
  "work_tracker_subtasks",
  "ritms",
] as const;
export type TicketSourceKey = (typeof TICKET_SOURCES)[number];

export const SOURCE_STATUSES = ["not_collected", "ok", "partial", "error", "auth_expired"] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];

export const PR_AUTHORS = ["human", "bot", "dependabot", "unknown"] as const;
export type PrAuthor = (typeof PR_AUTHORS)[number];

function parseInstant(value: unknown): string | undefined {
  return typeof value === "string" && isIsoDateTime(value) ? value : undefined;
}

// zod 4 refuses an unsafe integer here, so 2**53 is refused as well.
const positiveInt = z.number().int().positive();
const nonNegativeInt = z.number().int().min(0);
// A key the shape forbids: absent passes, any value (null included) is refused.
const forbidden = z.never().optional();
// Keys are opaque and never trimmed, but a blank key drops its record.
const recordKey = z.string().refine((value) => value.trim().length > 0);
const nullableInstant = z
  .unknown()
  .optional()
  .transform((value): string | null => parseInstant(value) ?? null);

/**
 * An optional field whose absent, `null`, wrong-type or out-of-range value reads as absent
 * (`undefined`) rather than dropping its record.
 */
export function optionalField<T>(schema: z.ZodType<T>): z.ZodOptional<z.ZodType<T | undefined>> {
  return z
    .unknown()
    .transform((value): T | undefined => {
      if (value === undefined || value === null) return undefined;
      const parsed = schema.safeParse(value);
      return parsed.success ? parsed.data : undefined;
    })
    .optional();
}

// Keeps `T | null | undefined` in the inferred type for existing callers (`lib/chain.ts`)
// while reading `null` and invalid values as absent (`undefined`) at runtime.
function optionalNullableField<T>(schema: z.ZodType<T>): z.ZodOptional<z.ZodType<T | null | undefined>> {
  return z
    .unknown()
    .transform((value): T | null | undefined => {
      if (value === undefined || value === null) return undefined;
      const parsed = schema.safeParse(value);
      return parsed.success ? parsed.data : undefined;
    })
    .optional();
}

const envelopeSchema = z.object({
  label: z.string(),
  provider: z.string().nullable(),
  status: z.enum(SOURCE_STATUSES),
  complete: z.boolean(),
  last_attempt_at: nullableInstant,
  last_success_at: nullableInstant,
  error: z.string().nullable(),
  // Only a list here: each record is parsed on its own, so one bad record never fails the envelope.
  records: z.array(z.unknown()),
  source_url: optionalField(z.string()),
});

const displayText = optionalField(z.string());
const instantText = optionalField(z.string().refine((value) => isIsoDateTime(value)));
const detailField = z
  .unknown()
  .optional()
  .transform((value): IncidentDetail | undefined => parseDetail(value));

const ticketFields = {
  key: recordKey,
  number: z.string(),
  title: z.string(),
  state: z.string(),
  link: z.string(),
};
const commonDisplay = {
  type: displayText,
  service: displayText,
  priority: displayText,
  assignee: displayText,
  opened_at: displayText,
  updated_at: displayText,
};
const incidentRecordSchema = z.object({
  ...ticketFields,
  ...commonDisplay,
  detail: detailField,
});
const changesRecordSchema = z.object({
  ...ticketFields,
  ...commonDisplay,
  window_start: displayText,
  window_end: displayText,
});
const trackerRecordSchema = z.object({
  ...ticketFields,
  sprint: optionalField(z.string()),
  type: displayText,
  service: displayText,
  priority: displayText,
  assignee: displayText,
  opened_at: displayText,
  updated_at: displayText,
  quality: displayText,
});
const ritmRecordSchema = z.object({
  ...ticketFields,
  ...commonDisplay,
  catalog_item: displayText,
});

const approvalRecordSchema = z.object({
  key: recordKey,
  number: z.string(),
  title: z.string(),
  state: z.string(),
  link: z.string(),
  record_type: z.string(),
  reference: displayText,
  priority: displayText,
  assignee: displayText,
  opened_at: displayText,
  updated_at: displayText,
});

const runRecordSchema = z.object({
  kind: z.literal("run"),
  key: recordKey,
  id: positiveInt,
  repo: z.string(),
  created_at: z.string(),
  status: z.string(),
  conclusion: z.string().nullable(),
  head: z.string().nullable(),
  changes: optionalField(z.array(z.string())),
  existing_prs: optionalField(z.array(positiveInt)),
  annotations_complete: optionalField(z.boolean()),
  gates: optionalField(z.array(z.string())),
  scheduled_for: optionalField(z.array(z.string())),
  known_warning: optionalField(z.boolean()),
});

const prRecordSchema = z.object({
  kind: z.literal("pr"),
  key: recordKey,
  number: positiveInt,
  repo: z.string(),
  base: z.string(),
  head: z.string(),
  anomalies: z.array(z.string()),
  author: optionalField(z.enum(PR_AUTHORS)),
  created_at: instantText,
});

const budgetIssueSchema = z.object({
  kind: z.literal("issue"),
  key: recordKey,
  part: z.literal("budget"),
  limit: positiveInt,
  used: optionalField(nonNegativeInt),
  repo: forbidden,
  run_id: forbidden,
});

// Any part but "budget", so a repository issue that lost its `repo` is refused rather than
// read as the budget issue.
const repoIssueSchema = z.object({
  kind: z.literal("issue"),
  key: recordKey,
  part: z.string().min(1).refine((part) => part !== "budget"),
  repo: z.string(),
  error: z.string(),
  run_id: optionalNullableField(positiveInt),
  limit: forbidden,
});

const pipelineRecordSchema = z.union([runRecordSchema, prRecordSchema, budgetIssueSchema, repoIssueSchema]);

export type SourceEnvelope = Omit<z.infer<typeof envelopeSchema>, "records">;
export type TicketRecord = z.infer<typeof trackerRecordSchema> &
  z.infer<typeof incidentRecordSchema> &
  z.infer<typeof changesRecordSchema> &
  z.infer<typeof ritmRecordSchema>;
export type IncidentRecord = z.infer<typeof incidentRecordSchema>;
export type ChangesRecord = z.infer<typeof changesRecordSchema>;
export type TrackerRecord = z.infer<typeof trackerRecordSchema>;
export type RitmRecord = z.infer<typeof ritmRecordSchema>;
export type ApprovalRecord = z.infer<typeof approvalRecordSchema>;
export type RunRecord = z.infer<typeof runRecordSchema>;
export type PrRecord = z.infer<typeof prRecordSchema>;
export type BudgetIssueRecord = z.infer<typeof budgetIssueSchema>;
export type RepoIssueRecord = z.infer<typeof repoIssueSchema>;
export type PipelineRecord = z.infer<typeof pipelineRecordSchema>;
export type DailyLoadSummaryRecord = DailyLoadSummary;
export type DailyLoadDayRecord = DailyLoadDay;
export type { ComparisonBlock };

/**
 * The record fields the reader keeps, per source, mirroring
 * `CONTRACT_FIELDS` of `scripts/check-snapshot-contract.mjs`. The consistency test in
 * `scripts/test-snapshot.mjs` asserts the two name the same fields.
 */
export const READER_RECORD_FIELDS: Record<string, readonly string[]> = {
  incidents: ["key", "number", "title", "state", "link", "type", "service", "priority", "assignee", "opened_at", "updated_at", "detail"],
  changes: ["key", "number", "title", "state", "link", "type", "service", "priority", "assignee", "opened_at", "updated_at", "window_start", "window_end"],
  work_tracker_stories: ["key", "number", "title", "state", "link", "sprint", "type", "service", "priority", "assignee", "opened_at", "updated_at", "quality"],
  work_tracker_bugs: ["key", "number", "title", "state", "link", "sprint", "type", "service", "priority", "assignee", "opened_at", "updated_at", "quality"],
  work_tracker_tasks: ["key", "number", "title", "state", "link", "sprint", "type", "service", "priority", "assignee", "opened_at", "updated_at", "quality"],
  work_tracker_subtasks: ["key", "number", "title", "state", "link", "sprint", "type", "service", "priority", "assignee", "opened_at", "updated_at", "quality"],
  ritms: ["key", "number", "title", "state", "link", "type", "service", "priority", "assignee", "opened_at", "updated_at", "catalog_item"],
  approvals: ["key", "number", "title", "state", "link", "record_type", "reference", "priority", "assignee", "opened_at", "updated_at"],
  pipeline: ["kind", "key", "id", "repo", "created_at", "status", "conclusion", "head", "changes", "existing_prs", "number", "base", "anomalies", "part", "limit", "used", "error", "run_id", "annotations_complete", "gates", "scheduled_for", "known_warning", "author"],
  daily_load: [],
  observability_logs: ["service", "errors_last_hour", "errors_d1", "errors_d7"],
  observability_apm: ["service", "status", "latency_p95_ms", "error_rate"],
  observability_monitors: ["service", "monitors"],
  series: ["service", "metrics", "log_errors", "latency_p95_ms", "requests", "errors_5xx"],
};

/** How far a source's records can be trusted, read from its envelope first. */
export type Freshness = { state: "confirmed" } | { state: "historical"; at: string } | { state: "partial" };

export interface Source<R> {
  key: string;
  /** The envelope as the file states it, or the fallback for an absent or malformed one. */
  envelope: SourceEnvelope;
  records: R[];
  /** Records left out because they failed validation. */
  dropped: number;
  /** `partial` where the file says `ok` of a source that is not wholly read. */
  effectiveStatus: SourceStatus;
  /** False where the file says false or a record was dropped. */
  effectiveComplete: boolean;
  freshness: Freshness;
}

export interface DailyLoadSource extends Source<never> {
  summary?: DailyLoadSummary;
  days: DailyLoadDay[];
  dispatch: DisplayPair[];
  alarms: DisplayPair[];
  dispatch_expected?: boolean;
}

export type ObservabilityLogsSource = Source<ObservabilityLogRecord>;
export type ObservabilityApmSource = Source<ObservabilityApmRecord>;
export type ObservabilityMonitorsSource = Source<ObservabilityMonitorRecord>;

export interface SeriesSource extends Source<SeriesRecord> {
  interval_minutes?: number;
  end_at?: string;
}

export interface Snapshot {
  generated_at?: string;
  tickets: Record<TicketSourceKey, Source<TicketRecord>>;
  approvals: Source<ApprovalRecord>;
  pipeline: Source<PipelineRecord>;
  daily_load: DailyLoadSource;
  observability_logs: ObservabilityLogsSource;
  observability_apm: ObservabilityApmSource;
  observability_monitors: ObservabilityMonitorsSource;
  series: SeriesSource;
  comparison?: ComparisonBlock;
}

export type SnapshotParse = { ok: true; snapshot: Snapshot } | { ok: false; reason: string };

function freshnessOf(envelope: SourceEnvelope, dropped: number, effectiveStatus: SourceStatus, effectiveComplete: boolean, extraIncomplete: boolean): Freshness {
  if (effectiveStatus === "ok" && effectiveComplete) return { state: "confirmed" };
  // A source that kept its old records after a failure shows no trace of the failure in them,
  // so a time is shown only when every record it holds was read and no sub-record was cut.
  if (!extraIncomplete && dropped === 0 && envelope.last_success_at !== null && isIsoDateTime(envelope.last_success_at)) {
    return { state: "historical", at: envelope.last_success_at };
  }
  return { state: "partial" };
}

function absentEnvelope(key: string): SourceEnvelope {
  return {
    label: key,
    provider: null,
    status: "not_collected",
    complete: false,
    last_attempt_at: null,
    last_success_at: null,
    error: null,
  };
}

/** Stands in for a malformed envelope; its `error` keeps a reason built from it non-empty. */
function invalidEnvelope(key: string): SourceEnvelope {
  return { ...absentEnvelope(key), status: "error", error: "invalid envelope" };
}

function buildSource<R>(key: string, envelope: SourceEnvelope, records: R[], dropped: number, extraIncomplete = false): Source<R> {
  const effectiveComplete = envelope.complete && dropped === 0 && !extraIncomplete;
  const effectiveStatus = envelope.status === "ok" && !effectiveComplete ? "partial" : envelope.status;
  return {
    key,
    envelope,
    records,
    dropped,
    effectiveStatus,
    effectiveComplete,
    freshness: freshnessOf(envelope, dropped, effectiveStatus, effectiveComplete, extraIncomplete),
  };
}

function omitUndefined<T extends Record<string, unknown>>(record: T): T {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined) clean[key] = value;
  }
  return clean as T;
}

function envelopeOf(parsed: { [k: string]: unknown }): SourceEnvelope {
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (key !== "records") rest[key] = value;
  }
  return omitUndefined(rest) as SourceEnvelope;
}

function readSource<R extends { key: string }>(sources: Record<string, unknown>, key: string, recordSchema: z.ZodType<R>): Source<R> {
  if (!Object.prototype.hasOwnProperty.call(sources, key)) {
    return buildSource<R>(key, absentEnvelope(key), [], 0);
  }
  const parsed = envelopeSchema.safeParse(sources[key]);
  if (!parsed.success) return buildSource<R>(key, invalidEnvelope(key), [], 0);
  const { records: rawRecords } = parsed.data;
  const envelope = envelopeOf(parsed.data as unknown as Record<string, unknown>);
  const records: R[] = [];
  const seenKeys = new Set<string>();
  let dropped = 0;
  for (const raw of rawRecords) {
    const record = recordSchema.safeParse(raw);
    if (!record.success || seenKeys.has(record.data.key)) {
      dropped += 1;
      continue;
    }
    seenKeys.add(record.data.key);
    records.push(omitUndefined(record.data as Record<string, unknown>) as R);
  }
  return buildSource(key, envelope, records, dropped);
}

function readDailyLoadSource(sources: Record<string, unknown>, key: string): DailyLoadSource {
  if (!Object.prototype.hasOwnProperty.call(sources, key)) {
    const base = buildSource<never>(key, absentEnvelope(key), [], 0);
    return { ...base, days: [], dispatch: [], alarms: [] };
  }
  const rawSource = sources[key];
  // The bead says daily_load's `records` is not used, so a missing `records` reads as
  // an empty list for this source only; every other source keeps today's rule.
  const rawForEnvelope =
    isPlainObject(rawSource) && rawSource.records === undefined ? { ...rawSource, records: [] } : rawSource;
  const parsed = envelopeSchema.safeParse(rawForEnvelope);
  if (!parsed.success) {
    const base = buildSource<never>(key, invalidEnvelope(key), [], 0);
    return { ...base, days: [], dispatch: [], alarms: [] };
  }
  const envelope = envelopeOf(parsed.data as unknown as Record<string, unknown>);
  const { data, extraIncomplete, droppedDays } = parseDailyLoad(rawSource);
  const base = buildSource<never>(key, envelope, [], droppedDays, extraIncomplete);
  return {
    ...base,
    ...(data.summary === undefined ? {} : { summary: data.summary }),
    days: data.days,
    dispatch: data.dispatch,
    alarms: data.alarms,
    ...(data.dispatch_expected === undefined ? {} : { dispatch_expected: data.dispatch_expected }),
  };
}

function readObservabilitySource(
  sources: Record<string, unknown>,
  key: "observability_logs" | "observability_apm" | "observability_monitors",
): ObservabilityLogsSource | ObservabilityApmSource | ObservabilityMonitorsSource {
  if (!Object.prototype.hasOwnProperty.call(sources, key)) {
    return buildSource(key, absentEnvelope(key), [], 0) as ObservabilityLogsSource;
  }
  const rawSource = sources[key];
  const parsed = envelopeSchema.safeParse(rawSource);
  if (!parsed.success) return buildSource(key, invalidEnvelope(key), [], 0) as ObservabilityLogsSource;
  const envelope = envelopeOf(parsed.data as unknown as Record<string, unknown>);
  const kind = key === "observability_logs" ? "logs" : key === "observability_apm" ? "apm" : "monitors";
  const result = parseObservabilityRecords(parsed.data.records, kind);
  const base = buildSource(key, envelope, result.records as never[], result.dropped, result.extraIncomplete);
  return base as ObservabilityLogsSource;
}

function readSeriesSource(sources: Record<string, unknown>, key: string): SeriesSource {
  if (!Object.prototype.hasOwnProperty.call(sources, key)) {
    return buildSource<SeriesRecord>(key, absentEnvelope(key), [], 0);
  }
  const rawSource = sources[key];
  const parsed = envelopeSchema.safeParse(rawSource);
  if (!parsed.success) return buildSource<SeriesRecord>(key, invalidEnvelope(key), [], 0);
  const envelope = envelopeOf(parsed.data as unknown as Record<string, unknown>);
  const rawRecords = parsed.data.records;
  const extras = parseSeriesExtras(rawSource);
  if (extras.extrasInvalid) {
    const base = buildSource<SeriesRecord>(key, envelope, [], Array.isArray(rawRecords) ? rawRecords.length : 0, true);
    return base;
  }
  const result = parseSeriesRecords(rawRecords);
  // The longest list times the interval is at most 1,440, one day; a series that breaks
  // this is dropped whole.
  if (result.longestList * (extras.interval_minutes ?? 0) > 1440) {
    const total = result.records.length + result.dropped;
    const base = buildSource<SeriesRecord>(key, envelope, [], total, true);
    return base;
  }
  const base = buildSource<SeriesRecord>(key, envelope, result.records, result.dropped, result.metricsDropped);
  return { ...base, interval_minutes: extras.interval_minutes, end_at: extras.end_at };
}

/** Validates an already-parsed document. Everything but the known top-level keys is ignored. */
export function readSnapshotDocument(document: unknown): SnapshotParse {
  if (!isPlainObject(document)) return { ok: false, reason: "the snapshot is not a JSON object" };
  if (document.schema_version !== 1) return { ok: false, reason: "the snapshot's schema_version is not 1" };
  const sources = document.sources;
  if (!isPlainObject(sources)) return { ok: false, reason: "the snapshot's sources is not an object" };
  const recordSources = sources as Record<string, unknown>;
  const tickets = {} as Record<TicketSourceKey, Source<TicketRecord>>;
  const schemas: Record<TicketSourceKey, z.ZodType<TicketRecord>> = {
    incidents: incidentRecordSchema as unknown as z.ZodType<TicketRecord>,
    changes: changesRecordSchema as unknown as z.ZodType<TicketRecord>,
    work_tracker_stories: trackerRecordSchema as unknown as z.ZodType<TicketRecord>,
    work_tracker_bugs: trackerRecordSchema as unknown as z.ZodType<TicketRecord>,
    work_tracker_tasks: trackerRecordSchema as unknown as z.ZodType<TicketRecord>,
    work_tracker_subtasks: trackerRecordSchema as unknown as z.ZodType<TicketRecord>,
    ritms: ritmRecordSchema as unknown as z.ZodType<TicketRecord>,
  };
  for (const key of TICKET_SOURCES) {
    tickets[key] = readSource<TicketRecord>(recordSources, key, schemas[key]);
  }
  const approvals = readSource(recordSources, "approvals", approvalRecordSchema as unknown as z.ZodType<ApprovalRecord & { key: string }>);
  const pipeline = readSource(recordSources, "pipeline", pipelineRecordSchema as unknown as z.ZodType<PipelineRecord & { key: string }>);
  const dailyLoad = readDailyLoadSource(recordSources, "daily_load");
  const observabilityLogs = readObservabilitySource(recordSources, "observability_logs") as ObservabilityLogsSource;
  const observabilityApm = readObservabilitySource(recordSources, "observability_apm") as ObservabilityApmSource;
  const observabilityMonitors = readObservabilitySource(recordSources, "observability_monitors") as ObservabilityMonitorsSource;
  const series = readSeriesSource(recordSources, "series");

  const generatedAt = parseInstant(document.generated_at);
  const validKeys = new Map<string, ReadonlySet<string>>();
  for (const [name, source] of [
    ...TICKET_SOURCES.map((name) => [name, tickets[name]] as const),
    ["approvals", approvals] as const,
    ["pipeline", pipeline] as const,
  ]) {
    validKeys.set(name, new Set(source.records.map((record) => (record as { key: string }).key)));
  }
  validKeys.set("observability_logs", new Set(observabilityLogs.records.map((record) => record.service)));
  validKeys.set("observability_apm", new Set(observabilityApm.records.map((record) => record.service)));
  validKeys.set("observability_monitors", new Set(observabilityMonitors.records.map((record) => record.service)));
  validKeys.set("series", new Set(series.records.map((record) => record.service)));
  const comparison = parseComparison((document as Record<string, unknown>).comparison, generatedAt, validKeys);

  return {
    ok: true,
    snapshot: {
      ...(generatedAt === undefined ? {} : { generated_at: generatedAt }),
      tickets,
      approvals: approvals as Source<ApprovalRecord>,
      pipeline: pipeline as Source<PipelineRecord>,
      daily_load: dailyLoad,
      observability_logs: observabilityLogs,
      observability_apm: observabilityApm,
      observability_monitors: observabilityMonitors,
      series,
      ...(comparison === undefined ? {} : { comparison }),
    },
  };
}

/** Parses the text of a snapshot file. */
export function parseSnapshot(text: string): SnapshotParse {
  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch {
    return { ok: false, reason: "the snapshot is not valid JSON" };
  }
  return readSnapshotDocument(document);
}

export interface ApprovalMatch {
  record: ApprovalRecord;
  freshness: Freshness;
}

export type TicketLookup =
  | {
      result: "found";
      record: TicketRecord;
      source: TicketSourceKey;
      freshness: Freshness;
      approvals: ApprovalMatch[];
    }
  | { result: "absent"; approvals: ApprovalMatch[] }
  | {
      result: "unconfirmed";
      /** The ticket sources not collected `ok` and complete, in search order. */
      incompleteSources: TicketSourceKey[];
      approvals: ApprovalMatch[];
    };

function sameNumber(number: string, needle: string): boolean {
  return number.trim().toLowerCase() === needle;
}

/**
 * Looks a ticket number up across the ticket sources. A miss is `absent` only when every ticket
 * source was collected `ok` and complete; otherwise the number may sit in what was not read, so
 * the answer is `unconfirmed`. Approvals of the number come with every answer and never make
 * one `found`: an approval is not the primary record of the ticket it refers to.
 */
export function lookupTicket(snapshot: Snapshot, identifier: string): TicketLookup {
  const needle = identifier.trim().toLowerCase();
  const approvals: ApprovalMatch[] =
    needle === ""
      ? []
      : snapshot.approvals.records
          .filter((record) => sameNumber(record.number, needle))
          .map((record) => ({ record, freshness: snapshot.approvals.freshness }));
  if (needle !== "") {
    for (const key of TICKET_SOURCES) {
      const source = snapshot.tickets[key];
      const record = source.records.find((candidate) => sameNumber(candidate.number, needle));
      if (record) return { result: "found", record, source: key, freshness: source.freshness, approvals };
    }
  }
  const incompleteSources = TICKET_SOURCES.filter((key) => {
    const source = snapshot.tickets[key];
    return !(source.effectiveStatus === "ok" && source.effectiveComplete);
  });
  if (incompleteSources.length === 0) return { result: "absent", approvals };
  return { result: "unconfirmed", incompleteSources, approvals };
}
