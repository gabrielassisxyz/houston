"use client";
import * as React from "react";
import Link from "next/link";
import { ApiError } from "@/lib/api-client";
import { displayId, type AllBead, type FailedProject } from "@/lib/aggregate";
import {
  pointsOf,
  sizeOf,
  sprintBoardHref,
  sprintIdsOf,
  sprintLabel,
  sprintSchema,
  type Sprint,
} from "@/lib/sprint-model";
import { useAllBeads, useAllBeadsStream } from "@/hooks/use-all-beads";
import { useAddToSprint, type Refusal } from "@/hooks/use-sprint-labels";
import { useCreateSprint, useSprints } from "@/hooks/use-sprints";
import { useViewerMode } from "@/hooks/use-viewer-mode";
import { useHydrated } from "@/components/shell/frame-capabilities";
import { toastError } from "@/components/error-toast";
import { ClosingAlert } from "@/components/sprints/closing-alert";
import {
  checkSprintDraft,
  SprintForm,
  type BeadCountState,
  type SprintDraft,
  type SprintFormErrors,
  type SprintFormField,
} from "@/components/sprints/sprint-form";
import { SprintBeadPicker } from "@/components/sprints/sprint-bead-picker";
import { plural } from "@/components/sprints/sprint-summary";

interface ProjectCount {
  id: string;
  name: string;
  count: number;
}

interface SprintRow {
  sprint: Sprint;
  beads: number;
  committed: number;
  done: number;
  unsized: number;
  projects: ProjectCount[];
}

interface OrphanGroup {
  id: string;
  label: string;
  validDate: boolean;
  beads: AllBead[];
  movable: AllBead[];
  uneditable: AllBead[];
}

interface Orphans {
  groups: OrphanGroup[];
  multiple: number;
}

interface MoveFailure {
  targetName: string;
  refusals: Refusal[];
}

