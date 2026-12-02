// Incident detail of the snapshot contract: bounds, truncation and per-entry tolerance.
// Pure on purpose (no `server-only`, no local import except TypeScript types), so the
// transpile-then-`vm` loader of the pure tests can load it and the browser could share it.

const ISO_DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(\.\d+)?(Z|[+-]([01]\d|2[0-3]):([0-5]\d))$/;
const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidCalendarDay(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * True for `YYYY-MM-DDTHH:MM:SS[.fraction](Z|±HH:MM)` naming a day that exists. `Date.parse`
 * alone accepts `"1"` and rolls `2026-02-31` over to 3 March.
 */
export function isIsoDateTime(value: string): boolean {
  const match = ISO_DATE_TIME.exec(value);
  if (!match) return false;
  if (!isValidCalendarDay(Number(match[1]), Number(match[2]), Number(match[3]))) return false;
  return Number.isFinite(Date.parse(value));
}

/**
 * True for `YYYY-MM-DD` naming a real Gregorian calendar day. Calendar dates are interpreted
 * in `America/Sao_Paulo` by callers; this checks only that the day exists.
 */
export function isCalendarDate(value: string): boolean {
  const match = CALENDAR_DATE.exec(value);
  if (!match) return false;
  return isValidCalendarDay(Number(match[1]), Number(match[2]), Number(match[3]));
}

/** True when both strings are valid ISO 8601 instants naming the same moment, whatever their offsets. */
export function sameInstant(a: string, b: string): boolean {
  return isIsoDateTime(a) && isIsoDateTime(b) && Date.parse(a) === Date.parse(b);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Suffix appended when a long text is cut. Counted inside the byte bound. */
export const TRANSCRIPT_SUFFIX = "… (truncado)";

/** A text field of an incident's detail keeps at most this many UTF-8 bytes, suffix included. */
export const MAX_DETAIL_TEXT_BYTES = 16384;

/** An incident's transcript keeps at most this many UTF-8 bytes, suffix included. */
export const MAX_TRANSCRIPT_BYTES = 65536;

/** Bounds for the lists of an incident's detail, in the contract's fixed order. */
export const DETAIL_LIST_BOUNDS = {
  attributes: 100,
  classification: 100,
  opening: 100,
  notes: 500,
  tasks: 200,
  attachments: 200,
} as const;
export type DetailListName = keyof typeof DETAIL_LIST_BOUNDS;

export interface DetailPair {
  label: string;
  value: string;
  sub?: string;
}

export type DetailNoteKind = "work" | "system" | "opening";
export interface DetailNote {
  author: string;
  kind: DetailNoteKind;
  hidden: boolean;
  at: string;
  body: string;
}

export interface DetailTask {
  key: string;
  number: string;
  title: string;
  state: string;
  group?: string;
  assignee?: string;
  updated_at?: string;
  link?: string;
}

export interface DetailAttachment {
  name: string;
  meta: string;
  link?: string;
}

export interface IncidentDetail {
  description?: string;
  attributes?: DetailPair[];
  classification?: DetailPair[];
  opening?: DetailPair[];
  notes?: DetailNote[];
  tasks?: DetailTask[];
  attachments?: DetailAttachment[];
  transcript?: string;
  transcriptTruncated?: boolean;
  truncated?: string[];
}

const textEncoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
  return textEncoder.encode(text).length;
}

/**
 * Cut `text` to at most `maxBytes` UTF-8 bytes, suffix included, on a code-point boundary.
 * Iterating with `for...of` walks code points, so a surrogate pair is never split.
 */
export function truncateUtf8Bytes(text: string, maxBytes: number, suffix: string = TRANSCRIPT_SUFFIX): { text: string; truncated: boolean } {
  if (utf8ByteLength(text) <= maxBytes) return { text, truncated: false };
  const suffixBytes = utf8ByteLength(suffix);
  if (suffixBytes >= maxBytes) return { text: suffix, truncated: true };
  const budget = maxBytes - suffixBytes;
  let used = 0;
  let prefix = "";
  for (const point of text) {
    const pointBytes = utf8ByteLength(point);
    if (used + pointBytes > budget) break;
    prefix += point;
    used += pointBytes;
  }
  return { text: prefix + suffix, truncated: true };
}

function truncateDetailText(value: string): string {
  return truncateUtf8Bytes(value, MAX_DETAIL_TEXT_BYTES).text;
}

function parsePairList(raw: unknown, bound: number): { list: DetailPair[] | undefined; wasCut: boolean } {
  if (raw === undefined || raw === null) return { list: undefined, wasCut: false };
  if (!Array.isArray(raw)) return { list: undefined, wasCut: false };
  const kept: DetailPair[] = [];
  for (const entry of raw) {
    if (!isPlainObject(entry)) continue;
    if (typeof entry.label !== "string" || typeof entry.value !== "string") continue;
    const pair: DetailPair = {
      label: truncateDetailText(entry.label),
      value: truncateDetailText(entry.value),
    };
    if (typeof entry.sub === "string") pair.sub = truncateDetailText(entry.sub);
    kept.push(pair);
  }
  if (kept.length > bound) return { list: kept.slice(0, bound), wasCut: true };
  return { list: kept, wasCut: false };
}

const NOTE_KINDS: readonly string[] = ["work", "system", "opening"];

function parseNotes(raw: unknown): { list: DetailNote[] | undefined; wasCut: boolean } {
  if (raw === undefined || raw === null) return { list: undefined, wasCut: false };
  if (!Array.isArray(raw)) return { list: undefined, wasCut: false };
  const kept: DetailNote[] = [];
  for (const entry of raw) {
    if (!isPlainObject(entry)) continue;
    if (typeof entry.author !== "string") continue;
    if (typeof entry.kind !== "string" || !NOTE_KINDS.includes(entry.kind)) continue;
    if (typeof entry.hidden !== "boolean") continue;
    if (typeof entry.at !== "string" || !isIsoDateTime(entry.at)) continue;
    if (typeof entry.body !== "string") continue;
    kept.push({
      author: truncateDetailText(entry.author),
      kind: entry.kind as DetailNoteKind,
      hidden: entry.hidden,
      at: entry.at,
      body: truncateDetailText(entry.body),
    });
  }
  const bound = DETAIL_LIST_BOUNDS.notes;
  if (kept.length > bound) return { list: kept.slice(0, bound), wasCut: true };
  return { list: kept, wasCut: false };
}

function optionalText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return value;
}

