"use client";
import * as React from "react";
import { useWorkSnapshot } from "@/hooks/use-work-snapshot";
import { describeOvernightLoad, type OvernightLoadGlyphTone } from "@/lib/work-series";
import { WORK_DASH } from "@/lib/work-status";
import { cn } from "@/lib/utils";

const CLOCK_TICK_MS = 60_000;
let cachedMinute = -1;
let cachedDate: Date | null = null;

function getClientNow(): Date {
  const nowMs = Date.now();
  const minute = Math.floor(nowMs / CLOCK_TICK_MS);
  if (cachedDate === null || minute !== cachedMinute) {
    cachedMinute = minute;
    cachedDate = new Date(nowMs);
  }
  return cachedDate;
}

function subscribeMinuteClock(onTick: () => void): () => void {
  const id = window.setInterval(onTick, CLOCK_TICK_MS);
  return () => window.clearInterval(id);
}

const getServerNow = (): Date | null => null;

const TONE_CLASS: Record<OvernightLoadGlyphTone, string> = {
  text: "text-[var(--text)]",
  muted: "text-[var(--text-2)]",
  alert: "text-[var(--alert)]",
};

/**
 * The Madrugada frame entry's count slot: shows the glyph for today's daily
 * load (`✓`, `⊘`, `!`, `✕`, or `—`), worded from `lib/work-load.ts` through
 * `describeOvernightLoad`. Mounted only while `work` is on, sharing the
 * frame's single `useWorkSnapshot` query without adding a request of its own.
 */
export function OvernightEntryGlyph() {
  const snapshot = useWorkSnapshot();
  const now = React.useSyncExternalStore(subscribeMinuteClock, getClientNow, getServerNow);

  if (now === null || snapshot.data === null) {
    return (
      <span
        data-testid="frame-count-overnight"
        data-overnight-glyph={WORK_DASH}
        data-overnight-tone="muted"
        title="Carga diária: Não coletado"
        aria-label="Carga diária: Não coletado"
        className="shrink-0 font-mono text-[12px] font-normal leading-none text-[var(--text-2)]"
      >
        {WORK_DASH}
      </span>
    );
  }

  const { today } = describeOvernightLoad(snapshot.data.sources.daily_load, now, {
    historical: snapshot.state === "historical",
  });

  return (
    <span
      data-testid="frame-count-overnight"
      data-overnight-glyph={today.frameGlyph}
      data-overnight-tone={today.frameTone}
      data-day-status={today.dayStatus ?? undefined}
      title={today.label}
      aria-label={today.label}
      className={cn("shrink-0 font-mono text-[12px] font-normal leading-none", TONE_CLASS[today.frameTone])}
    >
      {today.frameGlyph}
    </span>
  );
}
