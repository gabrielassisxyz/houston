import { NextResponse } from "next/server";
import { listProjects } from "@/lib/config";
import { readProjects } from "@/lib/all-projects";
import { makeIndex, parentOf } from "@/lib/beads-view";
import { NOTES_BATCH_SIZE } from "@/lib/chain";
import { fetchNotesRefs } from "@/lib/notes-service";
import type { Bead } from "@/lib/schema";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

const MAX_IDS = 50;
const MAX_ID_LENGTH = 128;

type LinkEpic = { id: string; title: string };

type LinkResult =
  | { ok: true; epic: LinkEpic | null; epics: number; beads: number; notes: number | null }
  | { ok: false; reason: string };

/** What one valid identifier gathers while the projects are walked. */
type Tally = { beads: number; epics: Map<string, LinkEpic> };

function badRequest(error: string) {
  return NextResponse.json({ error, code: "invalid_input" }, { status: 400, headers });
}

/** Every `ids` value trimmed, blanks dropped, repeats removed in first-seen order. */
function requestedIds(params: URLSearchParams): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const raw of params.getAll("ids")) {
    const id = raw.trim();
    if (id === "" || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

// The single route's rule for a reference, applied to one identifier of the
// batch: a bad one fails alone instead of failing the whole request.
function invalidReason(id: string): string | null {
  if (id.length > MAX_ID_LENGTH) return `Invalid identifier: longer than ${MAX_ID_LENGTH} characters`;
  if (/[\u0000-\u001f]/.test(id)) return "Invalid identifier: holds an ASCII control character";
  return null;
}

// The epic a matching bead belongs to: the bead itself when it is an epic,
// which is how a story is usually tied to its beads, otherwise the nearest
// epic above it, walked over the parent-child edge as the chain walks it.
function epicOf(bead: Bead, index: Map<string, Bead>): Bead | null {
  if (bead.issue_type === "epic") return bead;
  const visited = new Set<string>([bead.id]);
  let current = parentOf(bead, index);
  while (current !== null && !visited.has(current.id)) {
    if (current.issue_type === "epic") return current;
    visited.add(current.id);
    current = parentOf(current, index);
  }
  return null;
}

/**
 * The direct notes citing each identifier, counted by note, or null for all of
 * them when the service is not configured or gave nothing usable. One refs
 * call per batch of 200 for the union of the identifiers, with `hop: 0`: a
 * note reached through another note cannot be attributed to one identifier.
 */
async function countNotes(req: Request, ids: readonly string[]): Promise<Map<string, number> | null> {
  const byLower = new Map<string, Set<string>>();
  const union: string[] = [];
  for (const id of ids) {
    const lower = id.toLowerCase();
    if (!byLower.has(lower)) {
      byLower.set(lower, new Set());
      union.push(id);
    }
  }
  if (union.length === 0) return new Map();
  for (let at = 0; at < union.length; at += NOTES_BATCH_SIZE) {
    const result = await fetchNotesRefs(req, { ids: union.slice(at, at + NOTES_BATCH_SIZE), hop: 0 });
    if (!result.ok) return null;
    // The service matches without regard to case and answers the note's own
    // spelling of each reference it matched.
    for (const note of result.answer.notes) {
      for (const ref of note.matchedRefs) byLower.get(ref.toLowerCase())?.add(note.id);
    }
  }
  const counts = new Map<string, number>();
  for (const id of ids) counts.set(id, byLower.get(id.toLowerCase())?.size ?? 0);
  return counts;
}

/**
 * The epic, bead count and note count of 1 to 50 identifiers in one request,
 * for a list that would otherwise ask the single links route once per row.
 * The projects are read once and the notes service is asked once for the
 * union; the snapshot is not read and no bead's full chain is resolved.
 */
export async function GET(req: Request) {
  const ids = requestedIds(new URL(req.url).searchParams);
  if (ids.length === 0) return badRequest("No identifier: pass 1 to 50 as repeated ids parameters");
  if (ids.length > MAX_IDS) return badRequest(`Too many identifiers: at most ${MAX_IDS} once repeats are removed`);

  const failures = new Map<string, string>();
  const tallies = new Map<string, Tally>();
  for (const id of ids) {
    const reason = invalidReason(id);
    if (reason !== null) failures.set(id, reason);
    else tallies.set(id, { beads: 0, epics: new Map() });
  }
  const valid = [...tallies.keys()];
  // The notes service splits its `ids` list on commas, so an identifier that
  // holds one is never sent and its notes stay unknown.
  const askable = valid.filter((id) => !id.includes(","));

  const [{ reads, failed }, notes] = await Promise.all([
    readProjects(listProjects()),
    countNotes(req, askable),
  ]);

  // Bead ids and references are compared trimmed and without regard to case,
  // as the single route compares them, so one needle can stand for several
  // spellings the caller sent.
  const byNeedle = new Map<string, Tally[]>();
  for (const [id, tally] of tallies) {
    const needle = id.toLowerCase();
    byNeedle.set(needle, [...(byNeedle.get(needle) ?? []), tally]);
  }
  for (const { project, beads } of reads) {
    let index: Map<string, Bead> | null = null;
    for (const bead of beads) {
      const sameId = bead.id.trim().toLowerCase();
      const ref = typeof bead.external_ref === "string" ? bead.external_ref.trim().toLowerCase() : "";
      // A bead whose id names one identifier and whose reference names
      // another counts for both, once each.
      const matched = new Set([...(byNeedle.get(sameId) ?? []), ...((ref !== "" && byNeedle.get(ref)) || [])]);
      if (matched.size === 0) continue;
      index ??= makeIndex(beads);
      const epic = epicOf(bead, index);
      for (const tally of matched) {
        tally.beads += 1;
        if (epic !== null) {
          const key = `${project.id}\u0000${epic.id}`;
          if (!tally.epics.has(key)) tally.epics.set(key, { id: epic.id, title: epic.title });
        }
      }
    }
  }

  const results = Object.fromEntries(
    ids.map((id): [string, LinkResult] => {
      const reason = failures.get(id);
      if (reason !== undefined) return [id, { ok: false, reason }];
      const tally = tallies.get(id) as Tally;
      const [first] = tally.epics.values();
      return [
        id,
        {
          ok: true,
          epic: first ?? null,
          epics: tally.epics.size,
          beads: tally.beads,
          notes: notes === null || id.includes(",") ? null : (notes.get(id) ?? 0),
        },
      ];
    }),
  );
  const unreadable = failed.map(({ id, name, error }) => ({ id, name, error }));
  return NextResponse.json({ results, unreadable }, { headers });
}
