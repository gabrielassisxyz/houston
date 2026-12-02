"use client";
import * as React from "react";
import Link from "next/link";
import type { AllBead, FailedProject, ProjectSummary } from "@/lib/aggregate";
import { displayId } from "@/lib/aggregate";
import {
  SIZE_POINTS,
  pointsOf,
  sizeOf,
  sprintBoardHref,
  sprintLabel,
  type Size,
  type Sprint,
} from "@/lib/sprint-model";
import { useAllBeads, useAllBeadsStream } from "@/hooks/use-all-beads";
import { useCloseSprint, useSprints, useStartSprint } from "@/hooks/use-sprints";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toastError } from "@/components/error-toast";
import { useViewerMode } from "@/hooks/use-viewer-mode";
import { useHydrated } from "@/components/shell/frame-capabilities";
import { moveInEdit, moveOutEdit, sizeEdit, useSprintLabels } from "@/hooks/use-sprint-labels";
import { CapacityBar } from "@/components/sprints/capacity-bar";
import { ClosingAlert } from "@/components/sprints/closing-alert";
import { BacklogFilters, backlogOf, isOpenWork, newestFirst } from "@/components/sprints/sprint-backlog";
import { SprintSummaryView, plural } from "@/components/sprints/sprint-summary";

const SIZES: Size[] = ["S", "M", "L", "XL"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const BD_NOTE = "Labels cannot be edited on a bd project";

const alertClass =
  "shrink-0 border-b border-destructive/40 bg-destructive/5 px-5 py-2 text-[12.5px] text-destructive";
const primaryButton =
  "inline-flex h-[32px] items-center rounded-[8px] px-[13px] text-[13px] font-medium text-white disabled:cursor-not-allowed disabled:opacity-50";
const secondaryButton =
  "inline-flex h-[32px] items-center rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface)] px-[12px] text-[13px] font-medium text-[var(--text)] hover:bg-[var(--surface-2)] disabled:cursor-not-allowed disabled:opacity-50";
const boardLinkClass =
  "inline-flex h-[32px] items-center rounded-[8px] border border-border bg-[var(--surface-2)] px-[11px] text-[13px] font-medium text-[var(--text)] hover:border-[var(--border-strong)]";

function parseYMD(ymd: string): [number, number, number] {
  const [y, m, d] = ymd.split("-").map(Number);
  return [y, m, d];
}

function formatDateRange(start: string, end: string): string {
  const [y1, m1, d1] = parseYMD(start);
  const [y2, m2, d2] = parseYMD(end);
  if (start === end) return `${MONTHS[m1 - 1]} ${d1}, ${y1}`;
  if (y1 === y2 && m1 === m2) return `${MONTHS[m1 - 1]} ${d1} – ${d2}, ${y1}`;
  if (y1 === y2) return `${MONTHS[m1 - 1]} ${d1} – ${MONTHS[m2 - 1]} ${d2}, ${y1}`;
  return `${MONTHS[m1 - 1]} ${d1}, ${y1} – ${MONTHS[m2 - 1]} ${d2}, ${y2}`;
}

function formatPoints(n: number): string {
  return n === 1 ? "1 pt" : `${n} pts`;
}

/** Open members first, then closed ones; each group in the backlog's order. */
function membersOf(beads: AllBead[], sprintId: string): AllBead[] {
  const label = sprintLabel(sprintId);
  const members = beads.filter((b) => b.labels.includes(label)).sort(newestFirst);
  return [...members.filter((b) => b.status !== "closed"), ...members.filter((b) => b.status === "closed")];
}

interface MemberGroup {
  projectId: string;
  projectName: string;
  points: number;
  beads: AllBead[];
}

function groupMembersByProject(members: AllBead[]): MemberGroup[] {
  const map = new Map<string, MemberGroup>();
  for (const bead of members) {
    const existing = map.get(bead.project.id);
    if (existing) {
      existing.beads.push(bead);
      existing.points += pointsOf(bead.labels);
    } else {
      map.set(bead.project.id, {
        projectId: bead.project.id,
        projectName: bead.project.name,
        points: pointsOf(bead.labels),
        beads: [bead],
      });
    }
  }
  return [...map.values()].sort((a, b) => a.projectName.localeCompare(b.projectName));
}

const pointsOfAll = (beads: AllBead[]) => beads.reduce((sum, b) => sum + pointsOf(b.labels), 0);

/** Frozen planned total from `sprint.planned`; shown only on a started sprint, never recomputed from live labels. */
function plannedPointsOf(sprint: Sprint): number | null {
  if (sprint.state === "planned" || sprint.planned === null) return null;
  return sprint.planned.reduce((sum, b) => sum + b.points, 0);
}

function ToolbarStrip(props: {
  sprintId: string;
  sprint: Sprint | undefined;
  controls: React.ReactNode;
}) {
  const { sprintId, sprint, controls } = props;
  const isPlanning = sprint?.state === "planned" || sprint?.state === "active";
  const heading = sprint ? (isPlanning ? `Plan ${sprint.name}` : sprint.name) : `Sprint ${sprintId}`;

  return (
    <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-[var(--surface)] px-5 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="truncate text-[15px] font-semibold leading-[1.25] text-[var(--text)]">{heading}</h1>
          {sprint && (
            <span
              data-testid="sprint-state"
              className="rounded-full bg-[var(--brand-weak)] px-[9px] py-[2px] text-[11px] font-semibold text-[var(--brand)]"
            >
              {sprint.state}
            </span>
          )}
        </div>
        <div className="mt-[1px] text-[11px] text-[var(--text-3)]">
          <Link href="/sprints" className="hover:text-[var(--brand)] hover:underline">
            Sprints
          </Link>
          {" › "}
          {sprint ? `${sprint.name} · ${formatDateRange(sprint.start, sprint.end)}` : sprintId}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {controls}
        <Link href={sprintBoardHref(sprintId)} className={boardLinkClass}>
          Open board
        </Link>
      </div>
    </header>
  );
}

function FailedNotice({ failed }: { failed: FailedProject[] }) {
  if (failed.length === 0) return null;
  return (
    <div role="alert" className={alertClass}>
      {failed.map((project) => (
        <p key={project.id}>
          <span className="font-semibold">{project.name}</span> could not be read, so its beads are
          missing from this sprint and from the backlog: {project.error}
        </p>
      ))}
    </div>
  );
}

function Confirmation(props: {
  open: boolean;
  title: string;
  confirmLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children: React.ReactNode;
}) {
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && !props.busy && props.onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogTitle>{props.title}</DialogTitle>
        <DialogDescription render={<div />} className="flex flex-col gap-2">
          {props.children}
        </DialogDescription>
        <div className="flex justify-end gap-2">
          <button type="button" disabled={props.busy} onClick={props.onCancel} className={secondaryButton}>
            Cancel
          </button>
          <button
            type="button"
            disabled={props.busy}
            onClick={props.onConfirm}
            className={primaryButton}
            style={{ background: "var(--brand)" }}
          >
            {props.confirmLabel}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Start on a planned sprint, Close on an active one; each asks first, with the figures on screen. */
function RunControls({ sprint, members, failed }: { sprint: Sprint; members: AllBead[]; failed: FailedProject[] }) {
  const [asking, setAsking] = React.useState(false);
  const start = useStartSprint();
  const close = useCloseSprint();
  const action = sprint.state === "planned" ? start : close;
  const finished = members.filter((b) => b.status === "closed");
  const open = members.filter((b) => b.status !== "closed");

  async function confirm() {
    try {
      await action.mutateAsync(sprint.id);
    } catch (err) {
      toastError(err);
    }
    setAsking(false);
  }

  if (sprint.state === "planned") {
    return (
      <>
        <button
          type="button"
          disabled={members.length === 0}
          onClick={() => setAsking(true)}
          className={primaryButton}
          style={{ background: "var(--brand)" }}
        >
          Start sprint
        </button>
        <Confirmation
          open={asking}
          title="Start this sprint?"
          confirmLabel="Start"
          busy={start.isPending}
          onConfirm={confirm}
          onCancel={() => setAsking(false)}
        >
          <p>
            The plan freezes at {plural(members.length, "bead")} and {plural(pointsOfAll(members), "point")}.
          </p>
          {failed.map((project) => (
            <p key={project.id} className="text-destructive">
              <span className="font-semibold">{project.name}</span> could not be read, so its beads will not be part of
              the plan.
            </p>
          ))}
        </Confirmation>
      </>
    );
  }

  return (
    <>
      <button type="button" onClick={() => setAsking(true)} className={secondaryButton}>
        Close sprint
      </button>
      <Confirmation
        open={asking}
        title="Close this sprint?"
        confirmLabel="Close sprint"
        busy={close.isPending}
        onConfirm={confirm}
        onCancel={() => setAsking(false)}
      >
        <p>
          {finished.length} done ({plural(pointsOfAll(finished), "point")}).
        </p>
        <p>
          {open.length} not finished ({plural(pointsOfAll(open), "point")}): they leave the sprint and go back to the
          backlog.
        </p>
      </Confirmation>
    </>
  );
}

function SizeCell(props: {
  bead: AllBead;
  disabled: boolean;
  disabledReason?: string;
  onSelect: (size: Size) => void;
}) {
  const { bead, disabled, disabledReason, onSelect } = props;
  const size = sizeOf(bead.labels);
  const own = displayId(bead);
  const label = size ? formatPoints(SIZE_POINTS[size]) : "—";
  const ariaLabel = size ? `Size of ${own}: ${size} (${label})` : `Set size of ${own}`;
  const baseClass = size
    ? "inline-flex h-[24px] min-w-[44px] items-center justify-end rounded-[5px] border border-transparent px-[5px] font-mono text-[11.5px] whitespace-nowrap text-[var(--text-2)]"
    : "inline-flex h-[24px] min-w-[44px] items-center justify-center rounded-[5px] border border-dashed border-[var(--border-strong)] px-[5px] font-mono text-[11.5px] whitespace-nowrap text-[var(--text-3)]";

  if (disabled) {
    return (
      <button
        type="button"
        disabled
        data-testid="size-cell"
        data-unsized={size === null ? "true" : undefined}
        aria-label={ariaLabel}
        title={disabledReason}
        className={`${baseClass} cursor-not-allowed opacity-50`}
      >
        {label}
      </button>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        data-testid="size-cell"
        data-unsized={size === null ? "true" : undefined}
        aria-label={ariaLabel}
        title={size ? `Size ${size} — click to change` : "Set size"}
        className={`${baseClass} cursor-pointer hover:border-[var(--border-strong)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] focus:outline-none focus-visible:border-[var(--brand)]`}
      >
        {label}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[120px] min-w-0">
        {SIZES.map((s) => (
          <DropdownMenuItem
            key={s}
            data-testid={`size-option-${s}`}
            onClick={() => onSelect(s)}
            className={`flex items-center justify-between gap-2 font-mono text-[12px] ${
              size === s ? "bg-[var(--brand-weak)] font-semibold text-[var(--brand)]" : ""
            }`}
          >
            <span>{s}</span>
            <span className="text-[var(--text-2)]">{formatPoints(SIZE_POINTS[s])}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Message({ children }: { children: React.ReactNode }) {
  return <p className="text-[var(--text-3)]">{children}</p>;
}

function PlanningBody(props: {
  sprint: Sprint;
  beads: AllBead[];
  members: AllBead[];
  projects: ProjectSummary[];
  canEdit: boolean;
}) {
  const { sprint, beads, members, projects, canEdit } = props;
  const labels = useSprintLabels();
  const [chosen, setChosen] = React.useState<string[]>([]);
  const [search, setSearch] = React.useState("");

  const bdProjects = React.useMemo(
    () => new Set(projects.filter((p) => p.kind === "bd").map((p) => p.id)),
    [projects],
  );
  const poolTotal = React.useMemo(() => beads.filter(isOpenWork).length, [beads]);
  const backlog = React.useMemo(() => backlogOf(beads, chosen, search), [beads, chosen, search]);
  const groups = React.useMemo(() => groupMembersByProject(members), [members]);
  const committed = pointsOfAll(members);
  const done = pointsOfAll(members.filter((b) => b.status === "closed"));
  const unsized = members.filter((b) => sizeOf(b.labels) === null).length;

  const setSize = (bead: AllBead, size: Size) => {
    if (!canEdit || bdProjects.has(bead.project.id)) return;
    const edit = sizeEdit(bead.labels, size);
    if (edit) labels.edit(bead, edit);
  };

  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 py-[18px] pb-7 min-[900px]:px-8 min-[900px]:py-6 min-[900px]:pb-10">
      <div
        data-testid="planning-grid"
        className="grid grid-cols-1 items-start gap-7 min-[1100px]:grid-cols-[minmax(0,1fr)_372px]"
      >
        <section data-testid="backlog" aria-label="No sprint" className="flex min-w-0 flex-col gap-3">
          <div className="flex items-baseline gap-2">
            <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text)]">No sprint</h2>
            <span data-testid="pool-count" className="font-mono text-[12px] text-[var(--text-2)]">
              {backlog.length}
            </span>
          </div>
          <BacklogFilters
            projects={projects}
            chosen={chosen}
            onToggle={(id) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]))}
            search={search}
            onSearch={setSearch}
          />
          <div className="border-b border-border">
            {backlog.length === 0 ? (
              <div className="border-t border-border py-[14px] text-[var(--text-2)]">
                {poolTotal === 0 ? "No open beads outside a sprint." : "No beads match the current filter."}
              </div>
            ) : (
              <ul>
                {backlog.map((bead) => {
                  const own = displayId(bead);
                  const isBd = bdProjects.has(bead.project.id);
                  const busy = labels.pending.has(bead.id);
                  const disabled = !canEdit || isBd || busy;
                  const reason = isBd ? BD_NOTE : !canEdit ? "Read-only mode" : undefined;
                  return (
                    <li
                      key={bead.id}
                      data-testid="sprint-bead"
                      data-bead-id={bead.id}
                      className="grid grid-cols-[minmax(0,1fr)_auto_28px_48px_28px] items-center gap-3 border-t border-border py-[9px] sm:grid-cols-[minmax(0,1fr)_120px_28px_48px_28px]"
                    >
                      <div className="min-w-0 truncate">
                        <span className="mr-[10px] font-mono text-[11.5px] text-[var(--text-2)]">{own}</span>
                        <span className="font-medium text-[var(--text)]" title={bead.title}>
                          {bead.title}
                        </span>
                      </div>
                      <span
                        className="max-w-[90px] truncate text-[12px] text-[var(--text-2)] sm:max-w-none"
                        title={bead.project.name}
                      >
                        {bead.project.name}
                      </span>
                      <span
                        className={`font-mono text-[11.5px] ${
                          bead.priority === 0 ? "font-semibold text-[var(--alert)]" : "text-[var(--text-2)]"
                        }`}
                      >
                        P{bead.priority}
                      </span>
                      <div className="flex justify-end">
                        <SizeCell
                          bead={bead}
                          disabled={disabled}
                          disabledReason={reason}
                          onSelect={(s) => setSize(bead, s)}
                        />
                      </div>
                      <button
                        type="button"
                        disabled={disabled}
                        aria-label={`Add ${own} to ${sprint.name}`}
                        title={reason ?? `Add ${own} to ${sprint.name}`}
                        onClick={() => {
                          if (!disabled) labels.edit(bead, moveInEdit(bead.labels, sprint.id));
                        }}
                        className="flex h-[26px] w-[26px] items-center justify-center rounded-[7px] border border-[var(--border-strong)] bg-[var(--surface)] text-[14px] text-[var(--text)] hover:border-[var(--brand)] hover:text-[var(--brand)] disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        +
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        <aside
          data-testid="members"
          aria-label={sprint.name}
          className="flex flex-col gap-[14px] rounded-[10px] border border-border bg-[var(--surface)] px-[18px] py-4"
        >
          <div className="flex flex-wrap items-baseline gap-2">
            <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text)]">{sprint.name}</h2>
            <span className="text-[12.5px] text-[var(--text-2)]">{formatDateRange(sprint.start, sprint.end)}</span>
          </div>

          <CapacityBar
            committed={committed}
            capacity={sprint.capacity}
            done={sprint.state === "planned" ? null : done}
            planned={plannedPointsOf(sprint)}
          />

          {members.length === 0 ? (
            <p className="text-[13px] text-[var(--text-2)]">Sprint empty. Use + to add beads.</p>
          ) : (
            <div className="flex flex-col gap-[14px]">
              {groups.map((group) => (
                <div key={group.projectId} data-testid="member-group" data-project-id={group.projectId}>
                  <div className="flex items-baseline justify-between gap-2 pb-[5px] font-mono text-[11px] tracking-[0.04em] text-[var(--text-2)]">
                    <span className="truncate">{group.projectName}</span>
                    <span data-testid="group-points" className="shrink-0">
                      {formatPoints(group.points)}
                    </span>
                  </div>
                  <ul>
                    {group.beads.map((bead) => {
                      const own = displayId(bead);
                      const isDone = bead.status === "closed";
                      const isBd = bdProjects.has(bead.project.id);
                      const busy = labels.pending.has(bead.id);
                      const disabled = !canEdit || isBd || busy;
                      const reason = isBd ? BD_NOTE : !canEdit ? "Read-only mode" : undefined;
                      const size = sizeOf(bead.labels);
                      return (
                        <li
                          key={bead.id}
                          data-testid="sprint-bead"
                          data-bead-id={bead.id}
                          data-done={isDone ? "true" : undefined}
                          className="grid grid-cols-[minmax(0,1fr)_48px_20px] items-center gap-[10px] border-t border-border py-[7px]"
                        >
                          <span
                            title={`${own} — ${bead.title}`}
                            className={`truncate text-[13px] ${
                              isDone ? "text-[var(--text-3)] line-through" : "text-[var(--text)]"
                            }`}
                          >
                            {bead.title}
                          </span>
                          {isDone ? (
                            <span
                              data-testid="done-points"
                              className="text-right font-mono text-[11.5px] whitespace-nowrap text-[var(--text-3)]"
                            >
                              {size ? formatPoints(SIZE_POINTS[size]) : "—"}
                            </span>
                          ) : (
                            <div className="flex justify-end">
                              <SizeCell
                                bead={bead}
                                disabled={disabled}
                                disabledReason={reason}
                                onSelect={(s) => setSize(bead, s)}
                              />
                            </div>
                          )}
                          {isDone ? (
                            <span aria-hidden="true" />
                          ) : (
                            <button
                              type="button"
                              disabled={disabled}
                              aria-label={`Remove ${own} from ${sprint.name}`}
                              title={reason ?? `Remove ${own} from ${sprint.name}`}
                              onClick={() => {
                                if (!disabled) labels.edit(bead, moveOutEdit(sprint.id));
                              }}
                              className="flex h-[20px] w-[20px] items-center justify-center rounded border-0 bg-transparent p-0 text-[14px] text-[var(--text-3)] hover:text-[var(--alert)] disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              ×
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          )}

          {unsized > 0 && (
            <p data-testid="unsized-note" className="text-[12.5px] text-[var(--text-2)]">
              {unsized === 1
                ? "1 bead with no size does not count."
                : `${unsized} beads with no size do not count.`}
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}

function ClosingBody({ sprint, members, readOnly }: { sprint: Sprint; members: AllBead[]; readOnly: boolean }) {
  const groups = React.useMemo(() => groupMembersByProject(members), [members]);
  const committed = pointsOfAll(members);
  const done = pointsOfAll(members.filter((b) => b.status === "closed"));
  const unsized = members.filter((b) => sizeOf(b.labels) === null).length;

  return (
    <div className="mx-auto w-full max-w-[860px] p-[28px]">
      <section className="mb-6 flex flex-col gap-3 rounded-[10px] border border-border bg-[var(--surface)] px-[18px] py-4">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text)]">{sprint.name}</h2>
          <span className="text-[12.5px] text-[var(--text-2)]">{formatDateRange(sprint.start, sprint.end)}</span>
        </div>
        <CapacityBar
          committed={committed}
          capacity={sprint.capacity}
          done={done}
          planned={plannedPointsOf(sprint)}
          unsized={unsized}
        />
      </section>
      <ClosingAlert sprint={sprint} readOnly={readOnly} className="mb-6" />
      <section data-testid="members" className="flex flex-col gap-[14px]">
        <h2 className="font-mono text-[11px] uppercase tracking-[0.06em] text-[var(--text-2)]">
          Still in this sprint ({members.length})
        </h2>
        {members.length === 0 ? (
          <Message>No bead carries this sprint’s label.</Message>
        ) : (
          <div className="flex flex-col gap-[14px] rounded-[10px] border border-border bg-[var(--surface)] px-[18px] py-4">
            {groups.map((group) => (
              <div key={group.projectId} data-testid="member-group" data-project-id={group.projectId}>
                <div className="flex items-baseline justify-between gap-2 pb-[5px] font-mono text-[11px] tracking-[0.04em] text-[var(--text-2)]">
                  <span className="truncate">{group.projectName}</span>
                  <span data-testid="group-points" className="shrink-0">
                    {formatPoints(group.points)}
                  </span>
                </div>
                <ul>
                  {group.beads.map((bead) => {
                    const size = sizeOf(bead.labels);
                    const isDone = bead.status === "closed";
                    return (
                      <li
                        key={bead.id}
                        data-testid="sprint-bead"
                        data-bead-id={bead.id}
                        className="grid grid-cols-[minmax(0,1fr)_48px] items-center gap-[10px] border-t border-border py-[7px]"
                      >
                        <span
                          className={`truncate text-[13px] ${
                            isDone ? "text-[var(--text-3)] line-through" : "text-[var(--text)]"
                          }`}
                        >
                          {bead.title}
                        </span>
                        <span className="text-right font-mono text-[11.5px] whitespace-nowrap text-[var(--text-3)]">
                          {size ? formatPoints(SIZE_POINTS[size]) : "—"}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function ClosedBody({ sprint }: { sprint: Sprint }) {
  return (
    <div className="mx-auto w-full max-w-[860px] p-[28px]">
      <section className="mb-6 flex flex-wrap items-baseline gap-2 rounded-[10px] border border-border bg-[var(--surface)] px-[18px] py-4">
        <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text)]">{sprint.name}</h2>
        <span className="text-[12.5px] text-[var(--text-2)]">{formatDateRange(sprint.start, sprint.end)}</span>
      </section>
      {sprint.summary ? (
        <SprintSummaryView sprint={sprint} summary={sprint.summary} />
      ) : (
        <Message>Figures were not recorded when this sprint closed.</Message>
      )}
    </div>
  );
}

export function SprintDetail({ sprintId }: { sprintId: string }) {
  const hydrated = useHydrated();
  const viewer = useViewerMode();
  // Until hydration finishes and the mode is known the page behaves as read-only,
  // matching SSR even when the frame's banner already populated the cache.
  const readOnly = hydrated ? (viewer.data?.readOnly ?? true) : true;
  const sprintsQuery = useSprints();
  const beadsQuery = useAllBeads();
  useAllBeadsStream();
  const sprint = sprintsQuery.data?.sprints.find((s) => s.id === sprintId);
  const beads = React.useMemo<AllBead[]>(() => beadsQuery.data?.beads ?? [], [beadsQuery.data]);
  const failed = beadsQuery.data?.meta.failed ?? [];
  const projects = beadsQuery.data?.meta.projects ?? [];
  const canEdit = !readOnly && (sprint?.state === "planned" || sprint?.state === "active");
  const members = React.useMemo(
    () => (sprint ? membersOf(beads, sprint.id) : []),
    [beads, sprint],
  );

  let content: React.ReactNode;
  if (sprintsQuery.error) {
    content = (
      <div className="mx-auto w-full max-w-[860px] p-[28px]">
        <p role="alert" className="text-destructive">
          Couldn’t read the sprints: {(sprintsQuery.error as Error).message}
        </p>
      </div>
    );
  } else if (!sprintsQuery.data) {
    content = (
      <div className="mx-auto w-full max-w-[860px] p-[28px]">
        <Message>Loading sprint…</Message>
      </div>
    );
  } else if (!sprint) {
    content = (
      <div className="mx-auto w-full max-w-[860px] p-[28px]">
        <div className="flex flex-col items-start gap-3">
          <p>No sprint starts on {sprintId}.</p>
          <Link href="/sprints" className="text-[13px] font-medium text-[var(--brand)]">
            Back to sprints
          </Link>
        </div>
      </div>
    );
  } else if (sprint.state === "closed") {
    content = <ClosedBody sprint={sprint} />;
  } else if (beadsQuery.data) {
    content =
      sprint.state === "closing" ? (
        <ClosingBody sprint={sprint} members={members} readOnly={readOnly} />
      ) : (
        <PlanningBody sprint={sprint} beads={beads} members={members} projects={projects} canEdit={canEdit} />
      );
  } else if (beadsQuery.error) {
    content = (
      <div className="mx-auto w-full max-w-[860px] p-[28px]">
        <section className="mb-6 flex flex-wrap items-baseline gap-2 rounded-[10px] border border-border bg-[var(--surface)] px-[18px] py-4">
          <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text)]">{sprint.name}</h2>
          <span className="text-[12.5px] text-[var(--text-2)]">{formatDateRange(sprint.start, sprint.end)}</span>
        </section>
        <p role="alert" className="text-destructive">
          Couldn’t read the beads, so neither the sprint’s beads nor the backlog can be shown.
        </p>
      </div>
    );
  } else {
    content = (
      <div className="mx-auto w-full max-w-[860px] p-[28px]">
        <Message>Loading beads…</Message>
      </div>
    );
  }

  const runControls =
    sprint && canEdit && beadsQuery.data ? <RunControls sprint={sprint} members={members} failed={failed} /> : null;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-background text-foreground text-sm">
      <ToolbarStrip sprintId={sprintId} sprint={sprint} controls={runControls} />
      <FailedNotice failed={failed} />
      {!beadsQuery.data && beadsQuery.error && (
        <div role="alert" className={alertClass}>
          Couldn’t read the beads: {(beadsQuery.error as Error).message}
        </div>
      )}
      <main className="min-h-0 flex-1 overflow-y-auto">{content}</main>
    </div>
  );
}
