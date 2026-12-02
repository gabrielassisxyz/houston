// Observabilidade (Rules table G): the three blocks, the legend of the two
// deltas, the monitor note and the seven-column table, one row per service.
// Pure on purpose (no `server-only`), importing only relative `./` modules so
// the transpile-then-`vm` loader of the pure tests can load it without a build.
//
// The three sources are collected apart and joined here by `service`, so a
// row is not one simultaneous observation: every block keeps its own state
// and time, and a cell says only what its own source knows. A value no source
// holds is a dash, never a zero.

import type {
  ObservabilityApmRecord,
  ObservabilityLogRecord,
  ObservabilityMonitorRecord,
} from "./snapshot-sources";
import { filterRecords, observabilitySearchFields } from "./work-filter";
import {
  WORK_DASH,
  describeWorkEmptyBlock,
  describeWorkStatus,
  type WorkEmptyBlock,
  type WorkStatusDisplay,
  type WorkStatusSource,
} from "./work-status";

export type ObservabilitySourceId = "logs" | "apm" | "monitors";

/** A shaped observability source as the summary carries it. */
export interface ObservabilitySource<R> extends WorkStatusSource {
  records: R[];
}

export interface ObservabilitySources {
  logs: ObservabilitySource<ObservabilityLogRecord> | null | undefined;
  apm: ObservabilitySource<ObservabilityApmRecord> | null | undefined;
  monitors: ObservabilitySource<ObservabilityMonitorRecord> | null | undefined;
}

export interface ObservabilityViewOptions {
  /** True when the snapshot hook holds the last good snapshot after a failed read. */
  historical?: boolean;
  /** The text of `?q=`; it matches the service name only (Rules table B). */
  query?: string | null;
}

export interface ObservabilityBlock {
  id: ObservabilitySourceId;
  name: string;
  status: WorkStatusDisplay;
}

export type ObservabilityMonitorTone = "muted" | "text" | "alert";
export type ObservabilityMonitorWeight = "regular" | "semibold";

export interface ObservabilityMonitorMark {
  text: string;
  state: string;
  tone: ObservabilityMonitorTone;
  weight: ObservabilityMonitorWeight;
}

export interface ObservabilityRow {
  service: string;
  errorsLastHour: string;
  deltaD1: string;
  deltaD7: string;
  latencyP95: string;
  errorRate: string;
  /** The service's monitors in the order exported; empty when it has none. */
  monitors: ObservabilityMonitorMark[];
  /** What the Monitores cell says when `monitors` is empty. */
  monitorsText: string | null;
  /** Which of the row's cells come from a source whose records are historical. */
  historical: Record<ObservabilitySourceId, boolean>;
}

export interface ObservabilityView {
  /** Erros de log, APM and Monitores, in that order. */
  blocks: ObservabilityBlock[];
  /** The rows the table shows: the filter applied, the union's order kept. */
  rows: ObservabilityRow[];
  /** Services in the union before the filter. */
  total: number;
  monitorNote: string | null;
  /** Shown instead of the table when no row is left. */
  empty: WorkEmptyBlock | null;
}

export const OBSERVABILITY_COLUMNS = [
  "Serviço",
  "Erros/h",
  "Δ D-1",
  "Δ D-7",
  "Latência APM (p95)",
  "Taxa de erro APM",
  "Monitores",
] as const;

export const OBSERVABILITY_LEGEND =
  "Δ = erros na última hora − erros na mesma hora de ontem (D-1) ou de 7 dias atrás (D-7).";

export const OBSERVABILITY_NO_DATA = "Sem dados";
export const OBSERVABILITY_NO_MONITOR = "Sem monitor";
export const OBSERVABILITY_NO_MONITOR_HISTORICAL = "Sem monitor (histórico)";
export const OBSERVABILITY_NO_MONITOR_ANYWHERE = "Nenhum monitor configurado para estes serviços";

const BLOCK_NAMES: Readonly<Record<ObservabilitySourceId, string>> = {
  logs: "Erros de log",
  apm: "APM",
  monitors: "Monitores",
};

const MINUS = "−";

/** At most two decimals, trailing zeros dropped, a decimal comma: 146.2 is "146,2". */
export function formatObservabilityNumber(value: number): string {
  const [whole, fraction = ""] = value.toFixed(2).split(".");
  const kept = fraction.replace(/0+$/, "");
  return kept === "" ? whole : `${whole},${kept}`;
}

