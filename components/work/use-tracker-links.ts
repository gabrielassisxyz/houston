"use client";
import * as React from "react";
import { useQueries } from "@tanstack/react-query";
import {
  chunkTrackerLinkIds,
  describeRelatedCell,
  failedRelatedCell,
  loadingRelatedCell,
  trackerLinkIds,
  type RelatedCell,
  type TrackerLinksAnswer,
} from "./tracker-links";

const FAILED = "Não foi possível ler os relacionados";

class TrackerLinksError extends Error {}

async function fetchTrackerLinks(ids: readonly string[], signal: AbortSignal): Promise<TrackerLinksAnswer> {
  const params = new URLSearchParams();
  for (const id of ids) params.append("ids", id);
  let response: Response;
  try {
    response = await fetch(`/api/links?${params.toString()}`, { cache: "no-store", signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new TrackerLinksError(`${FAILED}.`);
  }
  if (!response.ok) throw new TrackerLinksError(`${FAILED} (HTTP ${response.status}).`);
  const body = (await response.json().catch(() => null)) as Partial<TrackerLinksAnswer> | null;
  if (body === null || typeof body.results !== "object" || body.results === null || !Array.isArray(body.unreadable)) {
    throw new TrackerLinksError(`${FAILED}: resposta inesperada.`);
  }
  return { results: body.results, unreadable: body.unreadable };
}

/**
 * The "Relacionados" cell of every story, from one `GET /api/links` request
 * per 50 stories however many rows there are. The request is keyed by the
 * identifiers alone, so a snapshot poll that brings the same stories asks
 * nothing new; it is not refreshed on focus, and a reload reads it again.
 */
export function useTrackerLinks(numbers: readonly string[]): (number: string) => RelatedCell {
  // The list's contents are its identity: a poll hands over a new array
  // holding the same numbers.
  const listKey = JSON.stringify(numbers);
  const chunks = React.useMemo(
    () => chunkTrackerLinkIds(trackerLinkIds(JSON.parse(listKey) as string[])),
    [listKey],
  );
  const queries = useQueries({
    queries: chunks.map((chunk) => ({
      queryKey: ["work-tracker-links", chunk] as const,
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchTrackerLinks(chunk, signal),
      staleTime: 60_000,
      refetchOnWindowFocus: false,
      retry: false,
    })),
  });

  return (number: string): RelatedCell => {
    const id = number.trim();
    const at = chunks.findIndex((chunk) => chunk.includes(id));
    if (id === "" || at === -1) return describeRelatedCell(undefined, []);
    const query = queries[at];
    if (query === undefined || query.isPending) return loadingRelatedCell();
    if (query.isError) {
      const reason = query.error instanceof TrackerLinksError ? query.error.message : `${FAILED}.`;
      return failedRelatedCell(reason);
    }
    const { results, unreadable } = query.data;
    const result = Object.hasOwn(results, id) ? results[id] : undefined;
    return describeRelatedCell(result, unreadable);
  };
}
