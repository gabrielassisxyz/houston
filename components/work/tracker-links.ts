// The Histórias panel's "Relacionados" cell: what `GET /api/links?ids=`
// answers for one story, worded as the cell shows it. No React here, so the
// wording can be read on its own.
import { WORK_DASH } from "@/lib/work-status";

export type TrackerLinkResult =
  | { ok: true; epic: { id: string; title: string } | null; epics: number; beads: number; notes: number | null }
  | { ok: false; reason: string };

export type TrackerLinksUnreadable = { id: string; name: string; error: string };

export type TrackerLinksAnswer = {
  results: Record<string, TrackerLinkResult>;
  unreadable: TrackerLinksUnreadable[];
};

/** The route takes at most this many identifiers in one request. */
export const TRACKER_LINKS_CHUNK = 50;

export type RelatedCell =
  | { state: "loading"; text: string; tooltip: string }
  | { state: "found" | "none"; text: string; tooltip: string | null };

const LOADING: RelatedCell = { state: "loading", text: "…", tooltip: "Carregando os relacionados…" };

/** The story numbers to ask about: trimmed, blanks dropped, repeats removed in first-seen order. */
export function trackerLinkIds(numbers: readonly string[]): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const raw of numbers) {
    const id = raw.trim();
    if (id === "" || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/** Consecutive runs of at most `size` identifiers, one request each. */
export function chunkTrackerLinkIds(ids: readonly string[], size: number = TRACKER_LINKS_CHUNK): string[][] {
  const chunks: string[][] = [];
  for (let at = 0; at < ids.length; at += size) chunks.push(ids.slice(at, at + size));
  return chunks;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function unreadableReason(unreadable: readonly TrackerLinksUnreadable[]): string {
  const named = unreadable.map((project) => `${project.name} (${project.error})`).join("; ");
  return `${unreadable.length === 1 ? "Projeto ilegível" : "Projetos ilegíveis"}: ${named}`;
}

/**
 * The cell for one story: "Épico EPIC-12 · 3 beads · 2 notas", the epic left
 * out when there is none and "+N" after it when the beads sit under more than
 * one, the notes left out when the notes service gave no count. Nothing found
 * is a dash; a failed identifier, or nothing found while a project could not
 * be read, is a dash with the reason as its tooltip.
 */
export function describeRelatedCell(
  result: TrackerLinkResult | undefined,
  unreadable: readonly TrackerLinksUnreadable[],
): RelatedCell {
  if (result !== undefined && !result.ok) return { state: "none", text: WORK_DASH, tooltip: result.reason };
  if (result === undefined || (result.beads === 0 && (result.notes ?? 0) === 0)) {
    return { state: "none", text: WORK_DASH, tooltip: unreadable.length > 0 ? unreadableReason(unreadable) : null };
  }
  const parts: string[] = [];
  if (result.epic !== null) {
    const more = result.epics > 1 ? ` +${result.epics - 1}` : "";
    parts.push(`Épico ${result.epic.id}${more}`);
  }
  parts.push(plural(result.beads, "bead", "beads"));
  if (result.notes !== null) parts.push(plural(result.notes, "nota", "notas"));
  return { state: "found", text: parts.join(" · "), tooltip: null };
}

/** The cell while its request is in flight. */
export function loadingRelatedCell(): RelatedCell {
  return LOADING;
}

/** Every story of a request that failed as a whole reads as failed, with why. */
export function failedRelatedCell(reason: string): RelatedCell {
  return { state: "none", text: WORK_DASH, tooltip: reason };
}
