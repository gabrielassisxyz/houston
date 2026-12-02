"use client";
import * as React from "react";
import { useWorkSnapshot, type WorkSnapshotResult } from "@/hooks/use-work-snapshot";
import {
  buildPipelineView,
  type PipelineAnomalyRow,
  type PipelineExistingPrRow,
  type PipelineFailureRow,
  type PipelineLink,
  type PipelineReadingRow,
  type PipelineSource,
  type PipelineWaitingRow,
} from "@/lib/work-pipeline";
import {
  WORK_DASH,
  describeWorkEmptyBlock,
  describeWorkStatus,
  type WorkEmptyBlock as WorkEmptyWording,
  type WorkStatusDisplay,
} from "@/lib/work-status";
import { WorkEmptyBlock } from "./work-empty-block";
import { WorkExternalLink } from "./work-external-link";
import { formatWorkInstant } from "./work-format";
import { WorkNoteBox } from "./work-note-box";
import { WorkPageHeader, WorkScreen, WorkSnapshotNotice } from "./work-screen";
import { WorkStatusLine } from "./work-status-line";
import { WorkTable, WorkTableCell, WorkTableRow } from "./work-table";

const LEAD =
  "GitHub Actions e PRs dos oito repositórios configurados: o que está parado, o que quebra o gitflow, o que falhou. O estado das CHGs não é consultado.";

const WAITING = {
  columns: ["Repositório", "Release / branch", "Idade", "CHGs", "Agendamento", "Run"],
  template: "130px minmax(0,1fr) 70px 130px 120px 90px",
  minWidth: 760,
} as const;
const ANOMALIES = {
  columns: ["Repositório", "PR", "Origem → destino", "Autor", "Aberto em", "Motivo"],
  template: "110px 70px minmax(0,1.1fr) 90px 128px minmax(0,1.2fr)",
  minWidth: 980,
} as const;
const FAILURES = {
  columns: ["Repositório", "Release / branch", "Criado em", "Gate", "Run"],
  template: "130px minmax(0,1fr) 140px minmax(0,1.2fr) 90px",
  minWidth: 760,
} as const;
const EXISTING = {
  columns: ["Repositório", "Release / branch", "PRs", "Run"],
  template: "130px minmax(0,1fr) minmax(0,1fr) 90px",
  minWidth: 640,
} as const;
const READINGS = {
  columns: ["Repositório", "Leitura", "Motivo"],
  template: "130px 160px minmax(0,1fr)",
  minWidth: 520,
} as const;

const EXISTING_EMPTY: WorkEmptyWording = {
  title: "Nenhum aviso deste tipo",
  body: "No recorte de annotations do snapshot.",
  clearLabel: null,
};

function instantOrDash(raw: string | null): string {
  return formatWorkInstant(raw) ?? WORK_DASH;
}

function OutLink({ link }: { link: PipelineLink }) {
  return <WorkExternalLink href={link.href}>{link.text}</WorkExternalLink>;
}

/**
 * One panel of table E: its title and the line beside it, then the count
 * line and the table, or the empty block when it has no row.
 */
function PipelinePanel({
  id,
  title,
  subtitle,
  status,
  rows,
  empty,
  table,
  children,
}: {
  id: string;
  title: string;
  subtitle: string | null;
  status: WorkStatusDisplay;
  rows: number;
  empty: WorkEmptyWording;
  table: { columns: readonly string[]; template: string; minWidth: number };
  children: React.ReactNode;
}) {
  const headingId = `pipeline-panel-${id}`;
  return (
    <section data-pipeline-panel={id} aria-labelledby={headingId} className="mt-2.5 flex flex-col gap-2.5">
      <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1">
        <h2 id={headingId} className="m-0 text-[16px] font-semibold tracking-[-0.01em]">
          {title}
        </h2>
        {subtitle !== null ? (
          <span data-pipeline-subtitle className="text-[12.5px] text-[var(--text-2)]">
            {subtitle}
          </span>
        ) : null}
      </div>
      {rows > 0 ? (
        <>
          <div data-work-count-line className="text-[12.5px] text-[var(--text-2)]">
            {status.countLine}
          </div>
          <WorkTable label={title} columns={table.columns} template={table.template} minWidth={table.minWidth}>
            {children}
          </WorkTable>
        </>
      ) : (
        <WorkEmptyBlock wording={empty} />
      )}
    </section>
  );
}