function parseTasks(raw: unknown): { list: DetailTask[] | undefined; wasCut: boolean } {
  if (raw === undefined || raw === null) return { list: undefined, wasCut: false };
  if (!Array.isArray(raw)) return { list: undefined, wasCut: false };
  const kept: DetailTask[] = [];
  for (const entry of raw) {
    if (!isPlainObject(entry)) continue;
    if (typeof entry.key !== "string" || entry.key.trim().length === 0) continue;
    if (typeof entry.number !== "string" || typeof entry.title !== "string" || typeof entry.state !== "string") continue;
    const task: DetailTask = {
      key: entry.key,
      number: truncateDetailText(entry.number),
      title: truncateDetailText(entry.title),
      state: truncateDetailText(entry.state),
    };
    const group = optionalText(entry.group);
    if (group !== undefined) task.group = truncateDetailText(group);
    const assignee = optionalText(entry.assignee);
    if (assignee !== undefined) task.assignee = truncateDetailText(assignee);
    const updatedAt = optionalText(entry.updated_at);
    if (updatedAt !== undefined) task.updated_at = truncateDetailText(updatedAt);
    const link = optionalText(entry.link);
    if (link !== undefined) task.link = truncateDetailText(link);
    kept.push(task);
  }
  const bound = DETAIL_LIST_BOUNDS.tasks;
  if (kept.length > bound) return { list: kept.slice(0, bound), wasCut: true };
  return { list: kept, wasCut: false };
}

function parseAttachments(raw: unknown): { list: DetailAttachment[] | undefined; wasCut: boolean } {
  if (raw === undefined || raw === null) return { list: undefined, wasCut: false };
  if (!Array.isArray(raw)) return { list: undefined, wasCut: false };
  const kept: DetailAttachment[] = [];
  for (const entry of raw) {
    if (!isPlainObject(entry)) continue;
    if (typeof entry.name !== "string" || typeof entry.meta !== "string") continue;
    const attachment: DetailAttachment = {
      name: truncateDetailText(entry.name),
      meta: truncateDetailText(entry.meta),
    };
    const link = optionalText(entry.link);
    if (link !== undefined) attachment.link = truncateDetailText(link);
    kept.push(attachment);
  }
  const bound = DETAIL_LIST_BOUNDS.attachments;
  if (kept.length > bound) return { list: kept.slice(0, bound), wasCut: true };
  return { list: kept, wasCut: false };
}

/**
 * Parse an incident's `detail`. Every field is optional; a malformed entry drops that entry
 * and keeps the incident. Lists over their bound are cut and named in `truncated`. Text fields
 * keep at most 16,384 UTF-8 bytes, cut as the transcript is. Returns `undefined` when `detail`
 * itself is absent or not an object, so the incident reads without it.
 */
export function parseDetail(raw: unknown): IncidentDetail | undefined {
  if (!isPlainObject(raw)) return undefined;
  const detail: IncidentDetail = {};
  const truncated: string[] = [];

  if (typeof raw.description === "string") {
    detail.description = truncateDetailText(raw.description);
  }

  const pairFields: readonly ("attributes" | "classification" | "opening")[] = ["attributes", "classification", "opening"];
  for (const field of pairFields) {
    const parsed = parsePairList(raw[field], DETAIL_LIST_BOUNDS[field]);
    if (parsed.list !== undefined) detail[field] = parsed.list;
    if (parsed.wasCut) truncated.push(field);
  }

  const notes = parseNotes(raw.notes);
  if (notes.list !== undefined) detail.notes = notes.list;
  if (notes.wasCut) truncated.push("notes");

  const tasks = parseTasks(raw.tasks);
  if (tasks.list !== undefined) detail.tasks = tasks.list;
  if (tasks.wasCut) truncated.push("tasks");

  const attachments = parseAttachments(raw.attachments);
  if (attachments.list !== undefined) detail.attachments = attachments.list;
  if (attachments.wasCut) truncated.push("attachments");

  if (typeof raw.transcript === "string") {
    const cut = truncateUtf8Bytes(raw.transcript, MAX_TRANSCRIPT_BYTES);
    detail.transcript = cut.text;
    if (cut.truncated) detail.transcriptTruncated = true;
  }

  if (truncated.length > 0) detail.truncated = truncated;
  return detail;
}
