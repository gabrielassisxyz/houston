"use client";

import * as React from "react";
import {
  emptyFilters,
  filtersFromSearchParams,
  NO_SPRINT,
  writeFiltersToSearchParams,
  type Filters,
} from "@/lib/filters";
import { doneWindowToWrite, type DoneWindow } from "@/lib/done-window";
import { useUrlState } from "@/hooks/use-url-state";

function sameFacets(a: Filters, b: Filters): boolean {
  return (
    a.status.join("\0") === b.status.join("\0") &&
    a.type.join("\0") === b.type.join("\0") &&
    a.priority.join("\0") === b.priority.join("\0") &&
    a.origin.join("\0") === b.origin.join("\0") &&
    a.labels.join("\0") === b.labels.join("\0") &&
    a.assignee.join("\0") === b.assignee.join("\0") &&
    a.projects.join("\0") === b.projects.join("\0") &&
    a.sprint === b.sprint
  );
}

/** Shared, URL-backed Board/List filter state. */
export function useUrlFilters() {
  const { searchParams, updateUrl } = useUrlState();
  const urlFilters = React.useMemo(
    () => filtersFromSearchParams(searchParams),
    [searchParams],
  );
  // The search box is a controlled input, but useSearchParams can reflect a
  // history update a render later (Next 16.4). Rendering the stale URL value
  // in between resets the input and drops keystrokes, so hold what was typed
  // until the URL catches up. Back/forward drops it, since only the URL knows
  // where the browser went.
  const [pendingSearch, setPendingSearch] = React.useState<string | null>(null);
  if (pendingSearch !== null && pendingSearch === urlFilters.search) setPendingSearch(null);
  const filters = React.useMemo(
    () => (pendingSearch === null ? urlFilters : { ...urlFilters, search: pendingSearch }),
    [urlFilters, pendingSearch],
  );
  const showArchived = searchParams.get("archived") === "1";

  const searchEntry = React.useRef<string | null>(null);
  React.useEffect(() => {
    const reset = () => {
      searchEntry.current = null;
      setPendingSearch(null);
    };
    window.addEventListener("popstate", reset);
    return () => window.removeEventListener("popstate", reset);
  }, []);

  const setFilters = React.useCallback(
    (next: Filters) => {
      const searchOnly = sameFacets(filters, next) && filters.search !== next.search;
      const mode = searchOnly && searchEntry.current === window.location.href ? "replace" : "push";
      setPendingSearch(next.search);
      updateUrl((params) => writeFiltersToSearchParams(params, next), mode);
      searchEntry.current = searchOnly ? window.location.href : null;
    },
    [filters, updateUrl],
  );

  /**
   * Picks a sprint (or "none", or null for any) in a single history entry.
   * Choosing a sprint widens the Done period to "all" in the same URL update
   * so one Back undoes both; clearing or choosing "No sprint" leaves Done alone.
   */
  const setSprint = React.useCallback(
    (sprint: string | null, doneFallback: DoneWindow = "all") => {
      const next: Filters = { ...filters, sprint };
      setPendingSearch(next.search);
      updateUrl((params) => {
        writeFiltersToSearchParams(params, next);
        if (sprint !== null && sprint !== NO_SPRINT) {
          const written = doneWindowToWrite("all", doneFallback);
          if (written === null) params.delete("done");
          else params.set("done", written);
        }
      }, "push");
      searchEntry.current = null;
    },
    [filters, updateUrl],
  );

  const setShowArchived = React.useCallback(
    (show: boolean) => {
      updateUrl((params) => {
        if (show) params.set("archived", "1");
        else params.delete("archived");
      });
    },
    [updateUrl],
  );

  const clearFilters = React.useCallback(() => {
    setPendingSearch("");
    updateUrl((params) => {
      writeFiltersToSearchParams(params, emptyFilters);
      params.delete("archived");
    });
  }, [updateUrl]);

  /** Drops the text search in place, for a view that must show something the search hides. */
  const clearSearch = React.useCallback(() => {
    // Held as pending too: until useSearchParams catches up, a render would still filter by the old text.
    setPendingSearch("");
    updateUrl((params) => params.delete("q"), "replace");
  }, [updateUrl]);

  return { filters, setFilters, setSprint, showArchived, setShowArchived, clearFilters, clearSearch };
}
