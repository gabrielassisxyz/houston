"use client";
import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { Icon } from "@/components/icons";
import { MultiSelectFilter, type FilterOption } from "@/components/multi-select-filter";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { isOpenWork } from "@/components/sprints/sprint-backlog";
import { allBeadsKey } from "@/hooks/use-all-beads";
import { sprintsKey } from "@/hooks/use-sprints";
import { ALL_PROJECT_ID, type AllBead, type FailedProject } from "@/lib/aggregate";
import { api } from "@/lib/api-client";
import { typeLabel, statusLabel, prioLabel } from "@/lib/beads-view";
import { BEAD_TYPES, BEAD_STATUSES } from "@/lib/schema";
import {
  type Filters,
  NO_SPRINT,
  emptyFilters,
  toggleStr,
  toggleNum,
} from "@/lib/filters";
import {
  formatShortDate,
  formatSprintPoints,
  sprintPointsOf,
  type Sprint,
} from "@/lib/sprint-model";
import { sprintsApi } from "@/lib/sprints-client";

export interface SprintFacetData {
  sprints: Sprint[];
  allBeads: AllBead[];
  failed: FailedProject[];
  sprintsReady: boolean;
  sprintsError: boolean;
  beadsReady: boolean;
  beadsError: boolean;
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
}

const isRunningSprint = (s: Sprint) => s.state === "active" || s.state === "closing";

/**
 * Loads the sprint list and every project's beads for the sprint menu and toolbar subtitle.
 * On `/all` the page already holds every project's beads under `allBeadsKey`, so only the
 * sprints list is asked for when needed. On a single project page neither is asked for on
 * mount: both wait until the menu opens or a sprint is chosen.
 */
export function useSprintFacetData(sprintId: string | null, projectId: string): SprintFacetData {
  const [menuOpen, setMenuOpen] = React.useState(false);
  const isRealSprint = sprintId !== null && sprintId !== NO_SPRINT;
  const needData = menuOpen || isRealSprint;

  const sprintsQuery = useQuery({
    queryKey: sprintsKey,
    queryFn: sprintsApi.list,
    enabled: needData,
  });

  const allBeadsQuery = useQuery({
    queryKey: allBeadsKey,
    queryFn: () => api.allBeads(),
    enabled: needData && projectId !== ALL_PROJECT_ID,
  });

  const sprints = React.useMemo(() => sprintsQuery.data?.sprints ?? [], [sprintsQuery.data]);
  const allBeads = React.useMemo(() => allBeadsQuery.data?.beads ?? [], [allBeadsQuery.data]);
  const failed = React.useMemo(() => allBeadsQuery.data?.meta.failed ?? [], [allBeadsQuery.data]);

  return {
    sprints,
    allBeads,
    failed,
    sprintsReady: sprintsQuery.data !== undefined,
    sprintsError: sprintsQuery.isError && !sprintsQuery.data,
    beadsReady: allBeadsQuery.data !== undefined,
    beadsError: allBeadsQuery.isError && !allBeadsQuery.data,
    menuOpen,
    setMenuOpen,
  };
}

/** Toolbar subtitle when a sprint (or "No sprint") is active on Board or List. */
export function formatSprintSubtitle(
  visibleCount: number,
  sprintId: string,
  data: SprintFacetData,
): string {
  const countText = `${visibleCount} beads`;
  if (sprintId === NO_SPRINT) return `${countText} · no sprint`;
  if (data.sprintsError) return `${countText} · sprint:${sprintId}`;
  if (!data.sprintsReady) return `${countText} · …`;
  const sprint = data.sprints.find((s) => s.id === sprintId);
  if (!sprint) return `${countText} · sprint:${sprintId}`;
  if (sprint.state === "closed") {
    return `${countText} · closed · ${formatSprintPoints(sprint, null, false)}`;
  }
  const datePart =
    sprint.state === "planned"
      ? `starts ${formatShortDate(sprint.start)}`
      : `ends ${formatShortDate(sprint.end)}`;
  const pts = data.beadsError
    ? "–"
    : formatSprintPoints(
        sprint,
        data.beadsReady ? sprintPointsOf(sprint.id, data.allBeads) : null,
        data.failed.length > 0,
      );
  return `${countText} · ${datePart} · ${pts}`;
}

