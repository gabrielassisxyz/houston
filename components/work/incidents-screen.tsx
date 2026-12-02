"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { useWorkSnapshot, type WorkSnapshotResult } from "@/hooks/use-work-snapshot";
import { describeWorkComparison } from "@/lib/work-compare";
import {
  INCIDENT_CHIPS,
  incidentTypeLabel,
  parseIncidentChip,
  viewIncidents,
  type IncidentChipId,
} from "@/lib/work-filter";
import { WORK_DASH, describeWorkEmptyBlock, describeWorkStatus } from "@/lib/work-status";
import type { SummaryIncidentRecord, SummarySource } from "@/lib/work-summary";
import { cn } from "@/lib/utils";
import { incidentDetailHref, takeRowToFocus } from "./incident-links";
import { useWorkListUrl } from "./use-work-list-url";
import { WorkEmptyBlock } from "./work-empty-block";
import { WorkExternalLink } from "./work-external-link";
import { WorkFilterBox } from "./work-filter-box";
import { orDash } from "./work-format";
import { WorkNoteBox } from "./work-note-box";
import { WorkPageHeader, WorkScreen, WorkSnapshotNotice } from "./work-screen";
import { WorkStatusLine } from "./work-status-line";
import { WorkTable, WorkTableCell, WorkTableRow } from "./work-table";

const COLUMNS = [
  "Número",
  "Descrição / serviço",
  "Tipo",
  "Estado",
  "Prioridade",
  "Responsável",
  "Aberto em",
  "Atualizado em",
] as const;
const TEMPLATE = "100px minmax(280px,1fr) 88px 92px 96px 76px 124px 124px";
const MIN_WIDTH = 1108;

