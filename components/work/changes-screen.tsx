"use client";
import * as React from "react";
import { changeSearchFields } from "@/lib/work-filter";
import type { SummaryChangeRecord } from "@/lib/work-summary";
import { WorkExternalLink } from "./work-external-link";
import { orDash } from "./work-format";
import { WorkCellSecondLine, WorkSourceList } from "./work-source-list";
import { WorkTableCell } from "./work-table";

const COLUMNS = [
  "Número",
  "Descrição",
  "Estado",
  "Prioridade",
  "Responsável",
  "Janela programada",
  "Atualizado em",
] as const;
const TEMPLATE = "104px minmax(260px,1fr) 96px 96px 84px 140px 132px";
const MIN_WIDTH = 1010;

function changeCells(record: SummaryChangeRecord) {
  return (
    <>
      <WorkTableCell mono>
        <WorkExternalLink href={record.link}>{record.number}</WorkExternalLink>
      </WorkTableCell>
      <WorkTableCell>
        <span className="font-medium">{orDash(record.title)}</span>
      </WorkTableCell>
      <WorkTableCell>{orDash(record.state)}</WorkTableCell>
      <WorkTableCell>{orDash(record.priority)}</WorkTableCell>
      <WorkTableCell>{orDash(record.assignee)}</WorkTableCell>
      <WorkTableCell mono>
        {orDash(record.window_start)}
        <WorkCellSecondLine text={record.window_end} prefix="até " />
      </WorkTableCell>
      <WorkTableCell mono>{orDash(record.updated_at)}</WorkTableCell>
    </>
  );
}

/** CHGs: the user's changes with their scheduled window, filtered by `?q=`. */
export function ChangesScreen() {
  return (
    <WorkSourceList<SummaryChangeRecord>
      title="CHGs"
      lead="Suas mudanças na fonte configurada, com a janela programada."
      sourceKey="changes"
      columns={COLUMNS}
      template={TEMPLATE}
      minWidth={MIN_WIDTH}
      searchFields={changeSearchFields}
      renderCells={changeCells}
    />
  );
}
