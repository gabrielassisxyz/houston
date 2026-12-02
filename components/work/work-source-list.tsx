"use client";
import * as React from "react";
import { useWorkSnapshot, type WorkSnapshotResult } from "@/hooks/use-work-snapshot";
import { describeWorkComparison } from "@/lib/work-compare";
import { filterRecords, type SearchField } from "@/lib/work-filter";
import { describeWorkEmptyBlock, describeWorkStatus } from "@/lib/work-status";
import type { SummarySource } from "@/lib/work-summary";
import { useWorkListUrl } from "./use-work-list-url";
import { WorkEmptyBlock } from "./work-empty-block";
import { WorkFilterBox } from "./work-filter-box";
import { WorkNoteBox } from "./work-note-box";
import { WorkPageHeader, WorkScreen, WorkSnapshotNotice } from "./work-screen";
import { WorkStatusLine } from "./work-status-line";
import { WorkTable, WorkTableRow } from "./work-table";

const CRUMB = "Trabalho · ServiceNow";
const SOURCE_LABEL = "Abrir fonte no ServiceNow ↗";
const FILTER_PLACEHOLDER = "Número, tipo, descrição, responsável...";

/** A record of a one-panel ServiceNow list: what the panel needs to key and filter its rows. */
export interface WorkSourceRecord {
  key: string;
}

export interface WorkSourceListProps<R extends WorkSourceRecord> {
  /** The screen's title, its landmark name and its panel's label. */
  title: string;
  lead: string;
  /** Key into the snapshot's sources and its comparison, for example `approvals`. */
  sourceKey: string;
  /** The column headers of Rules table D, in order. */
  columns: readonly string[];
  /** CSS `grid-template-columns` shared by the header and every row. */
  template: string;
  minWidth: number;
  /** The fields Rules table B searches for this screen. */
  searchFields: (record: R) => readonly SearchField[];
  /** One row's cells, as `WorkTableCell`s. */
  renderCells: (record: R) => React.ReactNode;
}

/**
 * The second line of a cell, in secondary text and never in the mono face of
 * the cell above it. A blank or missing value draws no line at all.
 */
export function WorkCellSecondLine({ text, prefix = "" }: { text: string | null | undefined; prefix?: string }) {
  if (typeof text !== "string" || text.trim() === "") return null;
  return (
    <div data-work-second-line className="mt-0.5 font-sans text-[12px] font-normal text-[var(--text-2)]">
      {prefix}
      {text}
    </div>
  );
}

function WorkSourcePanel<R extends WorkSourceRecord>({
  list,
  source,
  snapshot,
  query,
  onClear,
}: {
  list: WorkSourceListProps<R>;
  source: SummarySource<R> | null;
  snapshot: WorkSnapshotResult;
  query: string;
  onClear: () => void;
}) {
  const historical = snapshot.state === "historical";
  const records = source?.records ?? [];
  const rows = filterRecords(records, query, list.searchFields);
  const status = describeWorkStatus(source, { historical, total: records.length, shown: rows.length });
  const comparison = describeWorkComparison(source, snapshot.data?.comparison, list.sourceKey, { historical });
  const empty = rows.length === 0 ? describeWorkEmptyBlock(status, { total: records.length, filter: query }) : null;

  return (
    <section data-screen-label={list.title} className="flex flex-col gap-[18px]">
      <WorkStatusLine
        status={status}
        leftScopeText={comparison.leftScopeText}
        sourceUrl={source?.source_url}
        sourceLabel={SOURCE_LABEL}
      />
      {status.note !== null ? <WorkNoteBox>{status.note}</WorkNoteBox> : null}
      {empty === null ? (
        // The design draws the count line over a table only: an empty block
        // already says what the count line would.
        <div className="mt-1.5 flex flex-col gap-2.5">
          <div data-work-count-line className="text-[12.5px] text-[var(--text-2)]">
            {status.countLine}
          </div>
          <WorkTable label={list.title} columns={list.columns} template={list.template} minWidth={list.minWidth}>
            {rows.map((record) => (
              <WorkTableRow
                key={record.key}
                template={list.template}
                muted={status.isHistorical}
                data-record-key={record.key}
              >
                {list.renderCells(record)}
              </WorkTableRow>
            ))}
          </WorkTable>
        </div>
      ) : (
        <WorkEmptyBlock wording={empty} onClear={onClear} />
      )}
    </section>
  );
}

/**
 * A work screen with one ServiceNow source and one panel, the list template
 * of the design: title, lead, filter, status line and note, then the panel's
 * count line and table, or its empty block. The filter lives in `?q=`.
 */
export function WorkSourceList<R extends WorkSourceRecord>(props: WorkSourceListProps<R>) {
  const snapshot = useWorkSnapshot();
  const { query, setQuery, clearQuery } = useWorkListUrl();
  const data = snapshot.data;
  const sources = data?.sources as unknown as Record<string, SummarySource<R> | undefined> | undefined;
  const source = sources?.[props.sourceKey] ?? null;

  return (
    <WorkScreen label={props.title}>
      <WorkPageHeader
        crumb={CRUMB}
        generatedAt={data?.generatedAt}
        title={props.title}
        lead={props.lead}
        filter={
          data !== null ? <WorkFilterBox value={query} placeholder={FILTER_PLACEHOLDER} onChange={setQuery} /> : null
        }
      />
      <WorkSnapshotNotice snapshot={snapshot} />
      {data !== null ? (
        <WorkSourcePanel list={props} source={source} snapshot={snapshot} query={query} onClear={clearQuery} />
      ) : null}
    </WorkScreen>
  );
}
