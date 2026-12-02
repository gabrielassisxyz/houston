"use client";
import * as React from "react";
import { useFrameCapabilities } from "@/components/shell/frame-capabilities";
import { useWorkSnapshot } from "@/hooks/use-work-snapshot";
import {
  LOAD_TRACK_MARKS,
  describeDispatchExpected,
  describeLoadDay,
  describeLoadSummary,
  type LoadDayRow,
} from "@/lib/work-load";
import { WORK_DASH, describeWorkStatus, type WorkEmptyBlock as WorkEmptyWording, type WorkStatusDisplay } from "@/lib/work-status";
import type { SummaryDailyLoadSource } from "@/lib/work-summary";
import { cn } from "@/lib/utils";
import { WorkEmptyBlock } from "./work-empty-block";
import { WorkNoteBox } from "./work-note-box";
import { WorkPairList } from "./work-pair-list";
import { WorkPageHeader, WorkScreen, WorkSnapshotNotice } from "./work-screen";
import { WorkStatusLine } from "./work-status-line";
import { WorkTable, WorkTableCell, WorkTableRow } from "./work-table";

const NOT_COLLECTED: WorkEmptyWording = {
  title: "Ainda não coletado",
  body: "Nenhuma tentativa utilizável até agora. Não dá para dizer se a carga rodou.",
  clearLabel: null,
};
const NO_SUMMARY: WorkEmptyWording = {
  title: "Nenhum resumo nesta coleta",
  body: "A coleta não trouxe o resumo do dia. Não dá para dizer se a carga rodou.",
  clearLabel: null,
};

const DAY_COLUMNS_TEMPLATE = "100px 104px 76px 76px 104px minmax(380px,1fr)";
const DAY_TABLE_MIN_WIDTH = 920;
const CLOCK_TICK_MS = 60_000;

/**
 * The current instant, renewed every minute, so a page left open past
 * midnight titles yesterday's load as the last cut collected without waiting
 * for a new snapshot.
 */
function useMinuteClock(): Date {
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), CLOCK_TICK_MS);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

function LoadStatusLine({ label, status }: { label: string | null; status: WorkStatusDisplay }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-[18px] gap-y-1.5 text-[12.5px] text-[var(--text-2)]">
      {label !== null ? (
        <span data-load-source-label className="font-mono">
          {label}
        </span>
      ) : null}
      <WorkStatusLine status={status} leftScopeText={null} sourceUrl={null} sourceLabel="" />
    </div>
  );
}

function ExpiredBanner({ command }: { command: string | null }) {
  return (
    <div
      role="status"
      data-load-expired
      className="flex flex-wrap items-baseline gap-x-[18px] gap-y-1.5 rounded-[8px] border border-[var(--border-strong)] px-3.5 py-3"
    >
      <strong data-load-expired-title className="font-semibold text-[var(--alert)]">
        ⊘ Sem dado de hoje
      </strong>
      <span>A sessão da AWS expirou. O que aparece abaixo é histórico e pode ter mudado.</span>
      {command !== null ? (
        <span data-load-renew="command" className="text-[var(--text-2)]">
          Renove no terminal:{" "}
          <code className="font-mono text-[12px] text-[var(--text)] [overflow-wrap:anywhere]">{command}</code>
        </span>
      ) : (
        <span data-load-renew="outside" className="text-[var(--text-2)]">
          Renove a sessão fora do Houston.
        </span>
      )}
    </div>
  );
}

function SummaryBlock({ source, now }: { source: SummaryDailyLoadSource; now: Date }) {
  if (source.summary === undefined) return <WorkEmptyBlock wording={NO_SUMMARY} />;
  const view = describeLoadSummary(source.summary, now);
  return (
    <div data-load-summary>
      <div data-load-day-label className="font-mono text-[12px] uppercase tracking-[0.06em] text-[var(--text-2)]">
        {view.dayLabel}
      </div>
      <p
        data-load-verdict
        data-day-status={view.dayStatus}
        className="mt-2.5 mb-0 text-[30px] font-semibold leading-[1.08] tracking-[-0.03em] min-[900px]:text-[44px]"
      >
        {view.verdict}
      </p>
      {view.sentence !== null ? (
        <p data-load-sentence className="mt-2.5 mb-0 max-w-[64ch] text-[var(--text-2)]">
          {view.sentence}
        </p>
      ) : null}
      <dl className="mt-[22px] mb-0 grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-x-6">
        {view.facts.map((fact) => (
          <div key={fact.key} data-load-fact={fact.key} className="border-t border-border py-3">
            <dt className="text-[12px] text-[var(--text-2)]">{fact.label}</dt>
            <dd data-load-fact-value className="m-0 mt-[3px] font-mono text-[17px] font-medium tabular-nums">
              {fact.value}
            </dd>
            {fact.sub !== null ? (
              <dd data-load-fact-sub className="m-0 mt-0.5 text-[12px] text-[var(--text-2)]">
                {fact.sub}
              </dd>
            ) : null}
          </div>
        ))}
      </dl>
    </div>
  );
}

