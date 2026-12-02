"use client";
import * as React from "react";
import { Button } from "@/components/ui/button";
import type { WorkEmptyBlock as WorkEmptyWording } from "@/lib/work-status";

/** A list with no row to show, worded by Rules table A (`describeWorkEmptyBlock`). */
export function WorkEmptyBlock({
  wording,
  onClear,
}: {
  wording: WorkEmptyWording;
  /** Called by the "Limpar filtro" button, which only the filter case offers. */
  onClear?: () => void;
}) {
  return (
    <div data-work-empty className="border-t border-border py-7">
      <p className="m-0 text-[18px] font-semibold tracking-[-0.01em]">{wording.title}</p>
      <p className="mt-1.5 max-w-[64ch] text-[var(--text-2)]">{wording.body}</p>
      {wording.clearLabel !== null && onClear ? (
        <Button
          type="button"
          variant="outline"
          onClick={onClear}
          className="mt-3 h-auto rounded-[8px] border-[var(--border-strong)] bg-[var(--surface)] px-3 py-[7px] text-[13px] font-medium text-[var(--text)]"
        >
          {wording.clearLabel}
        </Button>
      ) : null}
    </div>
  );
}
