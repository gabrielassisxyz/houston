"use client";
import * as React from "react";
import { useWorkSnapshot } from "@/hooks/use-work-snapshot";
import { FrameEntryCount } from "./frame-entry-count";

export interface WorkEntryCountProps {
  /** Key into `snapshot.data.sources` (for example `incidents`). */
  sourceKey: string;
  /** Test id for the browser harness. */
  testId?: string;
}

/**
 * A frame entry's count filled from the snapshot hook and worded by Rules
 * table A. Reads capabilities strictly through the frame's context (inside
 * `useWorkSnapshot`), so it never adds a second `["capabilities"]`
 * subscription. Mounted only by entries that carry a count, and only work
 * entries do, so the frame sends no `/api/work/snapshot` request while
 * `work` is off.
 */
export function WorkEntryCount({ sourceKey, testId }: WorkEntryCountProps) {
  const snapshot = useWorkSnapshot();
  const historical = snapshot.state === "historical";
  const sources = snapshot.data?.sources as
    | Record<string, unknown>
    | undefined;
  const raw = sources?.[sourceKey] ?? null;
  const source = raw as React.ComponentProps<typeof FrameEntryCount>["source"];
  return <FrameEntryCount source={source} historical={historical} testId={testId} />;
}
