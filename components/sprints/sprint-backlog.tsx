"use client";
import type { AllBead } from "@/lib/aggregate";
import { displayId } from "@/lib/aggregate";
import { sprintIdsOf } from "@/lib/sprint-model";

/** The work a sprint can still take: open, not archived, not an epic, and in no sprint. */
export function isOpenWork(bead: AllBead): boolean {
  return (
    bead.status !== "closed" &&
    !bead.labels.includes("archived") &&
    bead.issue_type !== "epic" &&
    sprintIdsOf(bead.labels).length === 0
  );
}

export const newestFirst = (a: AllBead, b: AllBead) =>
  a.priority - b.priority || (b.updated_at ?? "").localeCompare(a.updated_at ?? "");

/** No project chosen means every project; the search reads title, bead id and project. */
export function matchesBacklogFilters(bead: AllBead, projects: string[], search: string): boolean {
  const needle = search.trim().toLowerCase();
  if (projects.length > 0 && !projects.includes(bead.project.id)) return false;
  return (
    !needle ||
    bead.title.toLowerCase().includes(needle) ||
    displayId(bead).toLowerCase().includes(needle) ||
    bead.project.name.toLowerCase().includes(needle) ||
    bead.project.id.toLowerCase().includes(needle)
  );
}

export function backlogOf(beads: AllBead[], projects: string[], search: string): AllBead[] {
  return beads
    .filter(isOpenWork)
    .filter((b) => matchesBacklogFilters(b, projects, search))
    .sort(newestFirst);
}

export function BacklogFilters(props: {
  projects: { id: string; name: string }[];
  chosen: string[];
  onToggle: (id: string) => void;
  search: string;
  onSearch: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <input
        type="search"
        value={props.search}
        onChange={(e) => props.onSearch(e.target.value)}
        placeholder="Title, id or project…"
        aria-label="Search the backlog"
        className="w-full rounded-[7px] border border-[var(--border-strong)] bg-[var(--surface)] px-[10px] py-[7px] text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-3)] focus:border-[var(--brand)]"
      />
      {props.projects.length > 0 && (
        <div data-testid="backlog-project-filters" className="flex flex-wrap items-center gap-[6px]">
          {props.projects.map((p) => {
            const active = props.chosen.includes(p.id);
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={active}
                onClick={() => props.onToggle(p.id)}
                className={`h-[28px] rounded-[7px] border px-[10px] text-[12px] font-medium transition-colors ${
                  active
                    ? "border-[var(--brand)] bg-[var(--brand-weak)] text-[var(--brand)]"
                    : "border-border bg-[var(--surface)] text-[var(--text-2)] hover:border-[var(--border-strong)] hover:text-[var(--text)]"
                }`}
              >
                {p.name}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
