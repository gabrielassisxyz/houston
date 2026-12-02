"use client";
import * as React from "react";
import { useWorkCollect } from "@/hooks/use-work-collect";
import { useWorkSnapshot } from "@/hooks/use-work-snapshot";
import { cn } from "@/lib/utils";
import { formatWorkInstant } from "./work-format";

const RUNNING_LINE = "Coleta local em andamento...";
const NEVER_COLLECTED_LINE = "Nenhuma coleta concluída";

type LineTone = "rest" | "busy" | "alert";

const LINE_CLASS: Record<LineTone, string> = {
  rest: "font-normal text-[var(--text-2)]",
  busy: "font-semibold text-[var(--text)]",
  alert: "font-semibold text-[var(--alert)]",
};

/** The newest `last_success_at` across every source of the snapshot, as written, or null. */
export function newestSourceSuccess(sources: unknown): string | null {
  if (typeof sources !== "object" || sources === null) return null;
  let newest: string | null = null;
  let newestTime = -Infinity;
  for (const source of Object.values(sources)) {
    const raw = typeof source === "object" && source !== null ? (source as { last_success_at?: unknown }).last_success_at : null;
    if (typeof raw !== "string") continue;
    const time = Date.parse(raw);
    if (Number.isNaN(time) || time <= newestTime) continue;
    newest = raw;
    newestTime = time;
  }
  return newest;
}

function describeLine(
  busy: boolean,
  message: string | null,
  sources: unknown,
  hasSnapshot: boolean,
): { text: string; tone: LineTone } | null {
  if (busy) return { text: RUNNING_LINE, tone: "busy" };
  if (message !== null) return { text: message, tone: "alert" };
  if (!hasSnapshot) return null;
  const newest = formatWorkInstant(newestSourceSuccess(sources));
  return { text: newest === null ? NEVER_COLLECTED_LINE : `Atualizado ${newest}`, tone: "rest" };
}

/**
 * The header's line and the "Atualizar dados" button. The line shows the
 * newest success across every source, whatever the page shows, and stays
 * when `collect` is off; the button only exists with `collect`.
 */
export function WorkRefreshControl() {
  const snapshot = useWorkSnapshot();
  const collect = useWorkCollect();
  const data = snapshot.data;
  const line = describeLine(collect.busy, collect.message, data?.sources, data !== null);
  return (
    <>
      {line !== null ? (
        <span
          data-work-updated
          data-tone={line.tone}
          aria-live="polite"
          className={cn("text-[12.5px]", LINE_CLASS[line.tone])}
        >
          {line.text}
        </span>
      ) : null}
      {collect.available ? (
        <button
          type="button"
          data-work-refresh={collect.busy ? "busy" : "idle"}
          aria-busy={collect.busy}
          onClick={collect.start}
          className="inline-flex items-center gap-2 rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-[7px] text-[13px] font-medium text-[var(--text)] hover:border-[var(--text-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
        >
          {collect.busy ? (
            <span
              aria-hidden="true"
              data-work-refresh-spinner
              className="inline-block size-[11px] rounded-full border-[1.5px] border-[var(--border-strong)] border-t-[var(--text)] motion-safe:animate-spin [animation-duration:700ms]"
            />
          ) : null}
          <span>{collect.busy ? "Atualizando..." : "Atualizar dados"}</span>
        </button>
      ) : null}
    </>
  );
}
