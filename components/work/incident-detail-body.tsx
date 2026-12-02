"use client";
import * as React from "react";
import type { DetailNote, DetailNoteKind, DetailPair } from "@/lib/snapshot-detail";
import { incidentTypeLabel } from "@/lib/work-filter";
import type { WorkStatusDisplay } from "@/lib/work-status";
import type { IncidentDetailResponse, ShapedIncidentDetail } from "@/lib/work-summary";
import { cn } from "@/lib/utils";
import { WorkExternalLink } from "./work-external-link";
import { orDash } from "./work-format";
import { WorkPairList } from "./work-pair-list";

const TONE_CLASS = {
  muted: "text-[var(--text-2)]",
  primary: "text-[var(--text)]",
  alert: "text-[var(--alert)]",
} as const;

const NOTE_KIND_LABELS: Readonly<Record<DetailNoteKind, string>> = {
  work: "Anotações de trabalho",
  system: "Mensagem de sistema",
  opening: "Mensagem inicial",
};

const TASK_COLUMNS = ["Número", "Descrição", "Estado", "Grupo", "Responsável", "Atualizado em"] as const;

// Notes a reader chose to reveal stay revealed for that incident while the
// document lives, across the queue and the way back.
const revealedNotes = new Set<string>();

/** A note's instant in the browser's time, as the exported list times read: "19/11/2026 08:40:00". */
function formatNoteTime(raw: string): string {
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return date
    .toLocaleString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
    .replace(", ", " ");
}

function SectionTitle({ children, meta }: { children: React.ReactNode; meta?: React.ReactNode }) {
  return (
    <h2 className="m-0 text-[16px] font-semibold tracking-[-0.01em]">
      {children}
      {meta !== undefined && meta !== "" ? (
        <span data-section-meta className="ml-1.5 text-[12.5px] font-normal tracking-normal text-[var(--text-2)]">
          {meta}
        </span>
      ) : null}
    </h2>
  );
}

function SideTitle({ children, meta }: { children: React.ReactNode; meta?: string }) {
  return (
    <h2 className="m-0 mb-2 text-[13.5px] font-semibold">
      {children}
      {meta !== undefined ? (
        <span data-section-meta className="ml-1.5 text-[12px] font-normal text-[var(--text-2)]">
          {meta}
        </span>
      ) : null}
    </h2>
  );
}

function EmptyLine({ children }: { children: React.ReactNode }) {
  return <p className="m-0 border-t border-border pt-2.5 text-[var(--text-2)]">{children}</p>;
}

function TruncatedMark({ list, truncated }: { list: string; truncated: readonly string[] | undefined }) {
  if (!truncated?.includes(list)) return null;
  return (
    <p data-truncated={list} className="m-0 mt-2 text-[12px] text-[var(--text-2)]">
      Lista truncada
    </p>
  );
}

function attributePairs(incident: IncidentDetailResponse): DetailPair[] {
  const exported = incident.detail?.attributes;
  if (exported !== undefined && exported.length > 0) return exported;
  return [
    { label: "Tipo", value: incidentTypeLabel(incident.type) },
    { label: "Estado", value: orDash(incident.state) },
    { label: "Prioridade", value: orDash(incident.priority) },
    { label: "Atribuído a", value: orDash(incident.assignee) },
  ];
}

function IncidentHeader({ incident, status }: { incident: IncidentDetailResponse; status: WorkStatusDisplay }) {
  const pairs = attributePairs(incident);
  return (
    <header data-incident-header>
      <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1 font-mono text-[12px] text-[var(--text-2)]">
        <span data-incident-number>{incident.number}</span>
        <span
          data-work-status-label
          data-tone={status.tone}
          className={cn(TONE_CLASS[status.tone], status.weight === "semibold" ? "font-semibold" : "font-normal")}
        >
          {status.glyph} {status.label}
        </span>
      </div>
      <h1 className="mt-2 mb-0 text-[30px] font-semibold leading-[1.1] tracking-[-0.025em] text-balance">{incident.title}</h1>
      <div data-incident-times className="mt-2 font-mono text-[12px] text-[var(--text-2)]">
        Aberto em {orDash(incident.opened_at)} · Atualizado em {orDash(incident.updated_at)}
      </div>
      <dl
        data-incident-attributes
        className="m-0 mt-[18px] flex flex-wrap gap-x-10 gap-y-3.5 border-y border-border py-3.5"
      >
        {pairs.map((pair, index) => (
          <div key={`${index}:${pair.label}`} data-attribute>
            <dt className="text-[11.5px] text-[var(--text-2)]">{pair.label}</dt>
            <dd className="m-0 mt-0.5 font-semibold">{pair.value}</dd>
            {typeof pair.sub === "string" && pair.sub.trim() !== "" ? (
              <dd className="m-0 mt-0.5 text-[11.5px] text-[var(--text-2)]">{pair.sub}</dd>
            ) : null}
          </div>
        ))}
      </dl>
      <TruncatedMark list="attributes" truncated={incident.detail?.truncated} />
    </header>
  );
}

