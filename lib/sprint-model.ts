// The sprint model, shared by the server store and the browser: types, validation and the
// label and point helpers. No `server-only` import on purpose.
import { z } from "zod";

export type Size = "S" | "M" | "L" | "XL";
export type SprintState = "planned" | "active" | "closing" | "closed";

/** One bead as a sprint remembers it. `id` is the bead's id in its own tracker. */
export type BeadRef = {
  projectId: string;
  projectName: string;
  id: string;
  title: string;
  size: Size | null;
  points: number;
};

export type SprintSummary = {
  plannedCount: number;
  plannedPoints: number;
  done: BeadRef[];
  spillover: BeadRef[];
  added: BeadRef[];
  removed: BeadRef[];
  unreadable: string[];
};

export type Sprint = {
  id: string;
  name: string;
  start: string;
  end: string;
  capacity: number | null;
  state: SprintState;
  createdAt: string;
  startedAt: string | null;
  closedAt: string | null;
  planned: BeadRef[] | null;
  unreadableAtStart: string[];
  summary: SprintSummary | null;
  pending: BeadRef[];
};

export const SIZE_POINTS: Record<Size, number> = { S: 1, M: 2, L: 3, XL: 5 };

const SPRINT_PREFIX = "sprint:";
const SIZE_PREFIX = "size:";

export function sprintLabel(id: string): string {
  return `${SPRINT_PREFIX}${id}`;
}

export function isSprintLabel(label: string): boolean {
  return label.startsWith(SPRINT_PREFIX);
}

export function sprintIdsOf(labels: readonly string[]): string[] {
  return labels.filter(isSprintLabel).map((l) => l.slice(SPRINT_PREFIX.length));
}

/** The board of every project narrowed to one sprint, with its closed beads shown too. */
export function sprintBoardHref(id: string): string {
  const params = new URLSearchParams();
  params.set("sprint", id);
  params.set("done", "all");
  return `/all?${params.toString()}`;
}

/**
 * Legacy sprint-link recognition: a sole `sprint:<id>` label with a non-empty id.
 * Used when reading old `?label=sprint:<id>` links before rewriting them to `sprint=`.
 */
export function sprintIdOfFilter(labels: readonly string[]): string | null {
  if (labels.length !== 1) return null;
  const id = sprintIdsOf(labels)[0];
  return id || null;
}

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** Formats a YYYY-MM-DD calendar date as "Nov 28" without timezone shifts. */
export function formatShortDate(ymd: string): string {
  const [, m, d] = ymd.split("-").map(Number);
  if (!m || !d || m < 1 || m > 12) return ymd;
  return `${SHORT_MONTHS[m - 1]} ${d}`;
}

export interface SprintPointTotals {
  done: number;
  committed: number;
}

/** Sums committed and closed points for one sprint across every given bead. */
export function sprintPointsOf(
  sprintId: string,
  beads: readonly { status: string; labels?: readonly string[] }[],
): SprintPointTotals {
  const label = sprintLabel(sprintId);
  let committed = 0;
  let done = 0;
  for (const b of beads) {
    const labels = b.labels ?? [];
    if (!labels.includes(label)) continue;
    const pts = pointsOf(labels);
    committed += pts;
    if (b.status === "closed") done += pts;
  }
  return { done, committed };
}

/** Formats a sprint's points for the board menu and toolbar subtitle. */
export function formatSprintPoints(
  sprint: Sprint,
  live: SprintPointTotals | null,
  partial: boolean,
): string {
  if (sprint.state === "closed") {
    if (!sprint.summary) return "figures not recorded";
    const done = sprint.summary.done.reduce((sum, b) => sum + b.points, 0);
    const planned = sprint.summary.plannedPoints;
    return `${done} of ${planned} ${planned === 1 ? "pt" : "pts"}`;
  }
  if (live === null) return "…";
  if (sprint.state === "planned") {
    if (partial) return `${live.committed}+ pts`;
    return `${live.committed} ${live.committed === 1 ? "pt" : "pts"}`;
  }
  if (partial) return `${live.done}+ of ${live.committed}+ pts`;
  return `${live.done} of ${live.committed} ${live.committed === 1 ? "pt" : "pts"}`;
}

export function sizeOf(labels: readonly string[]): Size | null {
  for (const label of labels) {
    if (!label.startsWith(SIZE_PREFIX)) continue;
    const size = label.slice(SIZE_PREFIX.length);
    if (Object.prototype.hasOwnProperty.call(SIZE_POINTS, size)) return size as Size;
  }
  return null;
}

export function pointsOf(labels: readonly string[]): number {
  const size = sizeOf(labels);
  return size ? SIZE_POINTS[size] : 0;
}

// A calendar date that exists: `2026-02-30` matches the shape and is still not a day.
function isRealDate(value: string): boolean {
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "must be a date written YYYY-MM-DD")
  .refine(isRealDate, "must be a real calendar date");
const nameSchema = z.string().trim().min(1).max(80);
const capacityNumberSchema = z.number().int().min(0).max(9999);
const capacitySchema = capacityNumberSchema.nullable();

export const sizeSchema = z.enum(["S", "M", "L", "XL"]);

export const beadRefSchema = z.object({
  projectId: z.string(),
  projectName: z.string(),
  id: z.string(),
  title: z.string(),
  size: sizeSchema.nullable(),
  points: z.number(),
});

export const sprintSummarySchema = z.object({
  plannedCount: z.number(),
  plannedPoints: z.number(),
  done: z.array(beadRefSchema),
  spillover: z.array(beadRefSchema),
  added: z.array(beadRefSchema),
  removed: z.array(beadRefSchema),
  unreadable: z.array(z.string()),
});

export const sprintSchema = z.object({
  id: dateSchema,
  name: nameSchema,
  start: dateSchema,
  end: dateSchema,
  capacity: capacitySchema,
  state: z.enum(["planned", "active", "closing", "closed"]),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  closedAt: z.string().nullable(),
  planned: z.array(beadRefSchema).nullable(),
  unreadableAtStart: z.array(z.string()),
  summary: sprintSummarySchema.nullable(),
  pending: z.array(beadRefSchema),
});

const sprintV1Schema = sprintSchema.extend({ capacity: capacityNumberSchema });

export const sprintsFileSchema = z.discriminatedUnion("version", [
  z.object({ version: z.literal(1), sprints: z.array(sprintV1Schema) }),
  z.object({ version: z.literal(2), sprints: z.array(sprintSchema) }),
]);

export const createSprintSchema = z
  .strictObject({ name: nameSchema, start: dateSchema, end: dateSchema, capacity: capacitySchema.default(null) })
  .superRefine((value, ctx) => {
    if (value.end < value.start) {
      ctx.addIssue({ code: "custom", path: ["end"], message: "must be on or after start" });
    }
  });

export const patchSprintSchema = z
  .strictObject({ name: nameSchema.optional(), end: dateSchema.optional(), capacity: capacitySchema.optional() })
  .refine((value) => Object.keys(value).length > 0, "at least one of name, end or capacity is required");

export type CreateSprintInput = z.infer<typeof createSprintSchema>;
export type PatchSprintInput = z.infer<typeof patchSprintSchema>;
