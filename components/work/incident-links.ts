import type { IncidentChipId } from "@/lib/work-filter";

function listSearch(query: string, chip: IncidentChipId): string {
  const params = new URLSearchParams();
  if (query !== "") params.set("q", query);
  if (chip !== "all") params.set("type", chip);
  const search = params.toString();
  return search === "" ? "" : `?${search}`;
}

/** An incident's detail, carrying the list's filter and chip so the queue and the way back keep them. */
export function incidentDetailHref(key: string, query: string, chip: IncidentChipId): string {
  return `/work/incidents/${encodeURIComponent(key)}${listSearch(query, chip)}`;
}

/** The incident list with a filter and a chip. */
export function incidentListHref(query: string, chip: IncidentChipId): string {
  return `/work/incidents${listSearch(query, chip)}`;
}

// The detail and the list are separate pages, so the row to focus on the way
// back travels in module state: the detail names it as it leaves and the list
// takes it once, on its next render with rows.
let rowToFocus: string | null = null;

/** Name the row the list focuses next, set by the detail as it returns. */
export function returnFocusToRow(key: string): void {
  rowToFocus = key;
}

/** The row named by the detail, if any; reading it forgets it. */
export function takeRowToFocus(): string | null {
  const key = rowToFocus;
  rowToFocus = null;
  return key;
}
