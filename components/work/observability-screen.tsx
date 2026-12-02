"use client";
import * as React from "react";
import { useWorkSnapshot } from "@/hooks/use-work-snapshot";
import {
  OBSERVABILITY_COLUMNS,
  OBSERVABILITY_LEGEND,
  buildObservabilityView,
  type ObservabilityBlock,
  type ObservabilityMonitorTone,
  type ObservabilityRow,
} from "@/lib/work-observability";
import { WORK_DASH, type WorkStatusTone } from "@/lib/work-status";
import type { SummarySources } from "@/lib/work-summary";
import { cn } from "@/lib/utils";
import { useWorkListUrl } from "./use-work-list-url";
import { WorkEmptyBlock } from "./work-empty-block";
import { WorkFilterBox } from "./work-filter-box";
import { formatWorkInstant } from "./work-format";
import { WorkNoteBox } from "./work-note-box";
import { WorkPageHeader, WorkScreen, WorkSnapshotNotice } from "./work-screen";
import { WorkTable, WorkTableCell, WorkTableRow } from "./work-table";

const TEMPLATE = "minmax(120px,1fr) 80px 70px 70px 150px 130px minmax(140px,1fr)";
const MIN_WIDTH = 820;
const ALIGN = ["start", "end", "end", "end", "end", "end", "start"] as const;

const STATUS_TONE: Record<WorkStatusTone, string> = {
  muted: "text-[var(--text-2)]",
  primary: "text-[var(--text)]",
  alert: "text-[var(--alert)]",
};

const MONITOR_TONE: Record<ObservabilityMonitorTone, string> = {
  muted: "text-[var(--text-2)]",
  text: "text-[var(--text)]",
  alert: "text-[var(--alert)]",
};

/** One source's block: its name, its state as table A words it, its own time and its note. */
function SourceBlock({ block }: { block: ObservabilityBlock }) {
  const { status } = block;
  const time = status.isNotCollected ? null : formatWorkInstant(status.timestamp);
  return (
    <div data-observability-block={block.id} data-work-status={status.state} className="border-t border-border py-3">
      <div className="font-semibold">{block.name}</div>
      <div
        data-work-status-label
        data-tone={status.tone}
        className={cn(
          "mt-[3px] text-[12.5px]",
          STATUS_TONE[status.tone],
          status.weight === "semibold" ? "font-semibold" : "font-normal",
        )}
      >
        {status.glyph} {status.label}
      </div>
      <div data-observability-block-time className="mt-0.5 font-mono text-[11.5px] text-[var(--text-2)]">
        {time ?? WORK_DASH}
      </div>
      {status.note !== null ? (
        <div className="mt-2 text-[12.5px]">
          <WorkNoteBox>{status.note}</WorkNoteBox>
        </div>
      ) : null}
    </div>
  );
}

/** A cell's value, in the secondary colour when its source's records are historical. */
function Value({ historical, children }: { historical: boolean; children: React.ReactNode }) {
  return <span className={historical ? "text-[var(--text-2)]" : undefined}>{children}</span>;
}

function MonitorsCell({ row }: { row: ObservabilityRow }) {
  if (row.monitors.length === 0) {
    return <span className="font-sans text-[var(--text-2)]">{row.monitorsText ?? WORK_DASH}</span>;
  }
  return (
    <div className="flex flex-wrap gap-x-3.5 gap-y-1">
      {row.monitors.map((mark, index) => (
        <span
          key={`${mark.text}-${index}`}
          data-monitor-state={mark.state}
          data-tone={mark.tone}
          className={cn(MONITOR_TONE[mark.tone], mark.weight === "semibold" ? "font-semibold" : "font-normal")}
        >
          {mark.text}
        </span>
      ))}
    </div>
  );
}

function ServiceRow({ row }: { row: ObservabilityRow }) {
  const { historical } = row;
  return (
    <WorkTableRow template={TEMPLATE} data-observability-service={row.service}>
      <WorkTableCell mono>
        <span className="font-medium">{row.service}</span>
      </WorkTableCell>
      <WorkTableCell mono align="end">
        <Value historical={historical.logs}>
          <span className="font-medium">{row.errorsLastHour}</span>
        </Value>
      </WorkTableCell>
      <WorkTableCell mono align="end">
        <Value historical={historical.logs}>{row.deltaD1}</Value>
      </WorkTableCell>
      <WorkTableCell mono align="end">
        <Value historical={historical.logs}>{row.deltaD7}</Value>
      </WorkTableCell>
      <WorkTableCell mono align="end">
        <Value historical={historical.apm}>{row.latencyP95}</Value>
      </WorkTableCell>
      <WorkTableCell mono align="end">
        <Value historical={historical.apm}>{row.errorRate}</Value>
      </WorkTableCell>
      <WorkTableCell mono>
        <MonitorsCell row={row} />
      </WorkTableCell>
    </WorkTableRow>
  );
}

function ObservabilityPanel({
  sources,
  historical,
  query,
  onClear,
}: {
  sources: SummarySources;
  historical: boolean;
  query: string;
  onClear: () => void;
}) {
  const view = buildObservabilityView(
    {
      logs: sources.observability_logs,
      apm: sources.observability_apm,
      monitors: sources.observability_monitors,
    },
    { historical, query },
  );

  return (
    <section data-screen-label="Observabilidade" className="flex flex-col gap-[22px]">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-x-7">
        {view.blocks.map((block) => (
          <SourceBlock key={block.id} block={block} />
        ))}
      </div>
      {view.empty === null ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-[var(--text-2)]">
            <span data-observability-legend>{OBSERVABILITY_LEGEND}</span>
            {view.monitorNote !== null ? (
              <span data-observability-monitor-note className="font-medium text-[var(--text)]">
                {view.monitorNote}
              </span>
            ) : null}
          </div>
          <WorkTable
            label="Observabilidade"
            columns={OBSERVABILITY_COLUMNS}
            template={TEMPLATE}
            minWidth={MIN_WIDTH}
            align={ALIGN}
          >
            {view.rows.map((row) => (
              <ServiceRow key={row.service} row={row} />
            ))}
          </WorkTable>
        </div>
      ) : (
        <WorkEmptyBlock wording={view.empty} onClear={onClear} />
      )}
    </section>
  );
}

/** Observabilidade: the log, APM and monitor blocks joined by service, filtered by `?q=`. */
export function ObservabilityScreen() {
  const snapshot = useWorkSnapshot();
  const { query, setQuery, clearQuery } = useWorkListUrl();
  const data = snapshot.data;

  return (
    <WorkScreen label="Observabilidade">
      <WorkPageHeader
        crumb="Trabalho · Datadog · última hora"
        generatedAt={data?.generatedAt}
        title="Observabilidade"
        lead="Erros de log, latência e monitores dos serviços configurados em PROD, na última hora de cada coleta."
        filter={
          data !== null ? (
            <WorkFilterBox value={query} placeholder="Filtrar por nome do serviço..." onChange={setQuery} />
          ) : null
        }
      />
      <WorkSnapshotNotice snapshot={snapshot} />
      {data !== null ? (
        <ObservabilityPanel
          sources={data.sources}
          historical={snapshot.state === "historical"}
          query={query}
          onClear={clearQuery}
        />
      ) : null}
    </WorkScreen>
  );
}
