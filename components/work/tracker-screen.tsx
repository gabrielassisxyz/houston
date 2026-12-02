"use client";
import * as React from "react";
import Link from "next/link";
import { useWorkSnapshot } from "@/hooks/use-work-snapshot";
import { filterRecords, ritmSearchFields, trackerSearchFields, type SearchField } from "@/lib/work-filter";
import { describeWorkEmptyBlock, describeWorkStatus } from "@/lib/work-status";
import type { SummaryRitmRecord, SummarySource, SummaryTrackerRecord } from "@/lib/work-summary";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { RelatedCell } from "./tracker-links";
import { useTrackerLinks } from "./use-tracker-links";
import { useWorkListUrl } from "./use-work-list-url";
import { WorkEmptyBlock } from "./work-empty-block";
import { WorkExternalLink } from "./work-external-link";
import { WorkFilterBox } from "./work-filter-box";
import { orDash } from "./work-format";
import { WorkNoteBox } from "./work-note-box";
import { WorkPageHeader, WorkScreen, WorkSnapshotNotice } from "./work-screen";
import { WorkStatusLabel } from "./work-status-line";
import { WorkTable, WorkTableCell, WorkTableRow } from "./work-table";

type Layout = { columns: readonly string[]; template: string; minWidth: number };

const STORIES: Layout = {
  columns: ["Número", "Título", "Estado", "Sprint", "Prioridade", "Qualidade", "Relacionados", "Atualizado em"],
  template: "120px minmax(0,1fr) 130px 76px 76px 70px 190px 150px",
  minWidth: 1040,
};
const ITEMS: Layout = {
  columns: ["Número", "Título", "Estado", "Sprint", "Prioridade", "Atualizado em"],
  template: "120px minmax(0,1fr) 120px 84px 84px 150px",
  minWidth: 860,
};
const RITMS: Layout = {
  columns: ["Número", "Item de catálogo", "Estado", "Aberta em", "Atualizado em"],
  template: "120px minmax(0,1fr) 170px 150px 150px",
  minWidth: 820,
};

const ITEM_PANELS = [
  { anchor: "tracker-bugs", title: "Bugs", sourceKey: "work_tracker_bugs" },
  { anchor: "tracker-tasks", title: "Tarefas", sourceKey: "work_tracker_tasks" },
  { anchor: "tracker-subtasks", title: "Subtarefas", sourceKey: "work_tracker_subtasks" },
] as const;

type Row<R> = { record: R; muted: boolean };

/**
 * One panel of table D: its heading with its own state, the note of that
 * state, then its count line and table, or its empty block.
 */
function TrackerPanel<R extends { key: string }>({
  anchor,
  title,
  source,
  historical,
  query,
  onClear,
  layout,
  fieldsOf,
  renderRow,
}: {
  anchor: string;
  title: string;
  source: SummarySource<R> | null;
  historical: boolean;
  query: string;
  onClear: () => void;
  layout: Layout;
  fieldsOf: (record: R) => readonly SearchField[];
  renderRow: (row: Row<R>) => React.ReactNode;
}) {
  const records = source?.records ?? [];
  const rows = filterRecords(records, query, fieldsOf);
  const status = describeWorkStatus(source, { historical, total: records.length, shown: rows.length });
  const empty = rows.length === 0 ? describeWorkEmptyBlock(status, { total: records.length, filter: query }) : null;
  return (
    <section id={anchor} aria-labelledby={`${anchor}-title`} data-tracker-panel={anchor} className="mt-2.5 flex flex-col gap-2.5">
      <div data-work-status={status.state} className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1 text-[12.5px]">
        <h2 id={`${anchor}-title`} className="m-0 text-[16px] font-semibold tracking-[-0.01em] text-[var(--text)]">
          {title}
        </h2>
        <WorkStatusLabel status={status} />
      </div>
      {status.note !== null ? <WorkNoteBox>{status.note}</WorkNoteBox> : null}
      {empty === null ? (
        <>
          <div data-work-count-line className="text-[12.5px] text-[var(--text-2)]">
            {status.countLine}
          </div>
          <WorkTable label={title} columns={layout.columns} template={layout.template} minWidth={layout.minWidth}>
            {rows.map((record) => (
              <React.Fragment key={record.key}>{renderRow({ record, muted: status.isHistorical })}</React.Fragment>
            ))}
          </WorkTable>
        </>
      ) : (
        <WorkEmptyBlock wording={empty} onClear={onClear} />
      )}
    </section>
  );
}

function RelatedText({ cell }: { cell: RelatedCell }) {
  return (
    <span data-related-cell={cell.state} title={cell.tooltip ?? undefined} aria-busy={cell.state === "loading" || undefined}>
      {cell.text}
    </span>
  );
}

function NumberCell({ record }: { record: { number: string; link: string | null } }) {
  return (
    <WorkTableCell mono>
      <WorkExternalLink href={record.link}>{record.number}</WorkExternalLink>
    </WorkTableCell>
  );
}

