import * as React from "react";

export interface WorkPair {
  label: string;
  value: string;
  sub?: string;
}

/**
 * Ordered label and value pairs as the collector exports them (an incident's
 * classification and opening fields, the daily load's dispatch rules and
 * alarms). The hub shows them as they come and never interprets a label.
 */
export function WorkPairList({ pairs, label }: { pairs: readonly WorkPair[]; label?: string }) {
  return (
    <dl aria-label={label} className="m-0">
      {pairs.map((pair, index) => (
        <div key={`${index}:${pair.label}`} data-work-pair className="border-t border-border py-[7px] text-[12.5px]">
          <div className="flex items-baseline justify-between gap-3.5">
            <dt className="text-[var(--text-2)]">{pair.label}</dt>
            <dd className="m-0 text-right font-medium">{pair.value}</dd>
          </div>
          {typeof pair.sub === "string" && pair.sub.trim() !== "" ? (
            <dd className="m-0 mt-0.5 text-right text-[11.5px] text-[var(--text-2)]">{pair.sub}</dd>
          ) : null}
        </div>
      ))}
    </dl>
  );
}
