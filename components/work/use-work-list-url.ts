"use client";
import * as React from "react";
import { useUrlState } from "@/hooks/use-url-state";

/**
 * A work list's text filter, kept in `?q=` as the board keeps its search
 * (`hooks/use-url-filters.ts`): the first keystroke of a typing run adds one
 * history entry and every later one replaces it, so Back undoes the whole
 * filter in one step. Other parameters (a chip, a panel) push one entry per
 * pick.
 */
export function useWorkListUrl() {
  const { searchParams, updateUrl } = useUrlState();
  const urlQuery = searchParams.get("q") ?? "";
  // useSearchParams can reflect a history update a render later; holding what
  // was typed until the URL catches up keeps the input from dropping keys.
  const [pendingQuery, setPendingQuery] = React.useState<string | null>(null);
  if (pendingQuery !== null && pendingQuery === urlQuery) setPendingQuery(null);
  const query = pendingQuery ?? urlQuery;

  const typingEntry = React.useRef<string | null>(null);
  React.useEffect(() => {
    const reset = () => {
      typingEntry.current = null;
      setPendingQuery(null);
    };
    window.addEventListener("popstate", reset);
    return () => window.removeEventListener("popstate", reset);
  }, []);

  const setQuery = React.useCallback(
    (next: string) => {
      const mode = typingEntry.current === window.location.href ? "replace" : "push";
      setPendingQuery(next);
      updateUrl((params) => {
        if (next === "") params.delete("q");
        else params.set("q", next);
      }, mode);
      typingEntry.current = window.location.href;
    },
    [updateUrl],
  );

  const clearQuery = React.useCallback(() => {
    setPendingQuery("");
    updateUrl((params) => params.delete("q"), "push");
    typingEntry.current = null;
  }, [updateUrl]);

  const setParam = React.useCallback(
    (name: string, value: string | null) => {
      updateUrl((params) => {
        if (value === null) params.delete(name);
        else params.set(name, value);
      }, "push");
      typingEntry.current = null;
    },
    [updateUrl],
  );

  return { query, setQuery, clearQuery, searchParams, setParam };
}