function StoryRow({ record, muted, related }: Row<SummaryTrackerRecord> & { related: RelatedCell }) {
  return (
    <WorkTableRow template={STORIES.template} muted={muted} data-record-key={record.key}>
      <NumberCell record={record} />
      <WorkTableCell>
        <span className="font-medium">{record.title}</span>
      </WorkTableCell>
      <WorkTableCell>{orDash(record.state)}</WorkTableCell>
      <WorkTableCell>{orDash(record.sprint)}</WorkTableCell>
      <WorkTableCell>{orDash(record.priority)}</WorkTableCell>
      <WorkTableCell>{orDash(record.quality)}</WorkTableCell>
      <WorkTableCell>
        <RelatedText cell={related} />
      </WorkTableCell>
      <WorkTableCell mono>{orDash(record.updated_at)}</WorkTableCell>
    </WorkTableRow>
  );
}

function ItemRow({ record, muted }: Row<SummaryTrackerRecord>) {
  return (
    <WorkTableRow template={ITEMS.template} muted={muted} data-record-key={record.key}>
      <NumberCell record={record} />
      <WorkTableCell>
        <span className="font-medium">{record.title}</span>
      </WorkTableCell>
      <WorkTableCell>{orDash(record.state)}</WorkTableCell>
      <WorkTableCell>{orDash(record.sprint)}</WorkTableCell>
      <WorkTableCell>{orDash(record.priority)}</WorkTableCell>
      <WorkTableCell mono>{orDash(record.updated_at)}</WorkTableCell>
    </WorkTableRow>
  );
}

function RitmRow({ record, muted }: Row<SummaryRitmRecord>) {
  return (
    <WorkTableRow template={RITMS.template} muted={muted} data-record-key={record.key}>
      <NumberCell record={record} />
      <WorkTableCell>
        <span className="font-medium">{orDash(record.catalog_item)}</span>
      </WorkTableCell>
      <WorkTableCell>{orDash(record.state)}</WorkTableCell>
      <WorkTableCell mono>{orDash(record.opened_at)}</WorkTableCell>
      <WorkTableCell mono>{orDash(record.updated_at)}</WorkTableCell>
    </WorkTableRow>
  );
}

// What the Relacionados cell shows is searched like any other cell; a dash
// or a request still in flight is not text the story holds.
function relatedSearchText(cell: RelatedCell): SearchField[] {
  return cell.state === "found" ? [cell.text] : [];
}

/**
 * Work tracker: five panels of table D, each stating its own source's state;
 * the screen has no status line of its own. Filtered by `?q=`.
 */
export function TrackerScreen() {
  const snapshot = useWorkSnapshot();
  const { query, setQuery, clearQuery } = useWorkListUrl();
  const data = snapshot.data;
  const historical = snapshot.state === "historical";
  const sources = data?.sources;
  const stories = sources?.work_tracker_stories ?? null;
  const relatedOf = useTrackerLinks((stories?.records ?? []).map((record) => record.number));
  const common = { historical, query, onClear: clearQuery };

  return (
    <WorkScreen label="Work tracker">
      <WorkPageHeader
        crumb="Trabalho · ServiceNow · work tracker"
        generatedAt={data?.generatedAt}
        title="Work tracker"
        lead="Itens abertos atribuídos a você. Minhas RITMs inclui as ativas e as encerradas nos últimos 30 dias."
        filter={
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/work/draft"
              data-work-action
              className={cn(
                buttonVariants({ variant: "outline" }),
                "h-auto rounded-[8px] border-[var(--border-strong)] bg-[var(--surface)] px-3 py-[7px] text-[13px] font-medium text-[var(--text)]",
              )}
            >
              Preparar item →
            </Link>
            {data !== null ? (
              <WorkFilterBox value={query} placeholder="Número, tipo, descrição, responsável..." onChange={setQuery} />
            ) : null}
          </div>
        }
      />
      <WorkSnapshotNotice snapshot={snapshot} />
      {sources ? (
        <>
          <TrackerPanel
            anchor="tracker-stories"
            title="Histórias"
            source={stories}
            layout={STORIES}
            fieldsOf={(record) => trackerSearchFields(record, relatedSearchText(relatedOf(record.number)))}
            renderRow={(row) => <StoryRow {...row} related={relatedOf(row.record.number)} />}
            {...common}
          />
          {ITEM_PANELS.map((panel) => (
            <TrackerPanel
              key={panel.anchor}
              anchor={panel.anchor}
              title={panel.title}
              source={sources[panel.sourceKey] ?? null}
              layout={ITEMS}
              fieldsOf={(record) => trackerSearchFields(record)}
              renderRow={(row) => <ItemRow {...row} />}
              {...common}
            />
          ))}
          <TrackerPanel
            anchor="tracker-ritms"
            title="Minhas RITMs"
            source={sources.ritms ?? null}
            layout={RITMS}
            fieldsOf={ritmSearchFields}
            renderRow={(row) => <RitmRow {...row} />}
            {...common}
          />
        </>
      ) : null}
    </WorkScreen>
  );
}
