"use client";
import * as React from "react";
import { useFrameCapabilities } from "@/components/shell/frame-capabilities";
import { WorkRefreshControl } from "@/components/work/work-refresh-control";
import { WorkFooter, WorkSnapshotNotice } from "@/components/work/work-screen";
import { useWorkSnapshot } from "@/hooks/use-work-snapshot";
import {
  describeOvernightLoad,
  formatOvernightHeaderDate,
  selectNewIncidents,
} from "@/lib/work-overnight";
import { cn } from "@/lib/utils";
import { HomeTasksSection } from "./home-tasks-section";
import { HomeWorkCards, OvernightStrip } from "./home-work-sections";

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

/**
 * Início, the home page at `/`: today's header, the overnight strip, the
 * cross-project "Tarefas" block, and the ServiceNow + Esteira count cards.
 * Without `snapshotPath` (`caps.work === false`), only "Tarefas" renders.
 */
export function HomeScreen() {
  const { caps } = useFrameCapabilities();
  const snapshot = useWorkSnapshot();
  const now = React.useSyncExternalStore(subscribeMinuteClock, getClientNow, getServerNow);

  const showWork = caps.work;
  const data = showWork ? snapshot.data : null;
  const historical = snapshot.state === "historical";

  const todayLabel = now !== null ? formatOvernightHeaderDate(now) : null;
  const newIncidents =
    data !== null
      ? selectNewIncidents(data.sources.incidents, data.comparison, { historical })
      : [];
  const loadView =
    data !== null && now !== null
      ? describeOvernightLoad(data.sources.daily_load, now, { historical })
      : null;
  const showCards = data !== null;

  return (
    <main
      lang="pt-BR"
      aria-label="Início"
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-[22px] overflow-y-auto px-4 py-5 pb-6 text-[13.5px] leading-[1.45] min-[900px]:px-11 min-[900px]:pb-[26px] min-[900px]:pt-[30px]"
    >
      <header className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2.5">
        <div>
          <h1 className="m-0 text-[24px] font-semibold leading-[1.15] tracking-[-0.02em]">
            Início
          </h1>
          {todayLabel !== null ? (
            <p data-home-date className="mt-1 mb-0 text-[13.5px] text-[var(--text-2)]">
              {todayLabel}
            </p>
          ) : null}
        </div>
        {showWork ? (
          <div data-work-header-actions className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
            <WorkRefreshControl />
          </div>
        ) : null}
      </header>

      {showWork ? <WorkSnapshotNotice snapshot={snapshot} /> : null}

      <section data-screen-label="Início" className="flex flex-col gap-[22px]">
        {showCards && loadView !== null ? (
          <OvernightStrip loadToday={loadView.today} newIncidentCount={newIncidents.length} />
        ) : null}

        <div
          data-home-layout
          data-has-cards={showCards ? "true" : "false"}
          className={cn(
            "mt-1.5 grid grid-cols-1 items-start gap-7",
            showCards && "min-[1150px]:grid-cols-[minmax(0,1fr)_296px]",
          )}
        >
          <HomeTasksSection />
          {showCards ? (
            <HomeWorkCards
              data={data}
              historical={historical}
              newIncidentCount={newIncidents.length}
            />
          ) : null}
        </div>
      </section>

      {showWork ? <WorkFooter /> : null}
    </main>
  );
}
