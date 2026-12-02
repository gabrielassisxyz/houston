"use client";
import * as React from "react";
import { describeWorkStatus, type WorkStatusSource } from "@/lib/work-status";
import { cn } from "@/lib/utils";

export interface FrameEntryCountProps {
  /** Shaped source from the work snapshot, or null while loading/unconfigured. */
  source: WorkStatusSource | null | undefined;
  /** True when the snapshot hook holds the last good snapshot after a failed read. */
  historical?: boolean;
  /** Total record count; defaults to `source.records.length`. */
  total?: number;
  /** Visible record count after filtering; defaults to `total`. */
  shown?: number;
  /** Test id for the browser harness. */
  testId?: string;
}

function toneClass(tone: string): string {
  if (tone === "alert") return "text-[var(--alert)]";
  if (tone === "primary") return "text-[var(--brand)]";
  return "text-[var(--text-3)]";
}

/**
 * The frame's count slot, worded by Rules table A through `lib/work-status.ts`.
 * Shows the count (`number`, `—`, or `number+`) and carries the rest of the
 * wording (`state`, `glyph`, `label`, `countLine`) in data attributes and the
 * tooltip, so the browser test can assert each row without a second copy of
 * the table. No request of its own: the source comes from the caller, and the
 * connected `WorkEntryCount` reads it from `useWorkSnapshot`.
 */
export function FrameEntryCount({
  source,
  historical,
  total,
  shown,
  testId,
}: FrameEntryCountProps) {
  const display = describeWorkStatus(source, { historical, total, shown });
  return (
    <span
      data-frame-count={display.count}
      data-state={display.state}
      data-glyph={display.glyph}
      data-label={display.label}
      data-tone={display.tone}
      title={display.countLine}
      aria-label={display.countLine}
      data-testid={testId}
      className={cn(
        "shrink-0 tabular-nums text-[12px] leading-none",
        display.weight === "semibold" ? "font-semibold" : "font-normal",
        toneClass(display.tone),
      )}
    >
      {display.count}
    </span>
  );
}