function WaitingRow({ row, muted }: { row: PipelineWaitingRow; muted: boolean }) {
  return (
    <WorkTableRow template={WAITING.template} muted={muted} data-pipeline-row={row.key}>
      <WorkTableCell mono>{row.repo}</WorkTableCell>
      <WorkTableCell>
        <span className="font-medium">{row.head}</span>
      </WorkTableCell>
      <WorkTableCell mono>{row.age}</WorkTableCell>
      <WorkTableCell mono>{row.changes}</WorkTableCell>
      <WorkTableCell>{row.schedule}</WorkTableCell>
      <WorkTableCell>
        <OutLink link={row.run} />
      </WorkTableCell>
    </WorkTableRow>
  );
}

function AnomalyRow({ row, muted }: { row: PipelineAnomalyRow; muted: boolean }) {
  return (
    <WorkTableRow template={ANOMALIES.template} muted={muted} data-pipeline-row={row.key}>
      <WorkTableCell mono>{row.repo}</WorkTableCell>
      <WorkTableCell>
        <OutLink link={row.pr} />
      </WorkTableCell>
      <WorkTableCell>{row.route}</WorkTableCell>
      <WorkTableCell>{row.author}</WorkTableCell>
      <WorkTableCell mono>{instantOrDash(row.openedAt)}</WorkTableCell>
      <WorkTableCell>{row.reason}</WorkTableCell>
    </WorkTableRow>
  );
}

function FailureRow({ row, muted }: { row: PipelineFailureRow; muted: boolean }) {
  return (
    <WorkTableRow template={FAILURES.template} muted={muted} data-pipeline-row={row.key}>
      <WorkTableCell mono>{row.repo}</WorkTableCell>
      <WorkTableCell>
        <span className="font-medium">{row.head}</span>
      </WorkTableCell>
      <WorkTableCell mono>{instantOrDash(row.createdAt)}</WorkTableCell>
      <WorkTableCell>
        <span>{row.gate}</span>
        {row.gateNote !== null ? (
          <div data-pipeline-gate-note className="mt-0.5 text-[12px] text-[var(--text-2)]">
            {row.gateNote}
          </div>
        ) : null}
      </WorkTableCell>
      <WorkTableCell>
        <OutLink link={row.run} />
      </WorkTableCell>
    </WorkTableRow>
  );
}

function ExistingPrRow({ row, muted }: { row: PipelineExistingPrRow; muted: boolean }) {
  return (
    <WorkTableRow template={EXISTING.template} muted={muted} data-pipeline-row={row.key}>
      <WorkTableCell mono>{row.repo}</WorkTableCell>
      <WorkTableCell>
        <span className="font-medium">{row.head}</span>
      </WorkTableCell>
      <WorkTableCell>
        <span className="flex flex-wrap gap-x-2.5 gap-y-1">
          {row.prs.map((pr, index) => (
            <OutLink key={`${index}:${pr.text}`} link={pr} />
          ))}
        </span>
      </WorkTableCell>
      <WorkTableCell>
        <OutLink link={row.run} />
      </WorkTableCell>
    </WorkTableRow>
  );
}

function ReadingRow({ row, muted }: { row: PipelineReadingRow; muted: boolean }) {
  return (
    <WorkTableRow template={READINGS.template} muted={muted} data-pipeline-row={row.key}>
      <WorkTableCell mono>{row.repo}</WorkTableCell>
      <WorkTableCell>{row.reading}</WorkTableCell>
      <WorkTableCell>{row.reason}</WorkTableCell>
    </WorkTableRow>
  );
}