/** A new `seq` remounts the create row, so a second adopt replaces whatever the row held. */
interface AdoptRequest {
  seq: number;
  draft: SprintDraft;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MS_PER_DAY = 86_400_000;

function parseYMD(ymd: string): [number, number, number] {
  const [y, m, d] = ymd.split("-").map(Number);
  return [y, m, d];
}

/** The server's own rule for a sprint id, so adopt is offered exactly when the create could pass. */
function isSprintDate(value: string): boolean {
  return sprintSchema.shape.id.safeParse(value).success;
}

function toEpochDay(ymd: string): number {
  const [y, m, d] = parseYMD(ymd);
  return Math.floor(Date.UTC(y, m - 1, d) / MS_PER_DAY);
}

function fromEpochDay(day: number): string {
  const date = new Date(day * MS_PER_DAY);
  const y = String(date.getUTCFullYear()).padStart(4, "0");
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addDays(ymd: string, delta: number): string {
  return fromEpochDay(toEpochDay(ymd) + delta);
}

function daysInclusive(start: string, end: string): number {
  return toEpochDay(end) - toEpochDay(start) + 1;
}

function todayYMD(): string {
  const now = new Date();
  const y = String(now.getFullYear()).padStart(4, "0");
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatDateRange(start: string, end: string): string {
  const [y1, m1, d1] = parseYMD(start);
  const [y2, m2, d2] = parseYMD(end);
  if (start === end) return `${MONTHS[m1 - 1]} ${d1}, ${y1}`;
  if (y1 === y2 && m1 === m2) return `${MONTHS[m1 - 1]} ${d1} – ${d2}, ${y1}`;
  if (y1 === y2) return `${MONTHS[m1 - 1]} ${d1} – ${MONTHS[m2 - 1]} ${d2}, ${y1}`;
  return `${MONTHS[m1 - 1]} ${d1}, ${y1} – ${MONTHS[m2 - 1]} ${d2}, ${y2}`;
}

function formatCompactDateRange(start: string, end: string): string {
  const [y1, m1, d1] = parseYMD(start);
  const [y2, m2, d2] = parseYMD(end);
  if (start === end) return `${MONTHS[m1 - 1]} ${d1}`;
  if (y1 === y2 && m1 === m2) return `${MONTHS[m1 - 1]} ${d1}–${d2}`;
  return `${MONTHS[m1 - 1]} ${d1}–${MONTHS[m2 - 1]} ${d2}`;
}

function endsPhrase(end: string, today: string): string {
  const diff = toEpochDay(end) - toEpochDay(today);
  if (diff === 0) return "ends today";
  if (diff === 1) return "ends tomorrow";
  if (diff > 1 && diff <= 6) {
    const dow = new Date(toEpochDay(end) * MS_PER_DAY).getUTCDay();
    return `ends ${WEEKDAYS[dow]}`;
  }
  if (diff > 6) return `ends in ${diff} days`;
  if (diff === -1) return "ended yesterday";
  return `ended ${Math.abs(diff)} days ago`;
}

/**
 * Next sprint suggestion computed on calendar dates without a timezone. A given start (an orphan
 * label being adopted) replaces the suggested one; the name and the length stay the usual ones.
 */
function suggestNextSprint(sprints: readonly Sprint[], today: string, startOverride?: string): SprintDraft {
  if (sprints.length === 0) {
    let start = startOverride;
    if (!start) {
      const todayDay = toEpochDay(today);
      const dow = new Date(todayDay * MS_PER_DAY).getUTCDay();
      // Next Monday strictly after today, also when today is already a Monday.
      const offset = ((8 - dow) % 7) || 7;
      start = fromEpochDay(todayDay + offset);
    }
    return { name: "Sprint 1", start, end: addDays(start, 6), capacity: "" };
  }
  let source = sprints[0];
  for (let i = 1; i < sprints.length; i += 1) {
    const candidate = sprints[i];
    if (candidate.end > source.end || (candidate.end === source.end && candidate.start > source.start)) {
      source = candidate;
    }
  }
  const start = startOverride ?? addDays(source.end, 1);
  const length = Math.max(1, daysInclusive(source.start, source.end));
  const end = addDays(start, length - 1);
  // A name ending in a date is one this row suggested ("Sprint <start date>"). Raising its
  // last digits would name a day that does not exist, so it takes the new start instead.
  const dated = /\d{4}-\d{2}-\d{2}$/.test(source.name.trimEnd());
  const trailing = dated ? null : source.name.trimEnd().match(/^(.*?)(\d+)$/);
  const name = trailing
    ? `${trailing[1]}${String(Number(trailing[2]) + 1).padStart(trailing[2].length, "0")}`
    : `Sprint ${start}`;
  return { name, start, end, capacity: "" };
}

const isRunning = (s: Sprint) => s.state === "active" || s.state === "closing";
const editable = (s: Sprint) => s.state === "planned" || s.state === "active";

function rowOf(sprint: Sprint, beads: AllBead[]): SprintRow {
  const label = sprintLabel(sprint.id);
  const members = beads.filter((b) => b.labels.includes(label));
  const byProject = new Map<string, ProjectCount>();
  let committed = 0;
  let done = 0;
  let unsized = 0;
  for (const b of members) {
    const pts = pointsOf(b.labels);
    committed += pts;
    if (b.status === "closed") done += pts;
    if (sizeOf(b.labels) === null) unsized += 1;
    const existing = byProject.get(b.project.id);
    if (existing) existing.count += 1;
    else byProject.set(b.project.id, { id: b.project.id, name: b.project.name, count: 1 });
  }
  const projects = [...byProject.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return { sprint, beads: members.length, committed, done, unsized, projects };
}

function orphansOf(sprints: Sprint[], beads: AllBead[], bdProjects: ReadonlySet<string>): Orphans {
  const known = new Set(sprints.map((s) => s.id));
  const byId = new Map<string, AllBead[]>();
  let multiple = 0;
  for (const bead of beads) {
    const ids = [...new Set(sprintIdsOf(bead.labels))];
    if (ids.length > 1) multiple += 1;
    for (const id of ids) {
      if (known.has(id)) continue;
      const list = byId.get(id);
      if (list) list.push(bead);
      else byId.set(id, [bead]);
    }
  }
  const groups = [...byId]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, groupBeads]) => ({
      id,
      label: sprintLabel(id),
      validDate: isSprintDate(id),
      beads: groupBeads,
      movable: groupBeads.filter((b) => !bdProjects.has(b.project.id)),
      uneditable: groupBeads.filter((b) => bdProjects.has(b.project.id)),
    }));
  return { groups, multiple };
}

const sectionHeading = "font-mono text-[11px] uppercase tracking-[.06em] text-[var(--text-2)]";
const secondaryButton =
  "inline-flex h-[32px] items-center rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface)] px-[12px] text-[13px] font-medium text-[var(--text)] hover:bg-[var(--surface-2)] disabled:cursor-not-allowed disabled:opacity-50";
const primaryButton =
  "inline-flex h-[32px] items-center rounded-[8px] px-[13px] text-[13px] font-medium text-white disabled:cursor-not-allowed disabled:opacity-50";
const rowButton =
  "inline-flex h-[30px] items-center rounded-[8px] border border-border bg-[var(--surface)] px-[10px] text-[12px] font-medium text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-50";
const inlineInput =
  "h-[32px] rounded-[7px] border border-[var(--border-strong)] bg-[var(--surface)] px-[10px] text-[13px] text-[var(--text)] outline-none focus:border-[var(--brand)] disabled:cursor-not-allowed disabled:opacity-60";

function FailedNotice({ failed }: { failed: FailedProject[] }) {
  if (failed.length === 0) return null;
  return (
    <div
      role="alert"
      className="shrink-0 border-b border-destructive/40 bg-destructive/5 px-5 py-2 text-[12.5px] text-destructive"
    >
      {failed.map((project) => (
        <p key={project.id}>
          <span className="font-semibold">{project.name}</span> could not be read, so its beads are
          missing from these counts: {project.error}
        </p>
      ))}
    </div>
  );
}

function RunningCard(props: {
  row: SprintRow;
  today: string;
  beadState: BeadCountState;
  readOnly: boolean;
  onAdd: () => void;
  onEdit: () => void;
}) {
  const { row, today, beadState, readOnly } = props;
  const { sprint } = row;
  const { capacity } = sprint;
  const counted = beadState === "ready";
  const remaining = Math.max(0, row.committed - row.done);
  const donePct = capacity !== null && capacity > 0 ? Math.min(100, (row.done / capacity) * 100) : 0;
  const restPct =
    capacity !== null && capacity > 0 ? Math.min(100 - donePct, (remaining / capacity) * 100) : 0;
  const over = capacity !== null && row.committed > capacity;

  return (
    <div
      data-testid="sprint-row"
      data-sprint-id={sprint.id}
      className="flex flex-col gap-[14px] rounded-[10px] border border-border bg-[var(--surface)] px-5 py-[18px]"
    >
      <div className="flex flex-wrap items-center gap-x-[14px] gap-y-[10px]">
        <div className="min-w-[240px] flex-1">
          <div className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--text)]">
            <Link href={`/sprints/${encodeURIComponent(sprint.id)}`} className="hover:underline">
              {sprint.name}
            </Link>
          </div>
          <div className="mt-[2px] text-[13px] text-[var(--text-2)]">
            {formatDateRange(sprint.start, sprint.end)} · {endsPhrase(sprint.end, today)}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={sprintBoardHref(sprint.id)}
            aria-label={`Open ${sprint.name} on the board`}
            className={primaryButton}
            style={{ background: "var(--brand)" }}
          >
            Open board
          </Link>
          <Link href={`/sprints/${encodeURIComponent(sprint.id)}`} className={secondaryButton}>
            Plan
          </Link>
          {editable(sprint) && (
            <button
              type="button"
              className={secondaryButton}
              disabled={readOnly || !counted}
              onClick={props.onAdd}
              aria-label={`Add beads to ${sprint.name}`}
            >
              Add beads
            </button>
          )}
          {editable(sprint) && (
            <button
              type="button"
              className={secondaryButton}
              disabled={readOnly}
              onClick={props.onEdit}
              aria-label={`Edit ${sprint.name}`}
            >
              Edit
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {capacity !== null && (
          <div
            data-testid="running-progress-bar"
            className="flex h-[8px] min-w-[200px] flex-1 overflow-hidden rounded-[4px] bg-[var(--surface-3)]"
          >
            <span
              data-testid="bar-done"
              style={{ width: `${counted ? donePct : 0}%`, background: "var(--brand)" }}
            />
            <span
              data-testid="bar-committed"
              style={{
                width: `${counted ? restPct : 0}%`,
                background: over ? "var(--destructive)" : "var(--border-strong)",
              }}
            />
          </div>
        )}
        <span className="font-mono text-[12.5px] text-[var(--text)]">
          {counted ? row.done : "…"} done · {counted ? row.committed : "…"} committed ·{" "}
          {capacity !== null ? `${capacity} capacity` : "no limit"}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-[var(--text-2)]">
        {counted ? (
          <>
            <span className="text-[var(--text)]">{plural(row.beads, "bead")}</span>
            {row.projects.map((p) => (
              <span
                key={p.id}
                data-testid="project-chip"
                className="rounded-[5px] bg-[var(--surface-2)] px-2 py-[2px] text-[var(--text-2)]"
              >
                {p.name} {p.count}
              </span>
            ))}
            <span className="flex-1" />
            {row.unsized > 0 && <span>{plural(row.unsized, "bead")} with no size</span>}
          </>
        ) : (
          <span>{beadState === "failed" ? "Beads not counted" : "Counting beads…"}</span>
        )}
      </div>

      {sprint.state === "closing" && <ClosingAlert sprint={sprint} readOnly={readOnly} />}
    </div>
  );
}

function PlannedRowView(props: {
  row: SprintRow;
  beadState: BeadCountState;
  readOnly: boolean;
  onAdd: () => void;
  onEdit: () => void;
}) {
  const { row, beadState, readOnly } = props;
  const { sprint } = row;
  const { capacity } = sprint;
  const counted = beadState === "ready";
  const pct = capacity !== null && capacity > 0 ? Math.min(100, Math.round((row.committed / capacity) * 100)) : 0;
  const over = capacity !== null && row.committed > capacity;

  return (
    <div
      data-testid="sprint-row"
      data-sprint-id={sprint.id}
      className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-border px-5 py-[13px]"
    >
      <div className="min-w-[130px] font-semibold text-[var(--text)]">
        <Link href={`/sprints/${encodeURIComponent(sprint.id)}`} className="hover:underline">
          {sprint.name}
        </Link>
      </div>
      <div className="min-w-[180px] flex-1 text-[13px] text-[var(--text-2)]">
        {formatDateRange(sprint.start, sprint.end)}
      </div>
      <div className="flex items-center gap-2 font-mono text-[12px] text-[var(--text-2)]">
        {!counted ? (
          <span>{beadState === "failed" ? "Beads not counted" : "Counting beads…"}</span>
        ) : row.beads === 0 ? (
          <span>{capacity !== null ? `empty · capacity ${capacity}` : "empty · no limit"}</span>
        ) : (
          <>
            {capacity !== null && (
              <span className="inline-block h-[6px] w-[64px] overflow-hidden rounded-full bg-[var(--surface-3)]">
                <span
                  className="block h-full rounded-full"
                  style={{ width: `${pct}%`, background: over ? "var(--destructive)" : "var(--brand)" }}
                />
              </span>
            )}
            <span>
              {capacity !== null
                ? `${row.committed} / ${capacity} points · ${plural(row.beads, "bead")}`
                : `${row.committed} points · ${plural(row.beads, "bead")} · no limit`}
              {row.unsized > 0 ? ` · ${row.unsized} unsized` : ""}
            </span>
          </>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Link
          href={sprintBoardHref(sprint.id)}
          aria-label={`Open ${sprint.name} on the board`}
          className={rowButton}
        >
          Board
        </Link>
        <button
          type="button"
          className={rowButton}
          disabled={readOnly || !counted}
          onClick={props.onAdd}
          aria-label={`Add beads to ${sprint.name}`}
        >
          Add beads
        </button>
        <button
          type="button"
          className={rowButton}
          disabled={readOnly}
          onClick={props.onEdit}
          aria-label={`Edit ${sprint.name}`}
        >
          Edit
        </button>
      </div>
    </div>
  );
}

function InlineCreateRow({
  sprints,
  today,
  readOnly,
  initialDraft,
  autoFocus,
  onCreated,
}: {
  sprints: readonly Sprint[];
  today: string;
  readOnly: boolean;
  initialDraft: SprintDraft | null;
  autoFocus: boolean;
  onCreated: () => void;
}) {
  const suggestion = React.useMemo(() => suggestNextSprint(sprints, today), [sprints, today]);
  const [edited, setEdited] = React.useState<SprintDraft | null>(initialDraft);
  const [errors, setErrors] = React.useState<SprintFormErrors>({});
  const formRef = React.useRef<HTMLFormElement>(null);
  const nameRef = React.useRef<HTMLInputElement>(null);
  const create = useCreateSprint();
  const draft = edited ?? suggestion;

  React.useEffect(() => {
    if (!autoFocus) return;
    formRef.current?.scrollIntoView({ block: "nearest" });
    nameRef.current?.focus();
  }, [autoFocus]);

  const set = (field: SprintFormField) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setEdited({ ...draft, [field]: e.target.value });
    if (errors[field] || errors.form) setErrors((prev) => ({ ...prev, [field]: undefined, form: undefined }));
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly || create.isPending) return;
    const { input, errors: found } = checkSprintDraft(draft);
    setErrors(found);
    if (!input) return;
    try {
      await create.mutateAsync(input);
      setEdited(null);
      setErrors({});
      onCreated();
    } catch (err) {
      if (err instanceof ApiError && err.status !== 403) setErrors({ form: err.message });
      else toastError(err);
    }
  }

  const errorMessage = errors.form ?? errors.name ?? errors.start ?? errors.end ?? errors.capacity;

  return (
    <form
      ref={formRef}
      data-testid="inline-create-sprint"
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-2 px-5 py-[11px]"
    >
      <div className="flex flex-wrap items-center gap-[10px]">
        <input
          ref={nameRef}
          aria-label="New sprint name"
          placeholder="Sprint name"
          className={`${inlineInput} w-[160px] focus:border-[var(--brand)]`}
          value={draft.name}
          onChange={set("name")}
          disabled={readOnly}
        />
        <input
          aria-label="New sprint start date"
          type="date"
          className={`${inlineInput} font-mono text-[12px]`}
          value={draft.start}
          onChange={set("start")}
          disabled={readOnly}
        />
        <span className="text-[12.5px] text-[var(--text-2)]">to</span>
        <input
          aria-label="New sprint end date"
          type="date"
          className={`${inlineInput} font-mono text-[12px]`}
          value={draft.end}
          onChange={set("end")}
          disabled={readOnly}
        />
        <input
          aria-label="New sprint capacity"
          inputMode="decimal"
          placeholder="Capacity · blank = no limit"
          className={`${inlineInput} min-w-[200px] flex-1 max-w-[240px]`}
          value={draft.capacity}
          onChange={set("capacity")}
          disabled={readOnly}
        />
        <span className="flex-1" />
        <button type="submit" disabled={readOnly || create.isPending} className={secondaryButton}>
          Create sprint
        </button>
      </div>
      {errorMessage && (
        <p role="alert" data-testid="create-sprint-error" className="text-[12px] text-destructive">
          {errorMessage}
        </p>
      )}
    </form>
  );
}

function ClosedRowView({ sprint }: { sprint: Sprint }) {
  const summary = sprint.summary;
  const donePoints = summary ? summary.done.reduce((sum, b) => sum + b.points, 0) : 0;
  const beadCount = summary ? summary.done.length + summary.spillover.length : 0;
  const spilloverCount = summary ? summary.spillover.length : 0;

  return (
    <div
      data-testid="sprint-row"
      data-sprint-id={sprint.id}
      className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border px-5 py-[11px] text-[13px] text-[var(--text-2)]"
    >
      <div className="min-w-[130px] font-medium text-[var(--text)]">
        <Link href={`/sprints/${encodeURIComponent(sprint.id)}`} className="hover:underline">
          {sprint.name}
        </Link>
      </div>
      <div className="min-w-[180px] flex-1">{formatDateRange(sprint.start, sprint.end)}</div>
      {summary ? (
        <>
          <span className="font-mono text-[12px]">
            {donePoints} of {summary.plannedPoints} points · {plural(beadCount, "bead")}
          </span>
          <span className="min-w-[170px] text-[12.5px]">
            {spilloverCount > 0 ? `${spilloverCount} went back to the backlog` : "all done"}
          </span>
        </>
      ) : (
        <span className="text-[12.5px] italic text-[var(--text-3)]">figures not recorded</span>
      )}
      <div className="flex items-center gap-2">
        <Link
          href={sprintBoardHref(sprint.id)}
          aria-label={`Open ${sprint.name} on the board`}
          className={rowButton}
        >
          Board
        </Link>
        <Link href={`/sprints/${encodeURIComponent(sprint.id)}`} className={rowButton}>
          Summary
        </Link>
      </div>
    </div>
  );
}

/** "Beta Tools" for one failed project, "2 projects" for several. */
function failedProjectsPhrase(failed: readonly FailedProject[]): string {
  return failed.length === 1 ? failed[0].name : `${failed.length} projects`;
}

function OrphanBanner(props: {
  group: OrphanGroup;
  adoptDraft: SprintDraft | null;
  activeSprint: Sprint | null;
  failed: readonly FailedProject[];
  failure: MoveFailure | undefined;
  readOnly: boolean;
  busy: boolean;
  moving: boolean;
  onMove: () => void;
  onAdopt: () => void;
}) {
  const { group, adoptDraft, activeSprint, failed, failure, readOnly } = props;
  return (
    <div
      data-testid="orphan-banner"
      data-orphan-label={group.label}
      className="flex flex-col gap-2 rounded-[10px] border border-dashed border-[var(--border-strong)] px-5 py-[13px]"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-[260px] flex-1 text-[13px]">
          <span className="font-semibold text-[var(--text)]">
            {plural(group.beads.length, "bead")} outside any sprint.
          </span>{" "}
          <span className="text-[var(--text-2)]">
            {group.beads.length === 1 ? "Carries" : "Carry"} the label{" "}
            <span className="font-mono text-[12px]">{group.label}</span>,{" "}
            {group.validDate ? "and no sprint starts on that day." : "which matches no sprint."}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {activeSprint && group.movable.length > 0 && (
            <button
              type="button"
              data-testid="orphan-move"
              className={secondaryButton}
              disabled={readOnly || props.busy}
              onClick={props.onMove}
            >
              {props.moving ? "Moving…" : `Move to ${activeSprint.name}`}
            </button>
          )}
          {adoptDraft && (
            <button
              type="button"
              data-testid="orphan-adopt"
              className={secondaryButton}
              disabled={readOnly}
              onClick={props.onAdopt}
            >
              Create sprint {formatCompactDateRange(adoptDraft.start, adoptDraft.end)}
            </button>
          )}
        </div>
      </div>

      {failed.length > 0 && (
        <p data-testid="orphan-incomplete-note" className="text-[12px] text-[var(--text-2)]">
          {failedProjectsPhrase(failed)} failed to load, so this list may be incomplete.
        </p>
      )}

      {group.uneditable.length > 0 && (
        <div
          data-testid="orphan-uneditable"
          className="rounded-[8px] border border-border bg-[var(--surface-2)]/60 px-3 py-2 text-[12px] text-[var(--text-2)]"
        >
          <p className="font-medium text-[var(--text)]">
            {plural(group.uneditable.length, "bead")} cannot be moved: labels cannot be edited on a bd project.
          </p>
          <ul className="mt-1 flex flex-col gap-[2px]">
            {group.uneditable.map((b) => (
              <li key={b.id} data-testid="orphan-uneditable-bead">
                <span className="font-medium text-[var(--text)]">{b.project.name}</span>{" "}
                <span className="font-mono">{displayId(b)}</span> {b.title}
              </li>
            ))}
          </ul>
        </div>
      )}

      {failure && (
        <div
          role="alert"
          data-testid="orphan-move-failures"
          className="rounded-[8px] border border-destructive/40 bg-destructive/5 px-3 py-2 text-[12px] text-destructive"
        >
          <p className="font-semibold">
            {plural(failure.refusals.length, "bead")} could not be moved to {failure.targetName}:
          </p>
          <ul className="mt-1 flex flex-col gap-[2px]">
            {failure.refusals.map((f) => (
              <li key={f.bead.id} data-testid="orphan-move-failure">
                <span className="font-semibold">{f.bead.project.name}</span>{" "}
                <span className="font-mono">{displayId(f.bead)}</span> {f.bead.title}: {f.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function OrphanSection({
  orphans,
  sprints,
  today,
  activeSprint,
  failed,
  readOnly,
  onAdopt,
}: {
  orphans: Orphans;
  sprints: readonly Sprint[];
  today: string;
  activeSprint: Sprint | null;
  failed: FailedProject[];
  readOnly: boolean;
  onAdopt: (start: string) => void;
}) {
  const { add, busy } = useAddToSprint();
  // `busy` reaches the buttons one render late; the ref stops a second click landing before it.
  const movingRef = React.useRef(false);
  const [movingLabel, setMovingLabel] = React.useState<string | null>(null);
  const [failures, setFailures] = React.useState<Record<string, MoveFailure>>({});
  const [partialNote, setPartialNote] = React.useState<string | null>(null);

  const showPartialNote = failed.length > 0 && partialNote !== null;
  if (orphans.groups.length === 0 && orphans.multiple === 0 && !showPartialNote) return null;

  async function handleMove(group: OrphanGroup) {
    if (readOnly || busy || movingRef.current || !activeSprint || group.movable.length === 0) return;
    movingRef.current = true;
    setMovingLabel(group.label);
    setPartialNote(null);
    setFailures((prev) => {
      const next = { ...prev };
      delete next[group.label];
      return next;
    });
    const target = activeSprint;
    try {
      const refusals = await add(group.movable, target.id);
      if (refusals.length > 0) {
        setFailures((prev) => ({ ...prev, [group.label]: { targetName: target.name, refusals } }));
      }
      const moved = group.movable.length - refusals.length;
      // The beads of a project that failed to load were never seen, so the label may live on there.
      if (failed.length > 0 && moved > 0) {
        setPartialNote(
          `Moved ${plural(moved, "bead")} to ${target.name}. ${failedProjectsPhrase(failed)} failed to load, so other beads may still carry ${group.label}.`,
        );
      }
    } finally {
      movingRef.current = false;
      setMovingLabel(null);
    }
  }

  return (
    <section data-testid="orphan-labels" className="flex flex-col gap-2">
      {orphans.groups.map((group) => (
        <OrphanBanner
          key={group.label}
          group={group}
          adoptDraft={group.validDate ? suggestNextSprint(sprints, today, group.id) : null}
          activeSprint={activeSprint}
          failed={failed}
          failure={failures[group.label]}
          readOnly={readOnly}
          busy={busy}
          moving={movingLabel === group.label}
          onMove={() => void handleMove(group)}
          onAdopt={() => {
            if (!readOnly) onAdopt(group.id);
          }}
        />
      ))}
      {showPartialNote && (
        <p data-testid="orphan-partial-move-note" className="px-1 text-[12.5px] text-[var(--text-2)]">
          {partialNote}
        </p>
      )}
      {orphans.multiple > 0 && (
        <p data-testid="multiple-sprint-labels" className="px-1 text-[12.5px] text-[var(--text-2)]">
          {plural(orphans.multiple, "bead")} {orphans.multiple === 1 ? "carries" : "carry"} more
          than one sprint label.
        </p>
      )}
    </section>
  );
}

export function SprintsShell() {
  const hydrated = useHydrated();
  const viewer = useViewerMode();
  // Until hydration finishes and the mode is known the page behaves as read-only,
  // matching SSR even when the frame's banner already populated the cache.
  const readOnly = hydrated ? (viewer.data?.readOnly ?? true) : true;
  const sprintsQuery = useSprints();
  const beadsQuery = useAllBeads();
  useAllBeadsStream();
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [adding, setAdding] = React.useState<Sprint | null>(null);
  const [adopted, setAdopted] = React.useState<AdoptRequest | null>(null);
  const adoptSeq = React.useRef(0);

  const sprints = React.useMemo(() => sprintsQuery.data?.sprints ?? [], [sprintsQuery.data]);
  const beads = React.useMemo<AllBead[]>(() => beadsQuery.data?.beads ?? [], [beadsQuery.data]);
  const failed = beadsQuery.data?.meta.failed ?? [];
  const bdProjects = React.useMemo(
    () => new Set((beadsQuery.data?.meta.projects ?? []).filter((p) => p.kind === "bd").map((p) => p.id)),
    [beadsQuery.data],
  );
  const beadState: BeadCountState = beadsQuery.data ? "ready" : beadsQuery.error ? "failed" : "loading";
  const today = React.useMemo(() => (hydrated ? todayYMD() : "1970-01-01"), [hydrated]);
  const activeSprint = React.useMemo(() => sprints.find((s) => s.state === "active") ?? null, [sprints]);

  const adoptOrphan = React.useCallback(
    (start: string) => {
      adoptSeq.current += 1;
      setAdopted({ seq: adoptSeq.current, draft: suggestNextSprint(sprints, today, start) });
    },
    [sprints, today],
  );

  const runningRows = React.useMemo(
    () =>
      sprints
        .filter(isRunning)
        .sort((a, b) => a.start.localeCompare(b.start))
        .map((s) => rowOf(s, beads)),
    [sprints, beads],
  );
  const plannedRows = React.useMemo(
    () =>
      sprints
        .filter((s) => s.state === "planned")
        .sort((a, b) => a.start.localeCompare(b.start))
        .map((s) => rowOf(s, beads)),
    [sprints, beads],
  );
  const closedSprints = React.useMemo(
    () =>
      sprints
        .filter((s) => s.state === "closed")
        .sort((a, b) => b.start.localeCompare(a.start)),
    [sprints],
  );
  const orphans = React.useMemo(() => orphansOf(sprints, beads, bdProjects), [sprints, beads, bdProjects]);

  const editingRow = React.useMemo(() => {
    if (!editingId) return null;
    return (
      runningRows.find((r) => r.sprint.id === editingId) ??
      plannedRows.find((r) => r.sprint.id === editingId) ??
      null
    );
  }, [editingId, runningRows, plannedRows]);

  const stripSummary = sprintsQuery.data
    ? `${runningRows.length} running · ${plannedRows.length} planned · ${closedSprints.length} closed`
    : null;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-background text-foreground text-sm">
      <header className="flex shrink-0 items-center gap-2 border-b border-border bg-[var(--surface)] px-5 py-3">
        <div>
          <h1 className="text-[15px] font-semibold leading-[1.25] text-[var(--text)]">Sprints</h1>
          {stripSummary && (
            <div data-testid="sprints-strip-summary" className="text-[11px] text-[var(--text-3)]">
              {stripSummary}
            </div>
          )}
        </div>
      </header>
      <FailedNotice failed={failed} />
      {beadState === "failed" && (
        <div
          role="alert"
          className="shrink-0 border-b border-destructive/40 bg-destructive/5 px-5 py-2 text-[12.5px] text-destructive"
        >
          Couldn’t read the beads, so no sprint is counted: {(beadsQuery.error as Error).message}
        </div>
      )}
      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[1060px] flex-col gap-[26px] px-8 py-6 pb-10">
          {sprintsQuery.error ? (
            <p role="alert" className="text-destructive">
              Couldn’t read the sprints: {(sprintsQuery.error as Error).message}
            </p>
          ) : !sprintsQuery.data ? (
            <p className="text-[var(--text-3)]">Loading sprints…</p>
          ) : (
            <>
              {runningRows.length > 0 && (
                <section data-testid="sprints-running" aria-label="Running" className="flex flex-col gap-[10px]">
                  <h2 className={sectionHeading}>Running</h2>
                  <div className="flex flex-col gap-3">
                    {runningRows.map((row) => (
                      <RunningCard
                        key={row.sprint.id}
                        row={row}
                        today={today}
                        beadState={beadState}
                        readOnly={readOnly}
                        onAdd={() => setAdding(row.sprint)}
                        onEdit={() => setEditingId(row.sprint.id)}
                      />
                    ))}
                  </div>
                </section>
              )}

              <section data-testid="sprints-planned" aria-label="Planned" className="flex flex-col gap-[10px]">
                <h2 className={sectionHeading}>Planned</h2>
                <div className="rounded-[10px] border border-border bg-[var(--surface)]">
                  {plannedRows.map((row) => (
                    <PlannedRowView
                      key={row.sprint.id}
                      row={row}
                      beadState={beadState}
                      readOnly={readOnly}
                      onAdd={() => setAdding(row.sprint)}
                      onEdit={() => setEditingId(row.sprint.id)}
                    />
                  ))}
                  {hydrated && (
                    <InlineCreateRow
                      key={adopted?.seq ?? 0}
                      sprints={sprints}
                      today={today}
                      readOnly={readOnly}
                      initialDraft={adopted?.draft ?? null}
                      autoFocus={adopted !== null}
                      onCreated={() => setAdopted(null)}
                    />
                  )}
                </div>
              </section>

              {beadsQuery.data && (
                <OrphanSection
                  orphans={orphans}
                  sprints={sprints}
                  today={today}
                  activeSprint={activeSprint}
                  failed={failed}
                  readOnly={readOnly}
                  onAdopt={adoptOrphan}
                />
              )}

              {closedSprints.length > 0 && (
                <section data-testid="sprints-closed" aria-label="Closed" className="flex flex-col gap-[10px]">
                  <h2 className={sectionHeading}>Closed</h2>
                  <div className="border-b border-border">
                    {closedSprints.map((sprint) => (
                      <ClosedRowView key={sprint.id} sprint={sprint} />
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </main>
      <SprintForm
        sprint={editingRow?.sprint ?? null}
        open={editingRow !== null}
        readOnly={readOnly}
        memberCount={editingRow?.beads ?? 0}
        beadState={beadState}
        failedProjects={failed}
        onOpenChange={(open) => {
          if (!open) setEditingId(null);
        }}
      />
      <SprintBeadPicker
        // Closed rather than left open under read-only mode: it holds nothing but a way to write.
        sprint={readOnly ? null : adding}
        beads={beads}
        projects={beadsQuery.data?.meta.projects ?? []}
        onClose={() => setAdding(null)}
      />
    </div>
  );
}