function TypeChips({
  active,
  counts,
  onPick,
}: {
  active: IncidentChipId;
  counts: Record<IncidentChipId, string>;
  onPick: (chip: IncidentChipId) => void;
}) {
  return (
    <div role="group" aria-label="Tipo de incidente" className="flex flex-wrap gap-x-5 gap-y-1.5">
      {INCIDENT_CHIPS.map((chip) => {
        const isActive = chip.id === active;
        return (
          <button
            key={chip.id}
            type="button"
            data-chip={chip.id}
            aria-pressed={isActive}
            onClick={() => onPick(chip.id)}
            className={cn(
              "inline-flex items-baseline gap-1.5 border-0 border-b-2 bg-transparent px-0 pb-1 text-[13.5px] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]",
              isActive
                ? "border-[var(--text)] font-semibold text-[var(--text)]"
                : "border-transparent font-normal text-[var(--text-2)]",
            )}
          >
            <span>{chip.label}</span>
            <span data-chip-count className="font-mono text-[12px] font-normal text-[var(--text-2)]">
              {counts[chip.id]}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function IncidentRow({
  record,
  chronic,
  muted,
  onOpen,
}: {
  record: SummaryIncidentRecord;
  chronic: boolean;
  muted: boolean;
  onOpen: () => void;
}) {
  const service = typeof record.service === "string" && record.service.trim() !== "" ? record.service : null;
  return (
    <WorkTableRow template={TEMPLATE} onOpen={onOpen} muted={muted} data-incident-key={record.key}>
      <WorkTableCell mono>
        <WorkExternalLink href={record.link}>{record.number}</WorkExternalLink>
      </WorkTableCell>
      <WorkTableCell>
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="font-medium">{record.title}</span>
          {chronic ? (
            <span
              data-chronic
              title={`Visto localmente desde ${record.opened_at ?? WORK_DASH}`}
              className="rounded-[4px] border border-dashed border-[var(--border-strong)] px-[5px] py-px font-mono text-[10.5px] text-[var(--text-2)]"
            >
              crônico
            </span>
          ) : null}
        </div>
        {service !== null ? (
          <div className="mt-0.5 text-[12px] text-[var(--text-2)]">Serviço: {service}</div>
        ) : null}
      </WorkTableCell>
      <WorkTableCell>{incidentTypeLabel(record.type)}</WorkTableCell>
      <WorkTableCell>{orDash(record.state)}</WorkTableCell>
      <WorkTableCell>{orDash(record.priority)}</WorkTableCell>
      <WorkTableCell>{orDash(record.assignee)}</WorkTableCell>
      <WorkTableCell mono>{orDash(record.opened_at)}</WorkTableCell>
      <WorkTableCell mono>{orDash(record.updated_at)}</WorkTableCell>
    </WorkTableRow>
  );
}

function IncidentsList({
  source,
  snapshot,
  query,
  chip,
  onChip,
  onClear,
}: {
  source: SummarySource<SummaryIncidentRecord> | null;
  snapshot: WorkSnapshotResult;
  query: string;
  chip: IncidentChipId;
  onChip: (chip: IncidentChipId) => void;
  onClear: () => void;
}) {
  const router = useRouter();
  const sectionRef = React.useRef<HTMLElement>(null);
  const historical = snapshot.state === "historical";
  const records = source?.records ?? [];
  const view = viewIncidents(records, query, chip);
  const status = describeWorkStatus(source, { historical, total: records.length, shown: view.rows.length });
  const comparison = describeWorkComparison(source, snapshot.data?.comparison, "incidents", { historical });
  // A chip that empties a filtered list is the chip's case, not the filter's.
  const empty =
    view.rows.length === 0
      ? describeWorkEmptyBlock(status, { total: records.length, filter: view.filtered === 0 ? query : undefined })
      : null;
  const unknownCounts = status.isNotCollected && records.length === 0;
  const counts = Object.fromEntries(
    INCIDENT_CHIPS.map((entry) => [entry.id, unknownCounts ? WORK_DASH : String(view.counts[entry.id])]),
  ) as Record<IncidentChipId, string>;

  // Back from the detail: focus the row that was open there and bring it into
  // view. Only on mount, which already has the rows: the list renders once the
  // snapshot is held, and a key left over must never steal focus later.
  React.useEffect(() => {
    const key = takeRowToFocus();
    if (key === null) return;
    const row = Array.from(
      sectionRef.current?.querySelectorAll<HTMLElement>('[role="row"][data-incident-key]') ?? [],
    ).find((element) => element.dataset.incidentKey === key);
    if (!row) return;
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: "nearest" });
  }, []);

  return (
    <section ref={sectionRef} data-screen-label="Incidentes" className="flex flex-col gap-[18px]">
      <WorkStatusLine
        status={status}
        leftScopeText={comparison.leftScopeText}
        sourceUrl={source?.source_url}
        sourceLabel="Abrir fonte no ServiceNow ↗"
      />
      {status.note !== null ? <WorkNoteBox>{status.note}</WorkNoteBox> : null}
      <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-5 gap-y-2">
        <TypeChips active={chip} counts={counts} onPick={onChip} />
        <div data-work-count-line className="text-[12.5px] text-[var(--text-2)]">
          {status.countLine}
        </div>
      </div>
      {empty === null ? (
        <WorkTable label="Incidentes" columns={COLUMNS} template={TEMPLATE} minWidth={MIN_WIDTH}>
          {view.rows.map((record) => (
            <IncidentRow
              key={record.key}
              record={record}
              chronic={comparison.marksFor(record.key).isChronic}
              muted={status.isHistorical}
              onOpen={() => router.push(incidentDetailHref(record.key, query, chip))}
            />
          ))}
        </WorkTable>
      ) : (
        <WorkEmptyBlock wording={empty} onClear={onClear} />
      )}
    </section>
  );
}

/** Incidentes: the incident list of the snapshot, filtered by `?q=` and `?type=`. */
export function IncidentsScreen() {
  const snapshot = useWorkSnapshot();
  const { query, setQuery, clearQuery, searchParams, setParam } = useWorkListUrl();
  const chip = parseIncidentChip(searchParams.get("type"));
  const data = snapshot.data;
  const source = (data?.sources?.incidents ?? null) as SummarySource<SummaryIncidentRecord> | null;

  return (
    <WorkScreen label="Incidentes">
      <WorkPageHeader
        crumb="Trabalho · ServiceNow"
        generatedAt={data?.generatedAt}
        title="Incidentes"
        lead="Incidentes abertos da squad. Clique em uma linha para ver o detalhe sem sair do Houston."
        filter={
          data !== null ? (
            <WorkFilterBox
              value={query}
              placeholder="Número, tipo, descrição, responsável..."
              onChange={setQuery}
            />
          ) : null
        }
      />
      <WorkSnapshotNotice snapshot={snapshot} />
      {data !== null ? (
        <IncidentsList
          source={source}
          snapshot={snapshot}
          query={query}
          chip={chip}
          onChip={(next) => setParam("type", next === "all" ? null : next)}
          onClear={clearQuery}
        />
      ) : null}
    </WorkScreen>
  );
}