function PipelinePanels({
  source,
  snapshot,
  generatedAt,
}: {
  source: PipelineSource | null;
  snapshot: WorkSnapshotResult;
  generatedAt: string | null;
}) {
  const historical = snapshot.state === "historical";
  const view = buildPipelineView(source, generatedAt);
  const status = describeWorkStatus(source, { historical });
  const muted = status.isHistorical;
  const panelStatus = (rows: number) => describeWorkStatus(source, { historical, total: rows });
  const emptyOf = (rows: number) => describeWorkEmptyBlock(panelStatus(rows), { total: rows });

  return (
    <section data-screen-label="Esteira" className="flex flex-col gap-[18px]">
      <div className="flex flex-col gap-3">
        {/* The panels are views over one source, so the screen has one status line and no
            left-the-scope sentence, as the design draws it; no filter, no source link. */}
        <WorkStatusLine status={status} leftScopeText={null} sourceUrl={null} sourceLabel="" />
        {status.note !== null ? <WorkNoteBox>{status.note}</WorkNoteBox> : null}
      </div>
      <PipelinePanel
        id="waiting"
        title="Runs em waiting"
        subtitle="mais antigos primeiro"
        status={panelStatus(view.waiting.length)}
        rows={view.waiting.length}
        empty={emptyOf(view.waiting.length)}
        table={WAITING}
      >
        {view.waiting.map((row) => (
          <WaitingRow key={row.key} row={row} muted={muted} />
        ))}
      </PipelinePanel>
      <PipelinePanel
        id="anomalies"
        title="Anomalias de gitflow"
        subtitle="PRs para main · mais novos primeiro"
        status={panelStatus(view.anomalies.length)}
        rows={view.anomalies.length}
        empty={emptyOf(view.anomalies.length)}
        table={ANOMALIES}
      >
        {view.anomalies.map((row) => (
          <AnomalyRow key={row.key} row={row} muted={muted} />
        ))}
      </PipelinePanel>
      <PipelinePanel
        id="failures"
        title="Falhas recentes"
        // Without an instant to measure against, every failed run is listed, so the
        // window is not claimed.
        subtitle={
          view.reference !== null
            ? "últimos 14 dias · seis runs mais novos de cada repositório"
            : "seis runs mais novos de cada repositório"
        }
        status={panelStatus(view.failures.length)}
        rows={view.failures.length}
        empty={emptyOf(view.failures.length)}
        table={FAILURES}
      >
        {view.failures.map((row) => (
          <FailureRow key={row.key} row={row} muted={muted} />
        ))}
      </PipelinePanel>
      <PipelinePanel
        id="existing-prs"
        title="Já existe PR aberto"
        subtitle="runs com sucesso que avisaram que já havia PR aberto"
        status={panelStatus(view.existingPrs.length)}
        rows={view.existingPrs.length}
        empty={status.isNotCollected ? emptyOf(0) : EXISTING_EMPTY}
        table={EXISTING}
      >
        {view.existingPrs.map((row) => (
          <ExistingPrRow key={row.key} row={row} muted={muted} />
        ))}
      </PipelinePanel>
      {view.readings !== null ? (
        <PipelinePanel
          id="readings"
          title="Leituras não confirmadas"
          subtitle={view.budgetLine}
          status={panelStatus(view.readings.length)}
          rows={view.readings.length}
          empty={emptyOf(view.readings.length)}
          table={READINGS}
        >
          {view.readings.map((row) => (
            <ReadingRow key={row.key} row={row} muted={muted} />
          ))}
        </PipelinePanel>
      ) : null}
    </section>
  );
}

/** Esteira: the pipeline source of the snapshot in the five panels of table E. */
export function PipelineScreen() {
  const snapshot = useWorkSnapshot();
  const data = snapshot.data;
  const source = (data?.sources?.pipeline ?? null) as PipelineSource | null;

  return (
    <WorkScreen label="Esteira">
      <WorkPageHeader crumb="Trabalho · GitHub" generatedAt={data?.generatedAt} title="Esteira" lead={LEAD} />
      <WorkSnapshotNotice snapshot={snapshot} />
      {data !== null ? <PipelinePanels source={source} snapshot={snapshot} generatedAt={data.generatedAt} /> : null}
    </WorkScreen>
  );
}
