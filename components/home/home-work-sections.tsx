"use client";
import * as React from "react";
import Link from "next/link";
import type { WorkSnapshotData } from "@/hooks/use-work-snapshot";
import type { OvernightLoadGlyphTone, OvernightLoadTodayView } from "@/lib/work-overnight";
import { buildPipelineView, pipelineHomeCounts } from "@/lib/work-pipeline";
import { describeWorkStatus, formatWorkCount, WORK_DASH, type WorkStatusDisplay } from "@/lib/work-status";
import { cn } from "@/lib/utils";
import { WorkStatusLabel } from "@/components/work/work-status-line";

const LOAD_TONE_CLASS: Record<OvernightLoadGlyphTone, string> = {
  text: "text-[var(--text)]",
  muted: "text-[var(--text-2)]",
  alert: "text-[var(--alert)]",
};

function newIncidentsFullText(count: number): string {
  return count === 1 ? "1 incidente novo" : `${count} incidentes novos`;
}

function newIncidentsShortText(count: number): string {
  return count === 1 ? "1 novo" : `${count} novos`;
}

/**
 * Full-width button leading to Madrugada: shows today's daily-load glyph and,
 * when the comparison allows it and there are new incidents, how many arrived.
 */
export function OvernightStrip({
  loadToday,
  newIncidentCount,
}: {
  loadToday: OvernightLoadTodayView;
  newIncidentCount: number;
}) {
  return (
    <Link
      href="/overnight"
      prefetch={false}
      data-home-overnight
      className="flex w-full flex-wrap items-baseline gap-x-[22px] gap-y-1.5 rounded-[8px] border border-border bg-[var(--surface)] px-3.5 py-[11px] text-left text-[13.5px] text-[var(--text)] no-underline transition-colors hover:border-[var(--border-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
    >
      <span className="font-semibold">Madrugada</span>
      <span
        data-home-overnight-load
        data-overnight-glyph={loadToday.frameGlyph}
        data-overnight-tone={loadToday.frameTone}
        title={loadToday.label}
        className={LOAD_TONE_CLASS[loadToday.frameTone]}
      >
        Carga {loadToday.frameGlyph}
      </span>
      {newIncidentCount > 0 ? (
        <span data-home-overnight-new>{newIncidentsFullText(newIncidentCount)}</span>
      ) : null}
      <span className="flex-1" aria-hidden="true" />
      <span className="text-[var(--text-2)]" aria-hidden="true">
        →
      </span>
    </Link>
  );
}

function CountCardRow({
  href,
  rowId,
  label,
  badge,
  count,
  countLine,
}: {
  href: string;
  rowId: string;
  label: string;
  badge?: string | null;
  count: string;
  countLine: string;
}) {
  const quiet = count === "0" || count === WORK_DASH;
  return (
    <Link
      href={href}
      prefetch={false}
      data-home-row={rowId}
      className="flex w-full items-baseline justify-between gap-3 border-t border-border py-2 text-left text-[13.5px] text-[var(--text)] no-underline transition-colors hover:text-[var(--brand-2)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--brand)]"
    >
      <span className="min-w-0">
        {label}
        {badge ? (
          <>
            {" "}
            <span
              data-home-row-badge={rowId}
              className="ml-1 text-[12px] font-medium text-[var(--brand-2)]"
            >
              {badge}
            </span>
          </>
        ) : null}
      </span>
      <span
        data-home-row-count={rowId}
        title={countLine}
        className={cn(
          "flex-none font-mono text-[15px] font-medium tabular-nums",
          quiet ? "text-[var(--text-3)]" : "text-[var(--text)]",
        )}
      >
        {count}
      </span>
    </Link>
  );
}

function CountCard({
  cardId,
  title,
  status,
  children,
}: {
  cardId: string;
  title: string;
  status: WorkStatusDisplay;
  children: React.ReactNode;
}) {
  const headingId = React.useId();
  return (
    <section
      aria-labelledby={headingId}
      data-home-card={cardId}
      data-work-status={status.state}
      className="rounded-[10px] border border-border bg-[var(--surface)] px-4 pt-3.5 pb-1.5"
    >
      <div className="mb-2 flex items-baseline justify-between gap-2.5">
        <h2 id={headingId} className="m-0 text-[15px] font-semibold tracking-[-0.01em]">
          {title}
        </h2>
        {!status.isComplete ? (
          <span data-home-card-status={cardId} className="text-[12px]">
            <WorkStatusLabel status={status} />
          </span>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/**
 * The two summary cards of Início: ServiceNow (Incidentes with its new count,
 * Aprovações, CHGs) and Esteira (the first three panels of `lib/work-pipeline.ts`).
 * Each card displays its source state only when it is not a complete collection.
 */
export function HomeWorkCards({
  data,
  historical,
  newIncidentCount,
}: {
  data: WorkSnapshotData;
  historical: boolean;
  newIncidentCount: number;
}) {
  const incidentsStatus = describeWorkStatus(data.sources.incidents, { historical });
  const approvalsStatus = describeWorkStatus(data.sources.approvals, { historical });
  const changesStatus = describeWorkStatus(data.sources.changes, { historical });

  const pipelineStatus = describeWorkStatus(data.sources.pipeline, { historical });
  const pipelineView = buildPipelineView(data.sources.pipeline, data.generatedAt);
  const pipelineCounts = pipelineHomeCounts(pipelineView);
  const waitingCount = formatWorkCount(pipelineStatus.underlyingState, pipelineCounts.waiting);
  const anomaliesCount = formatWorkCount(pipelineStatus.underlyingState, pipelineCounts.anomalies);
  const failuresCount = formatWorkCount(pipelineStatus.underlyingState, pipelineCounts.failures);

  return (
    <div data-home-cards className="flex flex-col gap-3">
      <CountCard cardId="servicenow" title="ServiceNow" status={incidentsStatus}>
        <CountCardRow
          href="/work/incidents"
          rowId="incidents"
          label="Incidentes"
          badge={newIncidentCount > 0 ? newIncidentsShortText(newIncidentCount) : null}
          count={incidentsStatus.count}
          countLine={incidentsStatus.countLine}
        />
        <CountCardRow
          href="/work/approvals"
          rowId="approvals"
          label="Aprovações"
          count={approvalsStatus.count}
          countLine={approvalsStatus.countLine}
        />
        <CountCardRow
          href="/work/changes"
          rowId="changes"
          label="CHGs"
          count={changesStatus.count}
          countLine={changesStatus.countLine}
        />
      </CountCard>

      <CountCard cardId="pipeline" title="Esteira" status={pipelineStatus}>
        <CountCardRow
          href="/work/pipeline"
          rowId="waiting"
          label="Runs em waiting"
          count={waitingCount}
          countLine={pipelineStatus.countLine}
        />
        <CountCardRow
          href="/work/pipeline"
          rowId="anomalies"
          label="PRs com anomalia"
          count={anomaliesCount}
          countLine={pipelineStatus.countLine}
        />
        <CountCardRow
          href="/work/pipeline"
          rowId="failures"
          label="Falhas recentes"
          count={failuresCount}
          countLine={pipelineStatus.countLine}
        />
      </CountCard>
    </div>
  );
}
