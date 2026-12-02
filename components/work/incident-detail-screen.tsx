"use client";
import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { hasOpenOverlay } from "@/hooks/use-app-keyboard";
import { useWorkIncident, type WorkIncidentView } from "@/hooks/use-work-incident";
import { useWorkSnapshot, type WorkSnapshotResult } from "@/hooks/use-work-snapshot";
import { incidentTypeLabel, parseIncidentChip, viewIncidents } from "@/lib/work-filter";
import { describeWorkStatus } from "@/lib/work-status";
import type { SummaryIncidentRecord, SummarySource } from "@/lib/work-summary";
import { cn } from "@/lib/utils";
import { IncidentDetailBody } from "./incident-detail-body";
import { incidentDetailHref, incidentListHref, returnFocusToRow } from "./incident-links";
import { WorkExternalLink } from "./work-external-link";
import { WorkPageHeader, WorkScreen, WorkSnapshotNotice } from "./work-screen";

const NAV_BUTTON =
  "h-auto rounded-[8px] border-[var(--border-strong)] bg-[var(--surface)] px-3 py-[7px] text-[13px] font-medium text-[var(--text)]";
const QUEUE_MEDIA = "(min-width: 820px)";
const MISSING_TITLE = "Incidente não encontrado";
const MISSING_BODY =
  "O snapshot atual não traz um incidente com esta chave. Volte para a lista para ver os incidentes da coleta.";
const LOADING = "Carregando o incidente…";

// The queue opens by default on a window 820 px wide or more. A reader's
// choice to show or hide it holds across incidents until the document reloads.
let queueChoice: boolean | null = null;
const queueListeners = new Set<() => void>();

function subscribeQueue(onChange: () => void): () => void {
  const media = window.matchMedia(QUEUE_MEDIA);
  queueListeners.add(onChange);
  media.addEventListener("change", onChange);
  return () => {
    queueListeners.delete(onChange);
    media.removeEventListener("change", onChange);
  };
}

function queueOpenNow(): boolean {
  return queueChoice ?? window.matchMedia(QUEUE_MEDIA).matches;
}

function setQueueChoice(open: boolean): void {
  queueChoice = open;
  for (const listener of queueListeners) listener();
}

function IncidentQueue({
  queue,
  currentKey,
  onPick,
}: {
  queue: readonly SummaryIncidentRecord[];
  currentKey: string;
  onPick: (key: string) => void;
}) {
  return (
    <nav data-incident-queue aria-label="Fila de incidentes" className="flex flex-[0_0_208px] flex-col">
      <div className="pb-2.5 font-mono text-[11px] uppercase tracking-[0.06em] text-[var(--text-2)]">
        Fila · {queue.length === 1 ? "1 incidente" : `${queue.length} incidentes`}
      </div>
      {queue.map((record) => {
        const current = record.key === currentKey;
        return (
          <button
            key={record.key}
            type="button"
            data-queue-key={record.key}
            aria-current={current ? "true" : undefined}
            onClick={() => onPick(record.key)}
            className={cn(
              "block w-full border-0 border-t border-border px-2 py-2.5 text-left text-[var(--text)] hover:bg-[var(--surface-2)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--brand)]",
              current ? "bg-[var(--surface-3)]" : "bg-transparent",
            )}
          >
            <span className="flex justify-between gap-2 font-mono text-[11.5px] text-[var(--text-2)]">
              <span>{record.number}</span>
              <span>{incidentTypeLabel(record.type)}</span>
            </span>
            <span className={cn("mt-[3px] block text-[12.5px]", current ? "font-semibold" : "font-normal")}>
              {record.title}
            </span>
          </button>
        );
      })}
    </nav>
  );
}

function NavBar({
  onBack,
  beside,
  trailing,
}: {
  onBack: () => void;
  beside?: React.ReactNode;
  trailing?: React.ReactNode;
}) {
  return (
    <div data-incident-nav className="flex flex-wrap items-center justify-between gap-2.5">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={onBack} className={NAV_BUTTON}>
          ← Voltar para a lista
        </Button>
        {beside}
      </div>
      {trailing !== undefined ? <div className="flex flex-wrap items-center gap-2">{trailing}</div> : null}
    </div>
  );
}

function DetailMessage({ kind, title, body }: { kind: string; title?: string; body: string }) {
  return (
    <div role="status" data-incident-message={kind} className="min-w-0 flex-[1_1_320px] border-t border-border py-6">
      {title !== undefined ? <p className="m-0 text-base font-semibold">{title}</p> : null}
      <p className={cn("m-0 max-w-[64ch]", title !== undefined ? "mt-1.5 text-[var(--text-2)]" : "text-[var(--text)]")}>{body}</p>
    </div>
  );
}

function detailContent(view: WorkIncidentView, status: ReturnType<typeof describeWorkStatus>): React.ReactNode {
  if (view.data !== null && (view.state === "ready" || view.state === "historical")) {
    return (
      <div className="contents" aria-busy={view.refreshing ? "true" : undefined} data-incident-detail={view.state}>
        <IncidentDetailBody incident={view.data.incident} status={status} />
      </div>
    );
  }
  if (view.state === "unavailable" && view.message !== null) {
    return <DetailMessage kind="unavailable" body={view.message} />;
  }
  return (
    <p role="status" data-incident-message="loading" className="m-0 min-w-0 flex-[1_1_320px] text-[var(--text-2)]">
      {LOADING}
    </p>
  );
}