const TRACK_HEADER = (
  <div className="relative h-4 font-mono text-[11px] font-normal">
    <span className="sr-only">Linha do tempo de 00h a 10h</span>
    {LOAD_TRACK_MARKS.map((mark) => (
      <span
        key={mark.label}
        aria-hidden="true"
        className={cn("absolute", mark.percent > 0 && "-translate-x-1/2")}
        style={{ left: `${mark.percent}%` }}
      >
        {mark.label}
      </span>
    ))}
  </div>
);

const DAY_COLUMNS: readonly React.ReactNode[] = ["Dia", "Estado do Glue", "Início", "Fim", "Duração", TRACK_HEADER];

function LoadTrack({ row }: { row: LoadDayRow }) {
  const bar = row.bar;
  const barEnd = bar === null ? 0 : bar.leftPercent + bar.widthPercent;
  return (
    <div data-load-track className="relative h-[14px]">
      <span aria-hidden="true" className="absolute inset-x-0 top-[6px] h-px bg-border" />
      {LOAD_TRACK_MARKS.filter((mark) => mark.percent > 0).map((mark) => (
        <span
          key={mark.label}
          aria-hidden="true"
          className="absolute inset-y-0 border-l border-dashed border-[var(--border-strong)]"
          style={{ left: `${mark.percent}%` }}
        />
      ))}
      {bar !== null && bar.visible ? (
        <span
          aria-hidden="true"
          data-load-bar
          data-left={bar.leftPercent}
          data-width={bar.widthPercent}
          data-open-ended={bar.openEnded ? "" : undefined}
          className="absolute top-[3px] h-2 rounded-[2px] bg-[var(--text)]"
          style={{ left: `${bar.leftPercent}%`, width: bar.openEnded ? "2px" : `${bar.widthPercent}%` }}
        />
      ) : null}
      {row.afterLimitNote !== null ? (
        <span
          data-load-after-limit={row.noteSide}
          className="absolute top-[-2px] whitespace-nowrap font-sans text-[12px]"
          style={
            row.noteSide === "after"
              ? { left: `calc(${barEnd}% + 8px)` }
              : { right: `calc(${100 - (bar?.leftPercent ?? 100)}% + 8px)` }
          }
        >
          {row.afterLimitNote}
        </span>
      ) : null}
    </div>
  );
}

function DayCell({ heavy, children }: { heavy: boolean; children: React.ReactNode }) {
  return (
    <WorkTableCell mono>
      <span className={heavy ? "font-semibold" : "font-normal"}>{children}</span>
    </WorkTableCell>
  );
}

function DaysBlock({ source }: { source: SummaryDailyLoadSource }) {
  const headingId = React.useId();
  const rows = source.days.map(describeLoadDay);
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="m-0 mb-1 text-[16px] font-semibold tracking-[-0.01em]">
        Últimas 5 cargas
      </h2>
      <p className="mt-0 mb-3 text-[12.5px] text-[var(--text-2)]">
        Primeiro início de cada dia. Esperado de terça a sábado: início até 05:00, fim até 09:00.
      </p>
      {rows.length === 0 ? (
        <p data-load-days-empty className="m-0 text-[var(--text-2)]">
          {WORK_DASH}
        </p>
      ) : (
        <WorkTable label="Últimas 5 cargas" columns={DAY_COLUMNS} template={DAY_COLUMNS_TEMPLATE} minWidth={DAY_TABLE_MIN_WIDTH}>
          {rows.map((row) => (
            <WorkTableRow
              key={row.date}
              template={DAY_COLUMNS_TEMPLATE}
              data-load-day={row.date}
              data-after-limit={row.afterLimit ? "" : undefined}
            >
              <DayCell heavy={row.afterLimit}>{row.dateLabel}</DayCell>
              <DayCell heavy={row.afterLimit}>{row.state}</DayCell>
              <DayCell heavy={row.afterLimit}>{row.start}</DayCell>
              <DayCell heavy={row.afterLimit}>{row.end}</DayCell>
              <DayCell heavy={row.afterLimit}>{row.duration}</DayCell>
              <WorkTableCell>
                <LoadTrack row={row} />
              </WorkTableCell>
            </WorkTableRow>
          ))}
        </WorkTable>
      )}
    </section>
  );
}

