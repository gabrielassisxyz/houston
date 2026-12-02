// Summary the browser polls: every source with its effective status and vetted
// links, plus one incident's detail shaped for the detail route. Pure on
// purpose (no `server-only`), importing only relative `./` modules, so a pure
// script can load it without a build.
//
// Links are vetted here, where the settings live on the server: a record's
// `link` and a source's `source_url` reach the browser only when they pass
// the builders of `lib/outbound-links.ts`, and are `null` otherwise. A
// pipeline record has no link of its own; the route builds the links of a run
// and of a pull request as the chain does today (`lib/chain.ts`), and vets
// the links of an incident's tasks and attachments like any other.
//
// Incident records carry their list fields and `searchText`, because the text
// filter searches the description and the classification and opening values,
// which live in the detail. `searchText` is those values joined by a line
// break, already normalised as the filter is (trimmed, accents stripped,
// lowercased) and cut at 4,096 UTF-8 bytes on a code-point boundary. Of a
// pair, both `value` and `sub` go in; `attributes` do not, since what they
// show is already in the list fields. Notes, tasks, attachments and the
// transcript stay in the detail and are never searched.

import {
  pullRequestLink,
  runLink,
  ticketLink,
  type LinkSettings,
} from "./outbound-links";
import type {
  ApprovalRecord,
  BudgetIssueRecord,
  ChangesRecord,
  ComparisonBlock,
  IncidentRecord,
  PipelineRecord,
  PrRecord,
  RepoIssueRecord,
  RitmRecord,
  RunRecord,
  Snapshot,
  Source,
  TicketRecord,
  TrackerRecord,
} from "./snapshot-format";
import type {
  DailyLoadDay,
  DailyLoadSummary,
  ObservabilityApmRecord,
  ObservabilityLogRecord,
  ObservabilityMonitorRecord,
  SeriesRecord,
} from "./snapshot-sources";
import type { DetailAttachment, DetailTask, IncidentDetail } from "./snapshot-detail";

/** `searchText` keeps at most this many UTF-8 bytes, cut on a code-point boundary. */
export const SEARCH_TEXT_MAX_BYTES = 4096;

export type SummarySettings = LinkSettings;

const textEncoder = new TextEncoder();

function utf8Length(text: string): number {
  return textEncoder.encode(text).length;
}

/**
 * Cut `text` to at most `maxBytes` UTF-8 bytes on a code-point boundary.
 * Iterating with `for...of` walks code points, so a surrogate pair is never
 * split. No suffix: the cut is invisible to the substring filter.
 */
function truncateUtf8(text: string, maxBytes: number): string {
  if (utf8Length(text) <= maxBytes) return text;
  let used = 0;
  let prefix = "";
  for (const point of text) {
    const pointBytes = utf8Length(point);
    if (used + pointBytes > maxBytes) break;
    prefix += point;
    used += pointBytes;
  }
  return prefix;
}

/**
 * Normalise for the text filter: trimmed, accents stripped, lowercased, as
 * the filter matches (rules table B).
 */
