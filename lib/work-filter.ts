// The text filter of the work screens (Rules table B) and the incident type
// (Rules table C). Pure on purpose (no `server-only`), importing only relative
// `./` modules so the transpile-then-`vm` loader of the pure tests can load it
// without a build.
//
// The filter is normalised exactly as the summary's `searchText` is, with the
// one function both use, so a word typed here matches the detail text the
// summary carries for an incident. Rows keep the snapshot's order: a filter
// only removes rows, it never ranks them.

import { normalizeForSearch } from "./work-summary";
import type {
  SummaryApprovalRecord,
  SummaryChangeRecord,
  SummaryIncidentRecord,
  SummaryRitmRecord,
  SummaryTrackerRecord,
} from "./work-summary";

export type SearchField = string | null | undefined;

/** The work screens of Rules table B. */
export type WorkFilterScreen =
  | "incidents"
  | "approvals"
  | "changes"
  | "tracker"
  | "observability"
  | "pipeline"
  | "daily_load"
  | "draft"
  | "home"
  | "overnight";

const SCREENS_WITHOUT_FILTER: ReadonlySet<WorkFilterScreen> = new Set([
  "pipeline",
  "daily_load",
  "draft",
  "home",
  "overnight",
]);

/** Esteira, Carga diária, Preparar item, Início and Madrugada have no filter box. */
export function screenHasFilter(screen: WorkFilterScreen): boolean {
  return !SCREENS_WITHOUT_FILTER.has(screen);
}

/** Trimmed, accents stripped, lowercased: the form both sides are compared in. */
export function normalizeFilter(query: string | null | undefined): string {
  return typeof query === "string" ? normalizeForSearch(query) : "";
}

/**
 * Whether any field holds the normalised query as a substring. An empty query
 * matches everything. `query` must already be normalised.
 */
export function fieldsMatch(fields: readonly SearchField[], query: string): boolean {
  if (query === "") return true;
  return fields.some(
    (field) => typeof field === "string" && normalizeForSearch(field).includes(query),
  );
}

/** Keep the records whose fields match, in their original order. */
export function filterRecords<R>(
  records: readonly R[],
  query: string | null | undefined,
  fieldsOf: (record: R) => readonly SearchField[],
): R[] {
  const normalised = normalizeFilter(query);
  return records.filter((record) => fieldsMatch(fieldsOf(record), normalised));
}

export type IncidentTypeId = "business" | "monitoring" | "other";
export type IncidentChipId = "all" | IncidentTypeId;

export const INCIDENT_TYPE_LABELS: Readonly<Record<IncidentTypeId, string>> = {
  business: "Negócio",
  monitoring: "Monitoração",
  other: "Outros",
};

export const INCIDENT_CHIPS: readonly { id: IncidentChipId; label: string }[] = [
  { id: "all", label: "Todos" },
  { id: "business", label: INCIDENT_TYPE_LABELS.business },
  { id: "monitoring", label: INCIDENT_TYPE_LABELS.monitoring },
  { id: "other", label: INCIDENT_TYPE_LABELS.other },
];

/**
 * Rules table C: the record's `type` alone decides. Never guessed from the
 * title, the service or the priority.
 */
export function incidentTypeOf(type: unknown): IncidentTypeId {
  if (type === "business") return "business";
  if (type === "monitoring") return "monitoring";
  return "other";
}

export function incidentTypeLabel(type: unknown): string {
  return INCIDENT_TYPE_LABELS[incidentTypeOf(type)];
}

/** `?type=` as a chip; anything it does not name, or nothing, reads as "Todos". */
export function parseIncidentChip(value: string | null | undefined): IncidentChipId {
  if (value === "business" || value === "monitoring" || value === "other") return value;
  return "all";
}

type IncidentSearchRecord = Pick<
  SummaryIncidentRecord,
  "number" | "title" | "state" | "type" | "service" | "priority" | "assignee" | "searchText"
>;

/**
 * Incidentes: number, type (as the list shows it), title, service, state,
 * priority, assignee, and the description and pair values through the
 * summary's `searchText`. The list never fetches a detail to filter.
 */
export function incidentSearchFields(record: IncidentSearchRecord): SearchField[] {
  return [
    record.number,
    incidentTypeLabel(record.type),
    record.title,
    record.service,
    record.state,
    record.priority,
    record.assignee,
    record.searchText,
  ];
}

/** Aprovações: every displayed cell and its second line (table D). */
export function approvalSearchFields(record: SummaryApprovalRecord): SearchField[] {
  return [
    record.number,
    record.record_type,
    record.title,
    record.reference,
    record.state,
    record.priority,
    record.assignee,
    record.opened_at,
    record.updated_at,
  ];
}

/** CHGs: every displayed cell and its second line, the window's end included (table D). */
export function changeSearchFields(record: SummaryChangeRecord): SearchField[] {
  return [
    record.number,
    record.title,
    record.state,
    record.priority,
    record.assignee,
    record.window_start,
    record.window_end,
    record.updated_at,
  ];
}

/**
 * Histórias, Bugs, Tarefas and Subtarefas: every displayed cell except sprint
 * and quality. The Histórias panel's Relacionados cell is not in the summary
 * record; its screen passes what it shows there as `extra`.
 */
export function trackerSearchFields(
  record: SummaryTrackerRecord,
  extra: readonly SearchField[] = [],
): SearchField[] {
  return [record.number, record.title, record.state, record.priority, record.updated_at, ...extra];
}

/** Minhas RITMs: every displayed cell (table D). */
export function ritmSearchFields(record: SummaryRitmRecord): SearchField[] {
  return [record.number, record.catalog_item, record.state, record.opened_at, record.updated_at];
}

/** Observabilidade: the service name only. */
export function observabilitySearchFields(record: { service: string }): SearchField[] {
  return [record.service];
}

export interface IncidentListView<R> {
  /** The rows the list shows: the filter and the chip applied, snapshot order kept. */
  rows: R[];
  /** Chip counts: the filter applied, never the chip. */
  counts: Record<IncidentChipId, number>;
  /** Records that pass the filter, whatever the chip. */
  filtered: number;
}

/** The incident list's rows and chip counts for one filter and one chip. */
export function viewIncidents<R extends IncidentSearchRecord>(
  records: readonly R[],
  query: string | null | undefined,
  chip: IncidentChipId,
): IncidentListView<R> {
  const filtered = filterRecords(records, query, incidentSearchFields);
  const counts: Record<IncidentChipId, number> = {
    all: filtered.length,
    business: 0,
    monitoring: 0,
    other: 0,
  };
  for (const record of filtered) counts[incidentTypeOf(record.type)] += 1;
  const rows =
    chip === "all" ? filtered : filtered.filter((record) => incidentTypeOf(record.type) === chip);
  return { rows, counts, filtered: filtered.length };
}