function IncidentDetail({
  incidentKey,
  snapshot,
  records,
  source,
  view,
  query,
  chip,
  onBack,
}: {
  incidentKey: string;
  snapshot: WorkSnapshotResult;
  records: readonly SummaryIncidentRecord[];
  source: SummarySource<SummaryIncidentRecord> | null;
  view: WorkIncidentView;
  query: string;
  chip: ReturnType<typeof parseIncidentChip>;
  onBack: () => void;
}) {
  const router = useRouter();
  const queueOpen = React.useSyncExternalStore(subscribeQueue, queueOpenNow, () => true);
  const filtered = viewIncidents(records, query, chip).rows;
  // A pasted link can name an incident the filter hides; then the queue is every incident.
  const queue = filtered.some((record) => record.key === incidentKey) ? filtered : records;
  const index = queue.findIndex((record) => record.key === incidentKey);
  const record = queue[index];
  const previous = index > 0 ? queue[index - 1] : null;
  const next = index >= 0 && index < queue.length - 1 ? queue[index + 1] : null;
  const status = describeWorkStatus(source, { historical: snapshot.state === "historical" });
  // Stepping through the queue replaces the entry, so Back always leads to the list.
  const open = (key: string) => router.replace(incidentDetailHref(key, query, chip));

  return (
    <section data-screen-label="Detalhe do incidente" className="flex flex-col gap-6">
      <NavBar
        onBack={onBack}
        beside={
          <Button
            type="button"
            variant="outline"
            aria-expanded={queueOpen}
            onClick={() => setQueueChoice(!queueOpen)}
            className={NAV_BUTTON}
          >
            {queueOpen ? "Ocultar fila" : "Mostrar fila"}
          </Button>
        }
        trailing={
          <>
            <span data-incident-position className="mr-1 font-mono text-[12px] text-[var(--text-2)]">
              {index + 1} de {queue.length}
            </span>
            <Button
              type="button"
              variant="outline"
              disabled={previous === null}
              onClick={() => previous !== null && open(previous.key)}
              className={NAV_BUTTON}
            >
              ← Anterior
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={next === null}
              onClick={() => next !== null && open(next.key)}
              className={NAV_BUTTON}
            >
              Próximo →
            </Button>
            {record?.link ? (
              <WorkExternalLink href={record.link} className="ml-1.5 text-[13px] font-medium">
                Abrir no ServiceNow ↗
              </WorkExternalLink>
            ) : null}
          </>
        }
      />
      <div className="flex flex-wrap items-start gap-x-10 gap-y-7">
        {queueOpen ? <IncidentQueue queue={queue} currentKey={incidentKey} onPick={open} /> : null}
        {detailContent(view, status)}
      </div>
    </section>
  );
}

/**
 * The incident detail at `/work/incidents/<key>`: the queue of the list as the
 * address's `?q=` and `?type=` give it, the way back to that list, previous and
 * next, and the incident itself. Escape and "Voltar para a lista" return to the
 * list and hand it the row to focus.
 */
export function IncidentDetailScreen({ incidentKey }: { incidentKey: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const query = searchParams.get("q") ?? "";
  const chip = parseIncidentChip(searchParams.get("type"));
  const snapshot = useWorkSnapshot();
  const view = useWorkIncident(incidentKey);
  const data = snapshot.data;
  const source = (data?.sources?.incidents ?? null) as SummarySource<SummaryIncidentRecord> | null;
  const records = source?.records ?? [];

  const backToList = React.useCallback(() => {
    returnFocusToRow(incidentKey);
    router.push(incidentListHref(query, chip));
  }, [incidentKey, router, query, chip]);

  // Capture on window runs before any overlay's own Escape handler closes it,
  // so an open dialog is still in the document when this checks for one.
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || hasOpenOverlay()) return;
      backToList();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [backToList]);

  // The browser's Back, or the frame's Incidentes entry, lands on the list
  // without passing through this page's handlers: the router renders the list
  // before `popstate` fires. By the time this page unmounts the address is the
  // list's, so name the row to focus then, and only for the list.
  React.useEffect(() => {
    return () => {
      if (window.location.pathname === "/work/incidents") returnFocusToRow(incidentKey);
    };
  }, [incidentKey]);

  const missing = view.state === "missing" || (data !== null && !records.some((record) => record.key === incidentKey));

  let body: React.ReactNode = null;
  if (data !== null && missing) {
    body = (
      <section data-screen-label="Detalhe do incidente" className="flex flex-col gap-6">
        <NavBar onBack={backToList} />
        <DetailMessage kind="missing" title={MISSING_TITLE} body={MISSING_BODY} />
      </section>
    );
  } else if (data !== null) {
    body = (
      <IncidentDetail
        incidentKey={incidentKey}
        snapshot={snapshot}
        records={records}
        source={source}
        view={view}
        query={query}
        chip={chip}
        onBack={backToList}
      />
    );
  } else if (
    snapshot.state === "unavailable" &&
    snapshot.failureReason !== "unconfigured" &&
    snapshot.failureReason !== "capabilities" &&
    view.message !== null
  ) {
    body = (
      <section data-screen-label="Detalhe do incidente" className="flex flex-col gap-6">
        <NavBar onBack={backToList} />
        <DetailMessage kind="unavailable" body={view.message} />
      </section>
    );
  }

  return (
    <WorkScreen label="Detalhe do incidente">
      <WorkPageHeader crumb="Trabalho · ServiceNow · Incidentes" generatedAt={data?.generatedAt} />
      <WorkSnapshotNotice snapshot={snapshot} />
      {body}
    </WorkScreen>
  );
}
