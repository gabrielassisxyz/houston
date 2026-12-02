"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useWorkSnapshot } from "@/hooks/use-work-snapshot";
import { incidentTypeLabel } from "@/lib/work-filter";
import {
  SERIES_COLUMNS,
  SERIES_GROUPS,
  buildOvernightServicesView,
  describeOvernightLoad,
  formatOvernightHeaderDate,
  selectNewIncidents,
  type OvernightLoadCardBg,
  type OvernightLoadView,
  type OvernightServicesView,
  type SeriesHourMark,
} from "@/lib/work-series";
import type { SummaryIncidentRecord } from "@/lib/work-summary";
import { cn } from "@/lib/utils";
import { incidentDetailHref } from "./incident-links";
import { OvernightSeriesCell } from "./overnight-series-cell";
import { WorkEmptyBlock } from "./work-empty-block";
import { orDash } from "./work-format";
import { WorkNoteBox } from "./work-note-box";
import { WorkPageHeader, WorkScreen, WorkSnapshotNotice } from "./work-screen";
import { WorkStatusLabel } from "./work-status-line";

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

const CARD_BADGE_BG: Record<OvernightLoadCardBg, string> = {
  brand: "bg-[var(--brand)]",
  text: "bg-[var(--text)]",
  alert: "bg-[var(--alert)]",
  muted: "bg-[var(--text-3)]",
};

const SECTION_LINK_CLASS =
  "text-[var(--text)] no-underline transition-colors hover:text-[var(--brand-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]";