function PairsSection({
  title,
  note,
  noteClassName,
  pairs,
  dataName,
}: {
  title: string;
  note: string | null;
  noteClassName?: string;
  pairs: readonly { label: string; value: string }[];
  dataName: string;
}) {
  const headingId = React.useId();
  return (
    <section aria-labelledby={headingId} data-load-pairs={dataName} className="min-w-0 flex-[1_1_320px]">
      <h2 id={headingId} className="m-0 mb-1 text-[16px] font-semibold tracking-[-0.01em]">
        {title}
      </h2>
      {note !== null ? (
        <p data-load-pairs-note className={cn("mt-0 mb-2.5 text-[12.5px]", noteClassName ?? "text-[var(--text-2)]")}>
          {note}
        </p>
      ) : null}
      {pairs.length === 0 ? (
        <p data-load-pairs-empty className="m-0 text-[var(--text-2)]">
          {WORK_DASH}
        </p>
      ) : (
        <WorkPairList pairs={pairs} label={title} />
      )}
    </section>
  );
}

function LoadBody({
  source,
  status,
  now,
  renewCommand,
}: {
  source: SummaryDailyLoadSource | null;
  status: WorkStatusDisplay;
  now: Date;
  renewCommand: string | null;
}) {
  // The banner stands in for table A's note on this screen, and only while the
  // snapshot itself was read; a historical snapshot has its own banner above.
  const expired = status.state === "auth_expired";
  const dispatchNote = source === null ? null : describeDispatchExpected(source.dispatch_expected);
  return (
    <section data-screen-label="Carga diária" className="flex flex-col gap-[26px]">
      {expired ? <ExpiredBanner command={renewCommand} /> : null}
      {!expired && status.note !== null ? <WorkNoteBox>{status.note}</WorkNoteBox> : null}
      {source === null || status.isNotCollected ? (
        <WorkEmptyBlock wording={NOT_COLLECTED} />
      ) : (
        <div className="flex flex-col gap-9">
          <SummaryBlock source={source} now={now} />
          <DaysBlock source={source} />
          <div className="flex flex-wrap gap-x-11 gap-y-8">
            <PairsSection
              title="Disparo"
              note={dispatchNote}
              noteClassName={source.dispatch_expected === false ? "font-medium text-[var(--text)]" : undefined}
              pairs={source.dispatch}
              dataName="dispatch"
            />
            <PairsSection
              title="Alarmes da SFN"
              note="Informativos; não afetam o estado da carga."
              pairs={source.alarms}
              dataName="alarms"
            />
          </div>
        </div>
      )}
    </section>
  );
}

function sourceLabelOf(source: SummaryDailyLoadSource | null): string | null {
  const label = source?.label;
  return typeof label === "string" && label.trim() !== "" ? label : null;
}

/** Carga diária: the daily load of the snapshot, worded by Rules table F. */
export function LoadScreen() {
  const snapshot = useWorkSnapshot();
  const { caps } = useFrameCapabilities();
  const now = useMinuteClock();
  const data = snapshot.data;
  const source = (data?.sources?.daily_load ?? null) as SummaryDailyLoadSource | null;
  const status =
    data !== null ? describeWorkStatus(source, { historical: snapshot.state === "historical", total: 0 }) : null;

  return (
    <WorkScreen label="Carga diária">
      <WorkPageHeader
        crumb="Trabalho · AWS · horários de São Paulo"
        generatedAt={data?.generatedAt}
        title="Carga diária"
        meta={status !== null ? <LoadStatusLine label={sourceLabelOf(source)} status={status} /> : null}
      />
      <WorkSnapshotNotice snapshot={snapshot} />
      {status !== null ? (
        <LoadBody source={source} status={status} now={now} renewCommand={caps.workRenewCommand} />
      ) : null}
    </WorkScreen>
  );
}
