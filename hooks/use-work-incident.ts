"use client";
import * as React from "react";
import {
  useWorkIncidentDetail,
  type WorkIncidentDetailData,
  type WorkIncidentDetailResult,
} from "@/hooks/use-work-snapshot";

export interface WorkIncidentView extends WorkIncidentDetailResult {
  /** True while an earlier read of this incident stands in for a read that has not answered yet. */
  refreshing: boolean;
}

/**
 * The detail page's view of `useWorkIncidentDetail`. A new revision gives the
 * incident a new query key with nothing in it yet, so the hook reports
 * `loading`; the page keeps what it already showed of the same incident until
 * that read answers, instead of falling back to a loading state.
 */
export function useWorkIncident(key: string | null): WorkIncidentView {
  const result = useWorkIncidentDetail(key);
  const [held, setHeld] = React.useState<{ key: string; data: WorkIncidentDetailData } | null>(null);
  if (result.state === "ready" && result.data !== null && key !== null && (held?.data !== result.data || held.key !== key)) {
    setHeld({ key, data: result.data });
  }
  if (result.state === "loading" && held !== null && held.key === key) {
    return { ...result, state: "ready", data: held.data, refreshing: true };
  }
  return { ...result, refreshing: false };
}