/** The last hour's count minus a reference hour's, signed: "+9", "−4", "0". */
export function formatObservabilityDelta(
  lastHour: number | undefined,
  reference: number | undefined,
): string {
  if (typeof lastHour !== "number" || typeof reference !== "number") return WORK_DASH;
  const delta = lastHour - reference;
  if (delta > 0) return `+${delta}`;
  if (delta < 0) return `${MINUS}${-delta}`;
  return "0";
}

/** Latência APM (p95): "N ms", or "Sem dados" for a record with status `no_data`. */
export function formatObservabilityLatency(record: ObservabilityApmRecord | undefined): string {
  if (!record) return WORK_DASH;
  if (record.status === "no_data") return OBSERVABILITY_NO_DATA;
  if (typeof record.latency_p95_ms !== "number") return WORK_DASH;
  return `${formatObservabilityNumber(record.latency_p95_ms)} ms`;
}

/** Taxa de erro APM: the fraction times one hundred, "N%"; a dash for `no_data`. */
export function formatObservabilityErrorRate(record: ObservabilityApmRecord | undefined): string {
  if (!record || record.status === "no_data") return WORK_DASH;
  if (typeof record.error_rate !== "number") return WORK_DASH;
  return `${formatObservabilityNumber(record.error_rate * 100)}%`;
}

/**
 * "#id State": `Alert` in the alert colour and bold, `Warn` bold, `OK`
 * regular and quiet. Any other state is shown as it comes, in regular weight:
 * the list is not closed because the hub has not seen the real values.
 */
export function describeObservabilityMonitor(monitor: { id: number; state: string }): ObservabilityMonitorMark {
  const text = `#${monitor.id} ${monitor.state}`;
  if (monitor.state === "Alert") return { text, state: monitor.state, tone: "alert", weight: "semibold" };
  if (monitor.state === "Warn") return { text, state: monitor.state, tone: "text", weight: "semibold" };
  if (monitor.state === "OK") return { text, state: monitor.state, tone: "muted", weight: "regular" };
  return { text, state: monitor.state, tone: "text", weight: "regular" };
}

export interface IndexedSource<R> {
  source: ObservabilitySource<R> | null;
  byService: Map<string, R>;
}

/**
 * Index a source by service, keeping the first record of a repeated one. A
 * repeat makes the source incomplete exactly as the reader does it (one more
 * record dropped, an `ok` source read as `partial`), so a summary that still
 * carries a repeat is worded like one whose reader caught it.
 */
export function indexSource<R extends { service: string }>(
  source: ObservabilitySource<R> | null | undefined,
): IndexedSource<R> {
  const byService = new Map<string, R>();
  if (!source) return { source: null, byService };
  const records = Array.isArray(source.records) ? source.records : [];
  let repeats = 0;
  for (const record of records) {
    if (byService.has(record.service)) {
      repeats += 1;
      continue;
    }
    byService.set(record.service, record);
  }
  if (repeats === 0) return { source, byService };
  const dropped = (typeof source.dropped === "number" && source.dropped > 0 ? source.dropped : 0) + repeats;
  return {
    source: {
      ...source,
      status: source.status === "ok" ? "partial" : source.status,
      complete: false,
      dropped,
      records: [...byService.values()],
    },
    byService,
  };
}

/** The table's services: the union of the three, in the order logs, APM, monitors. */
export function unionOfServices(...maps: Map<string, unknown>[]): string[] {
  const seen = new Set<string>();
  for (const map of maps) {
    for (const service of map.keys()) seen.add(service);
  }
  return [...seen];
}

function monitorsTextFor(
  marks: readonly ObservabilityMonitorMark[],
  monitors: IndexedSource<ObservabilityMonitorRecord>,
  status: WorkStatusDisplay,
): string | null {
  if (marks.length > 0) return null;
  // A source that failed and holds no record says nothing about any service.
  if (!status.isComplete && monitors.byService.size === 0) return WORK_DASH;
  return status.isComplete ? OBSERVABILITY_NO_MONITOR : OBSERVABILITY_NO_MONITOR_HISTORICAL;
}