function SprintMenu({
  selected,
  onSelect,
  data,
}: {
  selected: string | null;
  onSelect: (sprint: string | null) => void;
  data: SprintFacetData;
}) {
  const { sprints, allBeads, failed, sprintsReady, sprintsError, beadsReady, beadsError, setMenuOpen } =
    data;
  const partial = failed.length > 0;

  const running = React.useMemo(
    () => sprints.filter(isRunningSprint).sort((a, b) => a.start.localeCompare(b.start)),
    [sprints],
  );
  const planned = React.useMemo(
    () => sprints.filter((s) => s.state === "planned").sort((a, b) => a.start.localeCompare(b.start)),
    [sprints],
  );
  const selectedSprint = React.useMemo(
    () => (selected && selected !== NO_SPRINT ? sprints.find((s) => s.id === selected) ?? null : null),
    [sprints, selected],
  );
  const selectedClosed = selectedSprint?.state === "closed" ? selectedSprint : null;
  const unknownSelected =
    selected !== null && selected !== NO_SPRINT && sprintsReady && selectedSprint === null ? selected : null;

  const poolCount = React.useMemo(
    () => (beadsReady ? allBeads.filter(isOpenWork).length : null),
    [beadsReady, allBeads],
  );

  const planTarget =
    selectedSprint && selectedSprint.state !== "closed"
      ? selectedSprint
      : running.find((s) => s.state === "active") ?? planned[0] ?? null;

  const active = selected !== null;
  const triggerLabel =
    selected === null
      ? "Sprint"
      : selected === NO_SPRINT
        ? "No sprint"
        : (selectedSprint?.name ?? selected);

  const pointsTextFor = (sprint: Sprint): string => {
    if (sprint.state === "closed") return formatSprintPoints(sprint, null, false);
    if (beadsError) return "–";
    return formatSprintPoints(sprint, beadsReady ? sprintPointsOf(sprint.id, allBeads) : null, partial);
  };

  const poolMeta = beadsError
    ? "–"
    : poolCount === null
      ? "…"
      : partial
        ? `${poolCount}+`
        : String(poolCount);

  return (
    <DropdownMenu onOpenChange={setMenuOpen}>
      <DropdownMenuTrigger
        data-testid="sprint-menu-trigger"
        className="flex h-9 items-center gap-[6px] rounded-[9px] border px-[11px] text-[12.5px] font-medium focus:outline-none"
        style={{
          borderColor: active ? "var(--brand)" : "var(--border)",
          background: active ? "var(--brand-weak)" : "var(--surface-2)",
          color: active ? "var(--brand)" : "var(--text-2)",
        }}
      >
        <span className="max-w-[160px] truncate">{triggerLabel}</span>
        <Icon name="chevron" size={13} className="opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent data-testid="sprint-menu" className="w-[310px] p-1.5">
        <DropdownMenuItem
          data-sprint-value="any"
          onClick={() => onSelect(null)}
          className="flex items-center gap-2 px-2 py-1.5 text-[13px]"
        >
          <span className={`flex-1 truncate ${selected === null ? "font-semibold" : ""}`}>Any sprint</span>
          {selected === null && <Check size={14} aria-hidden="true" className="shrink-0 text-[var(--brand)]" />}
        </DropdownMenuItem>

        {sprintsError ? (
          <div className="px-2 py-1.5 text-[12px] text-destructive">Couldn’t read sprints</div>
        ) : !sprintsReady ? (
          <div className="px-2 py-1.5 text-[12px] text-[var(--text-3)]">Loading sprints…</div>
        ) : (
          <>
            {running.map((s) => (
              <DropdownMenuItem
                key={s.id}
                data-sprint-value={s.id}
                onClick={() => onSelect(s.id)}
                className="flex items-baseline gap-2 px-2 py-1.5 text-[13px]"
              >
                <span className="min-w-0 flex-1 truncate">
                  <span className={selected === s.id ? "font-semibold" : ""}>{s.name}</span>
                  <span className="text-[11.5px] text-[var(--text-3)]">
                    {" "}
                    · ends {formatShortDate(s.end)}
                  </span>
                </span>
                <span className="shrink-0 whitespace-nowrap font-mono text-[11.5px] tabular-nums text-[var(--text-2)]">
                  {pointsTextFor(s)}
                </span>
                {selected === s.id && (
                  <Check size={14} aria-hidden="true" className="shrink-0 self-center text-[var(--brand)]" />
                )}
              </DropdownMenuItem>
            ))}

            {planned.map((s) => (
              <DropdownMenuItem
                key={s.id}
                data-sprint-value={s.id}
                onClick={() => onSelect(s.id)}
                className="flex items-baseline gap-2 px-2 py-1.5 text-[13px]"
              >
                <span className="min-w-0 flex-1 truncate">
                  <span className={selected === s.id ? "font-semibold" : ""}>{s.name}</span>
                  <span className="text-[11.5px] text-[var(--text-3)]">
                    {" "}
                    · starts {formatShortDate(s.start)}
                  </span>
                </span>
                <span className="shrink-0 whitespace-nowrap font-mono text-[11.5px] tabular-nums text-[var(--text-2)]">
                  {pointsTextFor(s)}
                </span>
                {selected === s.id && (
                  <Check size={14} aria-hidden="true" className="shrink-0 self-center text-[var(--brand)]" />
                )}
              </DropdownMenuItem>
            ))}

            {selectedClosed && (
              <DropdownMenuItem
                key={selectedClosed.id}
                data-sprint-value={selectedClosed.id}
                onClick={() => onSelect(selectedClosed.id)}
                className="flex items-baseline gap-2 px-2 py-1.5 text-[13px]"
              >
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-semibold">{selectedClosed.name}</span>
                  <span className="text-[11.5px] text-[var(--text-3)]">
                    {" "}
                    · closed {formatShortDate(selectedClosed.end)}
                  </span>
                </span>
                <span className="shrink-0 whitespace-nowrap font-mono text-[11.5px] tabular-nums text-[var(--text-2)]">
                  {pointsTextFor(selectedClosed)}
                </span>
                <Check size={14} aria-hidden="true" className="shrink-0 self-center text-[var(--brand)]" />
              </DropdownMenuItem>
            )}

            {unknownSelected && (
              <DropdownMenuItem
                data-sprint-value={unknownSelected}
                onClick={() => onSelect(unknownSelected)}
                className="flex items-baseline gap-2 px-2 py-1.5 text-[13px]"
              >
                <span className="min-w-0 flex-1 truncate font-semibold">{unknownSelected}</span>
                <span className="shrink-0 whitespace-nowrap font-mono text-[11.5px] text-[var(--text-3)]">
                  unknown
                </span>
                <Check size={14} aria-hidden="true" className="shrink-0 self-center text-[var(--brand)]" />
              </DropdownMenuItem>
            )}
          </>
        )}

        <DropdownMenuItem
          data-sprint-value={NO_SPRINT}
          onClick={() => onSelect(NO_SPRINT)}
          className="flex items-baseline gap-2 px-2 py-1.5 text-[13px]"
        >
          <span className={`flex-1 truncate ${selected === NO_SPRINT ? "font-semibold" : ""}`}>
            No sprint
          </span>
          <span className="shrink-0 whitespace-nowrap font-mono text-[11.5px] tabular-nums text-[var(--text-2)]">
            {poolMeta}
          </span>
          {selected === NO_SPRINT && (
            <Check size={14} aria-hidden="true" className="shrink-0 self-center text-[var(--brand)]" />
          )}
        </DropdownMenuItem>

        <DropdownMenuSeparator />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-2 py-1 text-[12.5px]">
          {planTarget && (
            <Link
              href={`/sprints/${encodeURIComponent(planTarget.id)}`}
              className="text-[var(--text-2)] hover:text-[var(--brand)]"
            >
              Plan {planTarget.name}
            </Link>
          )}
          <Link
            href="/sprints"
            className="text-[var(--text-2)] hover:text-[var(--brand)]"
          >
            Manage sprints →
          </Link>
        </div>

        {partial && (
          <>
            <DropdownMenuSeparator />
            <div
              data-testid="sprint-menu-failed-notice"
              className="px-2 py-1 text-[11px] text-[var(--alert)]"
            >
              {failed.length} {failed.length === 1 ? "project" : "projects"} not read: figures are a minimum
            </div>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Search + sprint + multi-select facet filters, shared by the Board and List views so
 * both expose the same controls (sprint, project, status, type, priority, labels,
 * assignee, origin) + archived.
 */
export function FilterBar({
  filters,
  onChange,
  onSelectSprint,
  sprintData,
  labelOptions,
  assigneeOptions,
  projectOptions,
  showArchived,
  onShowArchived,
  onClearAllAction,
}: {
  filters: Filters;
  onChange: (f: Filters) => void;
  onSelectSprint: (sprint: string | null) => void;
  sprintData: SprintFacetData;
  labelOptions: FilterOption[];
  assigneeOptions: FilterOption[];
  projectOptions: FilterOption[];
  showArchived: boolean;
  onShowArchived: (v: boolean) => void;
  onClearAllAction?: () => void;
}) {
  const set = (patch: Partial<Filters>) => onChange({ ...filters, ...patch });

  // Count active filters (each non-empty facet + sprint + a non-empty search + archived)
  // so we can offer a one-click reset (bead 3it).
  const active =
    (filters.sprint ? 1 : 0) +
    (filters.status.length ? 1 : 0) +
    (filters.type.length ? 1 : 0) +
    (filters.priority.length ? 1 : 0) +
    (filters.origin.length ? 1 : 0) +
    (filters.labels.length ? 1 : 0) +
    (filters.assignee.length ? 1 : 0) +
    (filters.projects.length ? 1 : 0) +
    (filters.search.trim() ? 1 : 0) +
    (showArchived ? 1 : 0);
  const clearAll = () => {
    if (onClearAllAction) {
      onClearAllAction();
      return;
    }
    onChange(emptyFilters);
    onShowArchived(false);
  };

  return (
    <>
      <div className="relative h-9 min-w-9 max-w-[280px] flex-1">
        <label className="absolute inset-y-0 left-0 z-10 flex w-full cursor-text items-center gap-[7px] overflow-hidden rounded-[9px] border border-border bg-[var(--surface-2)] px-[11px] transition-[width] duration-150 focus-within:z-30 focus-within:w-[280px] focus-within:shadow-lg">
          <Icon
            name="search"
            size={15}
            className={`flex-shrink-0 ${filters.search.trim() ? "text-[var(--brand)]" : "text-[var(--text-3)]"}`}
          />
          <input
            data-search
            value={filters.search}
            onChange={(e) => set({ search: e.target.value })}
            placeholder="Search beads…  (/)"
            className="w-full min-w-0 border-none bg-transparent text-[13px] text-[var(--text)] outline-none"
          />
        </label>
      </div>

      <div className="flex items-center gap-[7px]">
        <SprintMenu
          selected={filters.sprint}
          onSelect={onSelectSprint}
          data={sprintData}
        />
        {projectOptions.length > 0 && (
          <MultiSelectFilter
            label="Project"
            options={projectOptions}
            selected={filters.projects}
            onToggle={(v) => set({ projects: toggleStr(filters.projects, v) })}
            onClear={() => set({ projects: [] })}
          />
        )}
        <MultiSelectFilter
          label="Status"
          options={BEAD_STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))}
          selected={filters.status}
          onToggle={(v) => set({ status: toggleStr(filters.status, v) })}
          onClear={() => set({ status: [] })}
        />
        <MultiSelectFilter
          label="Type"
          options={BEAD_TYPES.filter((t) => t !== "epic").map((t) => ({ value: t, label: typeLabel(t) }))}
          selected={filters.type}
          onToggle={(v) => set({ type: toggleStr(filters.type, v) })}
          onClear={() => set({ type: [] })}
        />
        <MultiSelectFilter
          label="Priority"
          options={[0, 1, 2, 3, 4].map((p) => ({ value: String(p), label: prioLabel(p) }))}
          selected={filters.priority.map(String)}
          onToggle={(v) => set({ priority: toggleNum(filters.priority, Number(v)) })}
          onClear={() => set({ priority: [] })}
        />
        {labelOptions.length > 0 && (
          <MultiSelectFilter
            label="Labels"
            options={labelOptions}
            selected={filters.labels}
            onToggle={(v) => set({ labels: toggleStr(filters.labels, v) })}
            onClear={() => set({ labels: [] })}
          />
        )}
        {assigneeOptions.length > 0 && (
          <MultiSelectFilter
            label="Assignee"
            options={assigneeOptions}
            selected={filters.assignee}
            onToggle={(v) => set({ assignee: toggleStr(filters.assignee, v) })}
            onClear={() => set({ assignee: [] })}
          />
        )}
        <MultiSelectFilter
          label="Origin"
          options={[
            { value: "human", label: "Human" },
            { value: "agent", label: "Agent" },
          ]}
          selected={filters.origin}
          onToggle={(v) => set({ origin: toggleStr(filters.origin, v) })}
          onClear={() => set({ origin: [] })}
        />
        <button
          onClick={() => onShowArchived(!showArchived)}
          title="Toggle archived"
          className="flex h-9 items-center gap-[6px] rounded-[9px] px-[11px] text-[12.5px] font-medium"
          style={{
            border: `1px solid ${showArchived ? "var(--brand)" : "var(--border)"}`,
            background: showArchived ? "var(--brand-weak)" : "var(--surface-2)",
            color: showArchived ? "var(--brand)" : "var(--text-2)",
          }}
        >
          <Icon name="archive" size={14} />
          <span>Archived</span>
        </button>
        {active > 0 && (
          <button
            onClick={clearAll}
            title="Clear all filters"
            className="flex h-9 items-center gap-[6px] rounded-[9px] border border-border bg-[var(--surface-2)] px-[11px] text-[12.5px] font-medium text-[var(--text-2)] hover:bg-[var(--surface-3)]"
          >
            <Icon name="x" size={14} />
            <span>Clear · {active}</span>
          </button>
        )}
      </div>
    </>
  );
}
