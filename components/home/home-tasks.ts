import type { AllBead } from "@/lib/aggregate";
import { isBlocked, makeIndex } from "@/lib/beads-view";
import { BOARD_COLUMNS, sortBoardCards } from "@/lib/board-columns";

const READY_COLUMN = BOARD_COLUMNS.find((column) => column.id === "ready")!;
const IN_PROGRESS_COLUMN = BOARD_COLUMNS.find((column) => column.id === "in_progress")!;

export interface HomeTasksSelection {
  inProgress: AllBead[];
  nextReady: AllBead | null;
}

/**
 * Select the rows of Início's "Tarefas" block across every project using the
 * board's own column and visibility rules: non-epic, non-archived beads in
 * `in_progress` or `hooked`, plus the first card of the Ready column in the
 * board's priority order.
 */
export function selectHomeTasks(beads: readonly AllBead[]): HomeTasksSelection {
  const all = [...beads];
  const index = makeIndex(all);
  const visible = all.filter(
    (bead) => bead.issue_type !== "epic" && !(bead.labels ?? []).includes("archived"),
  );
  const inProgress = sortBoardCards(
    visible.filter((bead) => IN_PROGRESS_COLUMN.test(bead, isBlocked(bead, index))),
    "priority",
  ) as AllBead[];
  const ready = sortBoardCards(
    visible.filter((bead) => READY_COLUMN.test(bead, isBlocked(bead, index))),
    "priority",
  ) as AllBead[];
  return {
    inProgress,
    nextReady: ready[0] ?? null,
  };
}

/** Target URL on the all-projects board for a namespaced bead id. */
export function homeBeadHref(namespacedId: string): string {
  return `/all?bead=${encodeURIComponent(namespacedId)}`;
}

/** Notice shown when one or more projects failed to load in `/api/all/beads`. */
export function incompleteProjectsMessage(failedCount: number): string {
  return `${failedCount} projeto(s) não lido(s): a lista pode estar incompleta`;
}