function monitorNoteFor(
  rows: readonly ObservabilityRow[],
  monitors: IndexedSource<ObservabilityMonitorRecord>,
  status: WorkStatusDisplay,
): string | null {
  const without = rows.filter(
    (row) => row.monitorsText === OBSERVABILITY_NO_MONITOR || row.monitorsText === OBSERVABILITY_NO_MONITOR_HISTORICAL,
  ).length;
  if (without === 0) return null;
  if (status.isComplete && monitors.byService.size > 0 && without === rows.length) {
    return OBSERVABILITY_NO_MONITOR_ANYWHERE;
  }
  return `Sem monitor em ${without} serviço(s)`;
}

/**
 * The empty block of the table, worded by Rules table A over the three
 * sources together: not collected only when none of them was, a confirmed
 * zero only when all three are complete.
 */
function emptyFor(blocks: readonly ObservabilityBlock[], total: number, query: string | null | undefined) {
  const status = {
    isNotCollected: blocks.every((block) => block.status.isNotCollected),
    isComplete: blocks.every((block) => block.status.isComplete),
  };
  return describeWorkEmptyBlock(status, { total, filter: query ?? undefined });
}

export interface JoinedObservabilityRow {
  service: string;
  log: ObservabilityLogRecord | undefined;
  apm: ObservabilityApmRecord | undefined;
  monitors: ObservabilityMonitorRecord | undefined;
}

export interface JoinedObservability {
  logs: IndexedSource<ObservabilityLogRecord>;
  apm: IndexedSource<ObservabilityApmRecord>;
  monitors: IndexedSource<ObservabilityMonitorRecord>;
  blocks: ObservabilityBlock[];
  rows: JoinedObservabilityRow[];
}

/**
 * Join the three observability sources by service in logs, APM, monitors
 * order, deduplicating each source through `indexSource` so a repeated service
 * makes its source incomplete.
 */
export function joinObservabilitySources(
  sources: ObservabilitySources,
  options: { historical?: boolean } = {},
): JoinedObservability {
  const logs = indexSource(sources.logs);
  const apm = indexSource(sources.apm);
  const monitors = indexSource(sources.monitors);
  const historical = options.historical === true;
  const statusOf = (indexed: IndexedSource<unknown>) => describeWorkStatus(indexed.source, { historical });
  const blocks: ObservabilityBlock[] = [
    { id: "logs", name: BLOCK_NAMES.logs, status: statusOf(logs) },
    { id: "apm", name: BLOCK_NAMES.apm, status: statusOf(apm) },
    { id: "monitors", name: BLOCK_NAMES.monitors, status: statusOf(monitors) },
  ];
  const rows: JoinedObservabilityRow[] = unionOfServices(logs.byService, apm.byService, monitors.byService).map(
    (service) => ({
      service,
      log: logs.byService.get(service),
      apm: apm.byService.get(service),
      monitors: monitors.byService.get(service),
    }),
  );
  return { logs, apm, monitors, blocks, rows };
}

/** Build the whole screen from the three sources, as Rules table G says. */
export function buildObservabilityView(
  sources: ObservabilitySources,
  options: ObservabilityViewOptions = {},
): ObservabilityView {
  const { monitors, blocks, rows: joinedRows } = joinObservabilitySources(sources, options);
  const [logsStatus, apmStatus, monitorsStatus] = blocks.map((block) => block.status);

  const allRows: ObservabilityRow[] = joinedRows.map(({ service, log, apm: apmRecord, monitors: monitorsRecord }) => {
    const marks = (monitorsRecord?.monitors ?? []).map(describeObservabilityMonitor);
    return {
      service,
      errorsLastHour: typeof log?.errors_last_hour === "number" ? String(log.errors_last_hour) : WORK_DASH,
      deltaD1: formatObservabilityDelta(log?.errors_last_hour, log?.errors_d1),
      deltaD7: formatObservabilityDelta(log?.errors_last_hour, log?.errors_d7),
      latencyP95: formatObservabilityLatency(apmRecord),
      errorRate: formatObservabilityErrorRate(apmRecord),
      monitors: marks,
      monitorsText: monitorsTextFor(marks, monitors, monitorsStatus),
      historical: {
        logs: logsStatus.isHistorical,
        apm: apmStatus.isHistorical,
        monitors: monitorsStatus.isHistorical,
      },
    };
  });

  const rows = filterRecords(allRows, options.query, observabilitySearchFields);
  return {
    blocks,
    rows,
    total: allRows.length,
    monitorNote: monitorNoteFor(allRows, monitors, monitorsStatus),
    empty: rows.length === 0 ? emptyFor(blocks, allRows.length, options.query) : null,
  };
}