function IncidentNotes({ incidentKey, detail }: { incidentKey: string; detail: ShapedIncidentDetail | undefined }) {
  const [revealed, setRevealed] = React.useState(() => revealedNotes.has(incidentKey));
  const notes: readonly DetailNote[] = detail?.notes ?? [];
  // Both numbers count by `hidden`, never by `kind`: the collector decides what is noise.
  const hiddenCount = notes.filter((note) => note.hidden).length;
  const shown = revealed ? notes : notes.filter((note) => !note.hidden);
  const toggle = () => {
    const next = !revealed;
    if (next) revealedNotes.add(incidentKey);
    else revealedNotes.delete(incidentKey);
    setRevealed(next);
  };
  return (
    <section data-incident-notes aria-label="Anotações">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5 pb-2.5">
        <SectionTitle meta={`${notes.length - hiddenCount} relevantes · ${hiddenCount} de sistema ou abertura filtradas`}>
          Anotações
        </SectionTitle>
        {hiddenCount > 0 ? (
          <button
            type="button"
            data-notes-toggle
            aria-pressed={revealed}
            onClick={toggle}
            className="border-0 bg-transparent p-0 text-[12.5px] text-[var(--text-2)] underline underline-offset-[3px] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
          >
            {revealed ? `Ocultar automáticas/iniciais (${hiddenCount})` : `Mostrar ocultas (${hiddenCount})`}
          </button>
        ) : null}
      </div>
      {shown.map((note, index) => (
        <article
          key={`${index}:${note.at}`}
          data-note
          data-note-hidden={note.hidden ? "true" : "false"}
          className="border-t border-border py-3"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span>
              <strong className="font-semibold">{note.author}</strong>
              <span className="ml-2 text-[12px] text-[var(--text-2)]">{NOTE_KIND_LABELS[note.kind]}</span>
            </span>
            <span className="font-mono text-[11.5px] text-[var(--text-2)]">{formatNoteTime(note.at)}</span>
          </div>
          <p
            className={cn(
              "m-0 mt-1.5 max-w-[68ch] whitespace-pre-wrap text-[14px]",
              note.kind === "work" ? "text-[var(--text)]" : "text-[var(--text-2)]",
            )}
          >
            {note.body}
          </p>
        </article>
      ))}
      {shown.length === 0 ? <EmptyLine>Nenhuma anotação manual registrada até o momento.</EmptyLine> : null}
      <TruncatedMark list="notes" truncated={detail?.truncated} />
    </section>
  );
}