function NewIncidentsSection({
  incidents,
  onOpen,
}: {
  incidents: readonly SummaryIncidentRecord[];
  onOpen: (key: string) => void;
}) {
  const headingId = React.useId();
  if (incidents.length === 0) return null;

  return (
    <section aria-labelledby={headingId} data-overnight-section="incidents">
      <div className="flex items-baseline gap-2 pb-2.5">
        <h2 id={headingId} className="m-0 text-[17px] font-semibold tracking-[-0.015em]">
          Incidentes novos
        </h2>
        <span data-overnight-incidents-count className="font-mono text-[13px] tabular-nums text-[var(--text-2)]">
          {incidents.length}
        </span>
      </div>
      <div data-overnight-scroll="incidents" className="overflow-x-auto">
        <div className="min-w-[760px] border-b border-border">
          {incidents.map((record) => {
            const secondary =
              typeof record.service === "string" && record.service.trim() !== ""
                ? record.service
                : incidentTypeLabel(record.type);
            return (
              <button
                key={record.key}
                type="button"
                data-overnight-incident={record.key}
                onClick={() => onOpen(record.key)}
                className="grid w-full cursor-pointer grid-cols-[104px_minmax(0,1fr)_110px_96px_110px_148px] items-baseline gap-4 border-0 border-t border-border bg-transparent py-2.5 text-left text-[13.5px] text-[var(--text)] transition-colors hover:text-[var(--brand-2)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--brand)]"
              >
                <span data-col="number" className="font-mono text-[12px] tabular-nums">
                  {record.number}
                </span>
                <span data-col="title" className="truncate font-medium">
                  {record.title}
                </span>
                <span data-col="service" className="truncate font-mono text-[12px] text-[var(--text-2)]">
                  {secondary}
                </span>
                <span data-col="priority" className="truncate">
                  {orDash(record.priority)}
                </span>
                <span data-col="assignee" className="truncate text-[var(--text-2)]">
                  {orDash(record.assignee)}
                </span>
                <span data-col="opened_at" className="text-right font-mono text-[12px] tabular-nums">
                  {orDash(record.opened_at)}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function DailyLoadSection({ view }: { view: OvernightLoadView }) {
  const headingId = React.useId();
  const { today, previous, status } = view;

  return (
    <section aria-labelledby={headingId} data-overnight-section="load" data-work-status={status.state}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2.5">
        <h2 id={headingId} className="m-0 text-[17px] font-semibold tracking-[-0.015em]">
          <Link href="/work/load" className={SECTION_LINK_CLASS}>
            Carga diária
          </Link>
        </h2>
        {!status.isComplete ? (
          <span className="text-[12.5px]">
            <WorkStatusLabel status={status} />
          </span>
        ) : null}
      </div>
      <div data-overnight-scroll="load" className="overflow-x-auto">
        <div className="grid min-w-[720px] grid-cols-[76px_1.25fr_repeat(4,minmax(0,1fr))] items-stretch gap-x-2">
          <div className="flex flex-col py-[13px] text-[12.5px] text-[var(--text-2)]">
            <span className="h-[34px]" aria-hidden="true" />
            <span className="flex h-7 items-center">Início</span>
            <span className="flex h-7 items-center">Fim</span>
            <span className="flex h-7 items-center">Duração</span>
          </div>

          <div
            data-load-today
            data-load-available={today.available ? "true" : "false"}
            data-day-status={today.dayStatus ?? undefined}
            title={today.label}
            className="flex flex-col rounded-[10px] border border-border bg-[var(--surface)] px-4 py-3"
          >
            <span className="flex h-[34px] items-start gap-[9px] font-semibold">
              <span
                data-load-today-glyph
                data-card-bg={today.cardBg}
                aria-hidden="true"
                className={cn(
                  "flex h-5 w-5 flex-none items-center justify-center rounded-full font-mono text-[12px] text-white",
                  CARD_BADGE_BG[today.cardBg],
                )}
              >
                {today.cardGlyph}
              </span>
              <span>Hoje</span>
            </span>
            <span data-load-value="start" className="flex h-7 items-center font-mono text-[14px] font-medium tabular-nums">
              {today.start}
            </span>
            <span data-load-value="end" className="flex h-7 items-center font-mono text-[14px] font-medium tabular-nums">
              {today.end}
            </span>
            <span data-load-value="duration" className="flex h-7 items-center font-mono text-[14px] font-medium tabular-nums">
              {today.duration}
            </span>
          </div>

          {previous.map((day) => (
            <div
              key={day.date}
              data-load-previous={day.date}
              className="flex flex-col px-4 py-[13px] text-[var(--text-2)]"
            >
              <span className="flex h-[34px] items-start gap-2">
                <span
                  data-load-previous-glyph
                  aria-hidden="true"
                  className={cn("font-mono", day.glyphAlert && "text-[var(--alert)]")}
                >
                  {day.glyph}
                </span>
                <span data-load-previous-label>{day.label}</span>
              </span>
              <span
                data-load-value="start"
                className="flex h-7 items-center border-t border-border font-mono text-[13px] tabular-nums"
              >
                {day.start}
              </span>
              <span
                data-load-value="end"
                className="flex h-7 items-center border-t border-border font-mono text-[13px] tabular-nums"
              >
                {day.end}
              </span>
              <span
                data-load-value="duration"
                className="flex h-7 items-center border-t border-border font-mono text-[13px] tabular-nums"
              >
                {day.duration}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function HourAxis({ marks }: { marks: readonly SeriesHourMark[] }) {
  return (
    <div data-series-hours className="relative h-4">
      {marks.map((mark, index) => (
        <span
          key={`${mark.label}-${index}`}
          data-hour-mark={mark.label}
          className={cn(
            "absolute top-0",
            mark.align === "center" && "-translate-x-1/2",
            mark.align === "end" && "right-0",
          )}
          style={mark.align === "end" ? undefined : { left: `${mark.percent}%` }}
        >
          {mark.label}
        </span>
      ))}
    </div>
  );
}

function ServicesSection({ view }: { view: OvernightServicesView }) {
  const headingId = React.useId();
  const { status, mode, rows, hourMarks, empty } = view;

  return (
    <section
      aria-labelledby={headingId}
      data-overnight-section="services"
      data-series-mode={mode}
      data-work-status={status.state}
      className="flex flex-col gap-3.5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2.5">
        <h2 id={headingId} className="m-0 text-[17px] font-semibold tracking-[-0.015em]">
          <Link href="/work/observability" className={SECTION_LINK_CLASS}>
            Serviços
          </Link>
        </h2>
        {!status.isComplete ? (
          <span className="text-[12.5px]">
            <WorkStatusLabel status={status} />
          </span>
        ) : null}
      </div>

      {status.note !== null ? <WorkNoteBox>{status.note}</WorkNoteBox> : null}

      {empty !== null ? (
        <WorkEmptyBlock wording={empty} />
      ) : (
        <div data-overnight-scroll="services" className="overflow-x-auto">
          <div className="min-w-[760px]">
            <div className="grid grid-cols-[110px_repeat(4,minmax(0,1fr))] gap-x-7 pb-2.5">
              <span />
              {SERIES_GROUPS.map((group) => (
                <span
                  key={group.id}
                  data-series-group={group.id}
                  className="col-span-2 border-b border-[var(--border-strong)] pb-1.5 font-mono text-[11px] uppercase tracking-[0.06em] text-[var(--text-2)]"
                >
                  {group.label}
                </span>
              ))}
              <span />
              {SERIES_COLUMNS.map((col) => (
                <span key={col.metric} data-series-col={col.metric} className="pt-2 text-[12.5px] font-medium">
                  {col.label}
                </span>
              ))}
            </div>

            {rows.map((row) => (
              <div
                key={row.service}
                data-overnight-service={row.service}
                className="grid grid-cols-[110px_repeat(4,minmax(0,1fr))] items-center gap-x-7 border-t border-border py-3.5"
              >
                <span className="truncate font-mono text-[12.5px] font-medium">{row.service}</span>
                {SERIES_COLUMNS.map((col) => (
                  <OvernightSeriesCell key={col.metric} metric={col.metric} cell={row.cells[col.metric]} />
                ))}
              </div>
            ))}

            {mode === "series" && hourMarks.length > 0 ? (
              <div
                data-series-hours-row
                className="grid grid-cols-[110px_repeat(4,minmax(0,1fr))] gap-x-7 border-t border-border pt-1.5 font-mono text-[11px] text-[var(--text-2)]"
              >
                <span />
                {SERIES_COLUMNS.map((col) => (
                  <HourAxis key={col.metric} marks={hourMarks} />
                ))}
              </div>
            ) : null}
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * Madrugada: overnight summary combining new incidents (hidden when none or
 * comparison unavailable), today's daily load beside the four before it, and
 * the four-column services grid with 24-hour sparklines when the `series`
 * source is present (or log/APM fallback values until then).
 */
export function OvernightScreen() {
  const router = useRouter();
  const snapshot = useWorkSnapshot();
  const now = React.useSyncExternalStore(subscribeMinuteClock, getClientNow, getServerNow);

  const data = snapshot.data;
  const historical = snapshot.state === "historical";

  const newIncidents =
    data !== null
      ? selectNewIncidents(data.sources.incidents, data.comparison, { historical })
      : [];
  const loadView =
    data !== null && now !== null
      ? describeOvernightLoad(data.sources.daily_load, now, { historical })
      : null;
  const servicesView =
    data !== null
      ? buildOvernightServicesView(
          {
            series: data.sources.series,
            logs: data.sources.observability_logs,
            apm: data.sources.observability_apm,
            monitors: data.sources.observability_monitors,
          },
          { historical },
        )
      : null;

  return (
    <WorkScreen label="Madrugada">
      <WorkPageHeader
        crumb=""
        generatedAt={data?.generatedAt}
        title="Madrugada"
        lead={now !== null ? formatOvernightHeaderDate(now) : undefined}
      />
      <WorkSnapshotNotice snapshot={snapshot} />
      {data !== null && loadView !== null && servicesView !== null ? (
        <section data-screen-label="Madrugada" className="flex flex-col gap-8">
          <NewIncidentsSection
            incidents={newIncidents}
            onOpen={(key) => router.push(incidentDetailHref(key, "", "all"))}
          />
          <DailyLoadSection view={loadView} />
          <ServicesSection view={servicesView} />
        </section>
      ) : null}
    </WorkScreen>
  );
}
