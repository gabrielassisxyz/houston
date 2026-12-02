"use client";
import * as React from "react";
import { approvalSearchFields } from "@/lib/work-filter";
import type { SummaryApprovalRecord } from "@/lib/work-summary";
import { WorkExternalLink } from "./work-external-link";
import { orDash } from "./work-format";
import { WorkCellSecondLine, WorkSourceList } from "./work-source-list";
import { WorkTableCell } from "./work-table";

const COLUMNS = [
  "Número / tipo",
  "Descrição / referência",
  "Estado",
  "Prioridade",
  "Responsável",
  "Aberto em",
  "Atualizado em",
] as const;
const TEMPLATE = "120px minmax(300px,1fr) 108px 76px 88px 132px 132px";
const MIN_WIDTH = 1070;

function approvalCells(record: SummaryApprovalRecord) {
  return (
    <>
      <WorkTableCell mono>
        <WorkExternalLink href={record.link}>{record.number}</WorkExternalLink>
        <WorkCellSecondLine text={record.record_type} />
      </WorkTableCell>
      <WorkTableCell>
        <span className="font-medium">{orDash(record.title)}</span>
        <WorkCellSecondLine text={record.reference} prefix="Referência: " />
      </WorkTableCell>
      <WorkTableCell>{orDash(record.state)}</WorkTableCell>
      <WorkTableCell>{orDash(record.priority)}</WorkTableCell>
      <WorkTableCell>{orDash(record.assignee)}</WorkTableCell>
      <WorkTableCell mono>{orDash(record.opened_at)}</WorkTableCell>
      <WorkTableCell mono>{orDash(record.updated_at)}</WorkTableCell>
    </>
  );
}

/** Aprovações: the approvals waiting on the user, read only, filtered by `?q=`. */
export function ApprovalsScreen() {
  return (
    <WorkSourceList<SummaryApprovalRecord>
      title="Aprovações"
      lead="Solicitações de aprovação de qualquer tipo de registro que esperam por você. Nada é aprovado daqui."
      sourceKey="approvals"
      columns={COLUMNS}
      template={TEMPLATE}
      minWidth={MIN_WIDTH}
      searchFields={approvalSearchFields}
      renderCells={approvalCells}
    />
  );
}