function IncidentTasks({ detail }: { detail: ShapedIncidentDetail | undefined }) {
  const tasks = detail?.tasks ?? [];
  return (
    <section data-incident-tasks aria-label="Tarefas de incidente" className="flex flex-col gap-2.5">
      <SectionTitle meta={tasks.length > 0 ? String(tasks.length) : undefined}>Tarefas de incidente</SectionTitle>
      {tasks.length === 0 ? (
        <EmptyLine>Nenhuma tarefa vinculada.</EmptyLine>
      ) : (
        // A native table: the column is about 500 px wide beside the queue, and
        // its cells wrap to fit where a fixed grid would scroll sideways.
        <div className="overflow-x-auto">
          <table aria-label="Tarefas de incidente" className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="text-[11.5px] text-[var(--text-2)]">
                {TASK_COLUMNS.map((column) => (
                  <th key={column} scope="col" className="px-2 pb-2 align-bottom font-medium first:pl-0">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tasks.map((task, index) => (
                <tr key={`${index}:${task.key}`} data-task-key={task.key} className="border-t border-border align-baseline">
                  <td className="py-2.5 pr-2 font-mono text-[12px] whitespace-nowrap">
                    <WorkExternalLink href={task.link}>{task.number}</WorkExternalLink>
                  </td>
                  <td className="px-2 py-2.5 font-medium">{task.title}</td>
                  <td className="px-2 py-2.5">{orDash(task.state)}</td>
                  <td className="px-2 py-2.5">{orDash(task.group)}</td>
                  <td className="px-2 py-2.5">{orDash(task.assignee)}</td>
                  <td className="py-2.5 pl-2 font-mono text-[12px]">{orDash(task.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <TruncatedMark list="tasks" truncated={detail?.truncated} />
    </section>
  );
}

function IncidentAttachments({ detail }: { detail: ShapedIncidentDetail | undefined }) {
  const attachments = detail?.attachments ?? [];
  return (
    <section data-incident-attachments aria-label="Anexos" className="flex flex-col gap-2.5">
      <SectionTitle meta={attachments.length > 0 ? String(attachments.length) : undefined}>Anexos</SectionTitle>
      {attachments.length === 0 ? (
        <EmptyLine>Este incidente não possui anexos na última coleta.</EmptyLine>
      ) : (
        <ul className="m-0 list-none p-0">
          {attachments.map((attachment, index) => (
            <li
              key={`${index}:${attachment.name}`}
              data-attachment
              className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-border py-[11px]"
            >
              <span>
                <span className="font-medium">{attachment.name}</span>
                <span className="ml-2.5 text-[12px] text-[var(--text-2)]">{attachment.meta}</span>
              </span>
              {attachment.link ? (
                <WorkExternalLink href={attachment.link} className="text-[13px]">
                  Abrir anexo ↗
                </WorkExternalLink>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <TruncatedMark list="attachments" truncated={detail?.truncated} />
    </section>
  );
}

function SidePairs({
  title,
  meta,
  list,
  pairs,
  truncated,
}: {
  title: string;
  meta?: string;
  list: string;
  pairs: readonly DetailPair[];
  truncated: readonly string[] | undefined;
}) {
  return (
    <div data-incident-pairs={list}>
      <SideTitle meta={meta}>{title}</SideTitle>
      {pairs.length > 0 ? (
        <WorkPairList pairs={pairs} label={title} />
      ) : (
        <p className="m-0 border-t border-border pt-2 text-[12.5px] text-[var(--text-2)]">Nenhum campo na última coleta.</p>
      )}
      <TruncatedMark list={list} truncated={truncated} />
    </div>
  );
}

function TranscriptDisclosure({ transcript }: { transcript: string }) {
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  return (
    <div data-incident-transcript className="mt-2.5">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
        className="border-0 bg-transparent p-0 text-[12.5px] text-[var(--text-2)] underline underline-offset-[3px] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
      >
        {open ? "Ocultar JSON bruto do transcript" : "Ver JSON bruto do transcript"}
      </button>
      {open ? (
        <pre
          id={id}
          className="m-0 mt-2.5 rounded-[8px] bg-[var(--surface-2)] px-3 py-2.5 font-mono text-[11.5px] leading-normal whitespace-pre-wrap [overflow-wrap:anywhere]"
        >
          {transcript}
        </pre>
      ) : null}
    </div>
  );
}

/**
 * One incident's detail: the header with its attribute strip, then the wider
 * column (description, notes, child tasks, attachments) and the narrower one
 * (classification and opening pairs, the transcript disclosure).
 */
export function IncidentDetailBody({
  incident,
  status,
}: {
  incident: IncidentDetailResponse;
  status: WorkStatusDisplay;
}) {
  const detail = incident.detail;
  const opening = detail?.opening ?? [];
  const description = typeof detail?.description === "string" && detail.description.trim() !== "" ? detail.description : null;
  return (
    <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-[30px]">
      <IncidentHeader incident={incident} status={status} />
      <div className="flex flex-wrap items-start gap-x-11 gap-y-8">
        <div data-incident-main-column className="flex min-w-0 flex-[2_1_320px] flex-col gap-[30px]">
          <section data-incident-description aria-label="Descrição">
            <SectionTitle>Descrição</SectionTitle>
            <p className="m-0 mt-2.5 max-w-[68ch] whitespace-pre-wrap text-[14px]">
              {description ?? <span className="text-[var(--text-2)]">Sem descrição na última coleta.</span>}
            </p>
          </section>
          <IncidentNotes key={incident.key} incidentKey={incident.key} detail={detail} />
          <IncidentTasks detail={detail} />
          <IncidentAttachments detail={detail} />
        </div>
        <aside data-incident-side-column aria-label="Classificação e abertura" className="flex min-w-0 flex-[1_1_230px] flex-col gap-7">
          <SidePairs
            title="Classificação, serviço e atribuição"
            list="classification"
            pairs={detail?.classification ?? []}
            truncated={detail?.truncated}
          />
          <div>
            <SidePairs
              title="Dados da abertura e do cliente"
              meta={opening.length === 1 ? "1 campo útil" : `${opening.length} campos úteis`}
              list="opening"
              pairs={opening}
              truncated={detail?.truncated}
            />
            {typeof detail?.transcript === "string" ? (
              <TranscriptDisclosure key={incident.key} transcript={detail.transcript} />
            ) : null}
          </div>
        </aside>
      </div>
    </div>
  );
}