export function normalizeForSearch(text: string): string {
  return text.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/**
 * Build an incident's `searchText` from its detail: the description and the
 * values of the classification and opening pairs, joined by a line break,
 * normalised and cut at 4,096 UTF-8 bytes. Of a pair, both `value` and `sub`
 * go in; `attributes` do not. Notes, tasks, attachments and the transcript
 * are never searched.
 */
export function buildSearchText(detail: IncidentDetail | undefined): string {
  if (!detail) return "";
  const parts: string[] = [];
  if (typeof detail.description === "string" && detail.description.trim() !== "") {
    parts.push(detail.description);
  }
  for (const name of ["classification", "opening"] as const) {
    const pairs = detail[name];
    if (!Array.isArray(pairs)) continue;
    for (const pair of pairs) {
      if (typeof pair.value === "string" && pair.value.trim() !== "") parts.push(pair.value);
      if (typeof pair.sub === "string" && pair.sub.trim() !== "") parts.push(pair.sub);
    }
  }
  const joined = parts.join("\n");
  const normalised = normalizeForSearch(joined);
  return truncateUtf8(normalised, SEARCH_TEXT_MAX_BYTES);
}

function vettedTicketLink(raw: unknown, settings: SummarySettings): string | null {
  return ticketLink(raw, settings);
}

function vettedSourceUrl(raw: unknown, settings: SummarySettings): string | null {
  if (typeof raw !== "string") return null;
  return ticketLink(raw, settings);
}

export interface SummaryIncidentRecord {
  key: string;
  number: string;
  title: string;
  state: string;
  link: string | null;
  type?: string;
  service?: string;
  priority?: string;
  assignee?: string;
  opened_at?: string;
  updated_at?: string;
  searchText: string;
}

export interface SummaryChangeRecord {
  key: string;
  number: string;
  title: string;
  state: string;
  link: string | null;
  type?: string;
  service?: string;
  priority?: string;
  assignee?: string;
  opened_at?: string;
  updated_at?: string;
  window_start?: string;
  window_end?: string;
}

export interface SummaryTrackerRecord {
  key: string;
  number: string;
  title: string;
  state: string;
  link: string | null;
  sprint?: string;
  type?: string;
  service?: string;
  priority?: string;
  assignee?: string;
  opened_at?: string;
  updated_at?: string;
  quality?: string;
}

export interface SummaryRitmRecord {
  key: string;
  number: string;
  title: string;
  state: string;
  link: string | null;
  type?: string;
  service?: string;
  priority?: string;
  assignee?: string;
  opened_at?: string;
  updated_at?: string;
  catalog_item?: string;
}

export interface SummaryApprovalRecord {
  key: string;
  number: string;
  title: string;
  state: string;
  link: string | null;
  record_type: string;
  reference?: string;
  priority?: string;
  assignee?: string;
  opened_at?: string;
  updated_at?: string;
}

export interface SummaryRunRecord {
  kind: "run";
  key: string;
  id: number;
  repo: string;
  created_at: string;
  status: string;
  conclusion: string | null;
  head: string | null;
  changes?: string[];
  existing_prs: { number: number; link: string | null }[];
  annotations_complete?: boolean;
  gates?: string[];
  scheduled_for?: string[];
  known_warning?: boolean;
  link: string | null;
}

export interface SummaryPrRecord {
  kind: "pr";
  key: string;
  number: number;
  repo: string;
  base: string;
  head: string;
  anomalies: string[];
  author?: string;
  created_at?: string;
  link: string | null;
}

export type SummaryIssueRecord = BudgetIssueRecord | RepoIssueRecord;

export type SummaryPipelineRecord = SummaryRunRecord | SummaryPrRecord | SummaryIssueRecord;

export interface SummarySource<R> {
  label: string;
  provider: string | null;
  status: string;
  complete: boolean;
  last_attempt_at: string | null;
  last_success_at: string | null;
  error: string | null;
  source_url: string | null;
  dropped: number;
  records: R[];
}

export interface SummaryDailyLoadSource extends SummarySource<never> {
  summary?: DailyLoadSummary;
  days: DailyLoadDay[];
  dispatch: { label: string; value: string }[];
  alarms: { label: string; value: string }[];
  dispatch_expected?: boolean;
}

export interface SummarySeriesSource extends SummarySource<SeriesRecord> {
  interval_minutes?: number;
  end_at?: string;
}

export interface SummarySources {
  incidents: SummarySource<SummaryIncidentRecord>;
  changes: SummarySource<SummaryChangeRecord>;
  work_tracker_stories: SummarySource<SummaryTrackerRecord>;
  work_tracker_bugs: SummarySource<SummaryTrackerRecord>;
  work_tracker_tasks: SummarySource<SummaryTrackerRecord>;
  work_tracker_subtasks: SummarySource<SummaryTrackerRecord>;
  ritms: SummarySource<SummaryRitmRecord>;
  approvals: SummarySource<SummaryApprovalRecord>;
  pipeline: SummarySource<SummaryPipelineRecord>;
  daily_load: SummaryDailyLoadSource;
  observability_logs: SummarySource<ObservabilityLogRecord>;
  observability_apm: SummarySource<ObservabilityApmRecord>;
  observability_monitors: SummarySource<ObservabilityMonitorRecord>;
  series: SummarySeriesSource;
}

export interface SummarizedSnapshot {
  generatedAt: string | null;
  sources: SummarySources;
  comparison: ComparisonBlock | null;
}

function optionalText(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function summarizeIncident(record: IncidentRecord, settings: SummarySettings): SummaryIncidentRecord {
  const out: SummaryIncidentRecord = {
    key: record.key,
    number: record.number,
    title: record.title,
    state: record.state,
    link: vettedTicketLink(record.link, settings),
    searchText: buildSearchText(record.detail),
  };
  const type = optionalText(record.type);
  if (type !== undefined) out.type = type;
  const service = optionalText(record.service);
  if (service !== undefined) out.service = service;
  const priority = optionalText(record.priority);
  if (priority !== undefined) out.priority = priority;
  const assignee = optionalText(record.assignee);
  if (assignee !== undefined) out.assignee = assignee;
  const openedAt = optionalText(record.opened_at);
  if (openedAt !== undefined) out.opened_at = openedAt;
  const updatedAt = optionalText(record.updated_at);
  if (updatedAt !== undefined) out.updated_at = updatedAt;
  return out;
}

function summarizeChange(record: ChangesRecord, settings: SummarySettings): SummaryChangeRecord {
  const out: SummaryChangeRecord = {
    key: record.key,
    number: record.number,
    title: record.title,
    state: record.state,
    link: vettedTicketLink(record.link, settings),
  };
  for (const name of ["type", "service", "priority", "assignee", "opened_at", "updated_at", "window_start", "window_end"] as const) {
    const value = optionalText((record as Record<string, unknown>)[name]);
    if (value !== undefined) (out as unknown as Record<string, string>)[name] = value;
  }
  return out;
}

function summarizeTracker(record: TrackerRecord, settings: SummarySettings): SummaryTrackerRecord {
  const out: SummaryTrackerRecord = {
    key: record.key,
    number: record.number,
    title: record.title,
    state: record.state,
    link: vettedTicketLink(record.link, settings),
  };
  for (const name of ["sprint", "type", "service", "priority", "assignee", "opened_at", "updated_at", "quality"] as const) {
    const value = optionalText((record as Record<string, unknown>)[name]);
    if (value !== undefined) (out as unknown as Record<string, string>)[name] = value;
  }
  return out;
}

function summarizeRitm(record: RitmRecord, settings: SummarySettings): SummaryRitmRecord {
  const out: SummaryRitmRecord = {
    key: record.key,
    number: record.number,
    title: record.title,
    state: record.state,
    link: vettedTicketLink(record.link, settings),
  };
  for (const name of ["type", "service", "priority", "assignee", "opened_at", "updated_at", "catalog_item"] as const) {
    const value = optionalText((record as Record<string, unknown>)[name]);
    if (value !== undefined) (out as unknown as Record<string, string>)[name] = value;
  }
  return out;
}

function summarizeApproval(record: ApprovalRecord, settings: SummarySettings): SummaryApprovalRecord {
  const out: SummaryApprovalRecord = {
    key: record.key,
    number: record.number,
    title: record.title,
    state: record.state,
    link: vettedTicketLink(record.link, settings),
    record_type: record.record_type,
  };
  for (const name of ["reference", "priority", "assignee", "opened_at", "updated_at"] as const) {
    const value = optionalText((record as Record<string, unknown>)[name]);
    if (value !== undefined) (out as unknown as Record<string, string>)[name] = value;
  }
  return out;
}

function summarizeRun(record: RunRecord, settings: SummarySettings): SummaryRunRecord {
  const existing = Array.isArray(record.existing_prs)
    ? record.existing_prs.map((number) => ({ number, link: pullRequestLink(record.repo, number, settings) }))
    : [];
  const out: SummaryRunRecord = {
    kind: "run",
    key: record.key,
    id: record.id,
    repo: record.repo,
    created_at: record.created_at,
    status: record.status,
    conclusion: record.conclusion,
    head: record.head,
    existing_prs: existing,
    link: runLink(record.repo, record.id, settings),
  };
  if (record.changes !== undefined) out.changes = [...record.changes];
  if (record.annotations_complete !== undefined) out.annotations_complete = record.annotations_complete;
  if (record.gates !== undefined) out.gates = [...record.gates];
  if (record.scheduled_for !== undefined) out.scheduled_for = [...record.scheduled_for];
  if (record.known_warning !== undefined) out.known_warning = record.known_warning;
  return out;
}

function summarizePr(record: PrRecord, settings: SummarySettings): SummaryPrRecord {
  const out: SummaryPrRecord = {
    kind: "pr",
    key: record.key,
    number: record.number,
    repo: record.repo,
    base: record.base,
    head: record.head,
    anomalies: [...record.anomalies],
    link: pullRequestLink(record.repo, record.number, settings),
  };
  if (record.author !== undefined) out.author = record.author;
  if (record.created_at !== undefined) out.created_at = record.created_at;
  return out;
}

function summarizePipelineRecord(record: PipelineRecord, settings: SummarySettings): SummaryPipelineRecord {
  if (record.kind === "run") return summarizeRun(record, settings);
  if (record.kind === "pr") return summarizePr(record, settings);
  return record;
}

function summarizeSource<R, S>(
  source: Source<R>,
  settings: SummarySettings,
  map: (record: R, settings: SummarySettings) => S,
): SummarySource<S> {
  return {
    label: source.envelope.label,
    provider: source.envelope.provider,
    status: source.effectiveStatus,
    complete: source.effectiveComplete,
    last_attempt_at: source.envelope.last_attempt_at,
    last_success_at: source.envelope.last_success_at,
    error: source.envelope.error,
    source_url: vettedSourceUrl((source.envelope as { source_url?: unknown }).source_url, settings),
    dropped: source.dropped,
    records: source.records.map((record) => map(record, settings)),
  };
}

/**
 * Shape the browser's summary from a parsed snapshot: every source with its
 * effective status, completeness, times, vetted link and list records, the
 * comparison, the daily load, the observability sources and the series.
 */
export function summarizeSnapshot(snapshot: Snapshot, settings: SummarySettings): SummarizedSnapshot {
  const tickets = snapshot.tickets as Record<string, Source<TicketRecord>>;
  const incidents = summarizeSource(tickets.incidents, settings, (record, s) =>
    summarizeIncident(record as IncidentRecord, s),
  );
  const changes = summarizeSource(tickets.changes, settings, (record, s) =>
    summarizeChange(record as ChangesRecord, s),
  );
  const stories = summarizeSource(tickets.work_tracker_stories, settings, (record, s) =>
    summarizeTracker(record as TrackerRecord, s),
  );
  const bugs = summarizeSource(tickets.work_tracker_bugs, settings, (record, s) =>
    summarizeTracker(record as TrackerRecord, s),
  );
  const tasks = summarizeSource(tickets.work_tracker_tasks, settings, (record, s) =>
    summarizeTracker(record as TrackerRecord, s),
  );
  const subtasks = summarizeSource(tickets.work_tracker_subtasks, settings, (record, s) =>
    summarizeTracker(record as TrackerRecord, s),
  );
  const ritms = summarizeSource(tickets.ritms, settings, (record, s) =>
    summarizeRitm(record as RitmRecord, s),
  );
  const approvals = summarizeSource(snapshot.approvals, settings, summarizeApproval);
  const pipeline = summarizeSource(snapshot.pipeline, settings, summarizePipelineRecord);

  const dailyBase = summarizeSource<never, never>(snapshot.daily_load, settings, (record: never) => record);
  const daily_load: SummaryDailyLoadSource = {
    ...dailyBase,
    records: [],
    days: snapshot.daily_load.days.map((day) => ({ ...day })),
    dispatch: snapshot.daily_load.dispatch.map((pair) => ({ ...pair })),
    alarms: snapshot.daily_load.alarms.map((pair) => ({ ...pair })),
  };
  if (snapshot.daily_load.summary !== undefined) daily_load.summary = { ...snapshot.daily_load.summary };
  if (snapshot.daily_load.dispatch_expected !== undefined) daily_load.dispatch_expected = snapshot.daily_load.dispatch_expected;

  const logs = summarizeSource(snapshot.observability_logs, settings, (record) => ({ ...record }));
  const apm = summarizeSource(snapshot.observability_apm, settings, (record) => ({ ...record }));
  const monitors = summarizeSource(snapshot.observability_monitors, settings, (record) => ({
    ...record,
    monitors: record.monitors.map((entry) => ({ ...entry })),
  }));

  const seriesBase = summarizeSource(snapshot.series, settings, (record) => ({
    service: record.service,
    metrics: { ...record.metrics },
  }));
  const series: SummarySeriesSource = { ...seriesBase };
  if (snapshot.series.interval_minutes !== undefined) series.interval_minutes = snapshot.series.interval_minutes;
  if (snapshot.series.end_at !== undefined) series.end_at = snapshot.series.end_at;

  return {
    generatedAt: snapshot.generated_at ?? null,
    sources: {
      incidents,
      changes,
      work_tracker_stories: stories,
      work_tracker_bugs: bugs,
      work_tracker_tasks: tasks,
      work_tracker_subtasks: subtasks,
      ritms,
      approvals,
      pipeline,
      daily_load,
      observability_logs: logs,
      observability_apm: apm,
      observability_monitors: monitors,
      series,
    },
    comparison: snapshot.comparison ?? null,
  };
}

export type DetailedTask = Omit<DetailTask, "link"> & { link: string | null };

export type DetailedAttachment = Omit<DetailAttachment, "link"> & { link: string | null };

export type ShapedIncidentDetail = Omit<IncidentDetail, "tasks" | "attachments"> & {
  tasks?: DetailedTask[];
  attachments?: DetailedAttachment[];
};

export interface IncidentDetailResponse {
  key: string;
  number: string;
  title: string;
  state: string;
  link: string | null;
  type?: string;
  service?: string;
  priority?: string;
  assignee?: string;
  opened_at?: string;
  updated_at?: string;
  detail?: ShapedIncidentDetail;
}

/**
 * Shape one incident's detail for the detail route: the list fields with the
 * vetted link, and the detail with the links of its tasks and attachments
 * vetted like any other.
 */
export function shapeIncidentDetail(record: IncidentRecord, settings: SummarySettings): IncidentDetailResponse {
  const out: IncidentDetailResponse = {
    key: record.key,
    number: record.number,
    title: record.title,
    state: record.state,
    link: vettedTicketLink(record.link, settings),
  };
  for (const name of ["type", "service", "priority", "assignee", "opened_at", "updated_at"] as const) {
    const value = optionalText((record as Record<string, unknown>)[name]);
    if (value !== undefined) (out as unknown as Record<string, string>)[name] = value;
  }
  if (record.detail !== undefined) {
    const { tasks, attachments, ...rest } = record.detail;
    const detail: ShapedIncidentDetail = { ...rest };
    if (Array.isArray(tasks)) {
      detail.tasks = tasks.map((task) => ({
        ...task,
        link: task.link === undefined ? null : vettedTicketLink(task.link, settings),
      }));
    }
    if (Array.isArray(attachments)) {
      detail.attachments = attachments.map((attachment) => ({
        ...attachment,
        link: attachment.link === undefined ? null : vettedTicketLink(attachment.link, settings),
      }));
    }
    out.detail = detail;
  }
  return out;
}
