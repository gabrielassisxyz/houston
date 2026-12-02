import * as React from "react";
import { WORK_DASH, type WorkStatusDisplay, type WorkStatusTone } from "@/lib/work-status";
import { cn } from "@/lib/utils";
import { WorkExternalLink } from "./work-external-link";
import { formatWorkInstant } from "./work-format";

const TONE_CLASS: Record<WorkStatusTone, string> = {
  muted: "text-[var(--text-2)]",
  primary: "text-[var(--text)]",
  alert: "text-[var(--alert)]",
};

/**
 * One source's state as Rules table A words it: glyph and label, the last
 * update, the left-the-scope sentence when there is one, and the link to the
 * source when it passed the builders.
 */
export function WorkStatusLine({
  status,
  leftScopeText,
  sourceUrl,
  sourceLabel,
}: {
  status: WorkStatusDisplay;
  leftScopeText: string | null;
  sourceUrl: string | null | undefined;
  /** The link's text, for example "Abrir fonte no ServiceNow ↗". */
  sourceLabel: string;
}) {
  const time = status.isNotCollected ? null : formatWorkInstant(status.timestamp);
  return (
    <div
      data-work-status={status.state}
      className="flex flex-wrap items-baseline gap-x-[18px] gap-y-1.5 text-[12.5px] text-[var(--text-2)]"
    >
      <span
        data-work-status-label
        data-tone={status.tone}
        className={cn(TONE_CLASS[status.tone], status.weight === "semibold" ? "font-semibold" : "font-normal")}
      >
        {status.glyph} {status.label}
      </span>
      <span data-work-status-time>Última atualização {time ?? WORK_DASH}</span>
      {leftScopeText !== null ? <span data-work-left-scope>{leftScopeText}</span> : null}
      {sourceUrl ? (
        <WorkExternalLink href={sourceUrl} className="text-[var(--text-2)]">
          {sourceLabel}
        </WorkExternalLink>
      ) : null}
    </div>
  );
}
