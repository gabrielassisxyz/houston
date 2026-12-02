"use client";
import * as React from "react";
import type { WorkSnapshotResult } from "@/hooks/use-work-snapshot";
import { formatWorkInstant } from "./work-format";

const UNCONFIGURED_TITLE = "A área de trabalho não está configurada.";
const UNCONFIGURED_HINT = "Defina snapshotPath no arquivo de configuração e reinicie o Houston.";
const LOADING = "Carregando o snapshot…";
const CAPS_FAILED = "Não foi possível verificar a configuração.";
const UNREADABLE_TITLE = "Snapshot indisponível";
const UNREADABLE_BODY = "O arquivo de snapshot não pôde ser lido.";
const HISTORICAL_TITLE = "⊘ Snapshot indisponível · histórico";
const HISTORICAL_BODY =
  "O arquivo de snapshot não pôde ser lido. O que aparece abaixo é a última leitura bem-sucedida e pode ter mudado.";

/** The footer every work screen ends with. */
export function WorkFooter() {
  return (
    <footer
      data-work-footer
      className="mt-auto flex flex-wrap justify-between gap-x-6 gap-y-1.5 border-t border-border pt-[18px] text-[12px] text-[var(--text-2)]"
    >
      <span>Lista vazia ou ausente não prova que não há trabalho.</span>
      <span>Links externos abrem apenas no ServiceNow configurado e em github.com.</span>
    </footer>
  );
}

/** The page area of a work screen: Portuguese, scrolling on its own, the footer last. */
export function WorkScreen({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <main
      lang="pt-BR"
      aria-label={label}
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-[18px] overflow-y-auto px-4 py-5 pb-6 text-[13.5px] leading-[1.45] min-[900px]:px-11 min-[900px]:pb-[26px] min-[900px]:pt-[30px]"
    >
      {children}
      <WorkFooter />
    </main>
  );
}

/**
 * The page header: where the data comes from, when the snapshot was written
 * and the place the refresh control goes into (`actions`), then the title,
 * the lead or, on a screen whose title carries its source's state, the line
 * in its place (`meta`), and the filter box when the screen has one.
 */
export function WorkPageHeader({
  crumb,
  generatedAt,
  actions,
  title,
  lead,
  meta,
  filter,
}: {
  crumb: string;
  generatedAt: string | null | undefined;
  actions?: React.ReactNode;
  /** Absent on a page whose own content carries the heading, as the incident detail does. */
  title?: string;
  lead?: string;
  meta?: React.ReactNode;
  filter?: React.ReactNode;
}) {
  const updated = formatWorkInstant(generatedAt);
  return (
    <header className="flex flex-col gap-[26px]">
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2.5">
        <div className="font-mono text-[11px] uppercase tracking-[0.06em] text-[var(--text-2)]">{crumb}</div>
        <div data-work-header-actions className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
          {updated !== null ? (
            <span data-work-updated className="text-[12.5px] text-[var(--text-2)]">
              Atualizado {updated}
            </span>
          ) : null}
          {actions}
        </div>
      </div>
      {title !== undefined ? (
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3.5">
          <div className="min-w-0 flex-[1_1_320px]">
            <h1 className="m-0 text-[30px] font-semibold leading-[1.1] tracking-[-0.025em]">{title}</h1>
            {lead !== undefined ? <p className="mt-2 mb-0 max-w-[70ch] text-[var(--text-2)] text-pretty">{lead}</p> : null}
            {meta !== undefined && meta !== null ? <div className="mt-2.5">{meta}</div> : null}
          </div>
          {filter}
        </div>
      ) : null}
    </header>
  );
}

/**
 * What a work screen shows instead of, or above, its data for each state of
 * the snapshot hook other than `ready`. A historical snapshot keeps its data
 * below this banner; every other state has none.
 */
export function WorkSnapshotNotice({ snapshot }: { snapshot: Pick<WorkSnapshotResult, "state" | "failureReason"> }) {
  if (snapshot.state === "ready") return null;
  if (snapshot.state === "loading") {
    return (
      <p role="status" data-work-notice="loading" className="m-0 text-[var(--text-2)]">
        {LOADING}
      </p>
    );
  }
  if (snapshot.state === "historical") {
    return (
      <div
        role="status"
        data-work-notice="historical"
        className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1.5 rounded-[8px] border border-[var(--alert)] px-3.5 py-3"
      >
        <strong className="font-semibold text-[var(--alert)]">{HISTORICAL_TITLE}</strong>
        <span>{HISTORICAL_BODY}</span>
      </div>
    );
  }
  if (snapshot.state === "unconfigured" || snapshot.failureReason === "unconfigured") {
    return (
      <div role="status" data-work-notice="unconfigured" className="border-t border-border py-6">
        <p className="m-0 text-base font-semibold">{UNCONFIGURED_TITLE}</p>
        <p className="mt-1.5 mb-0 max-w-[64ch] text-[var(--text-2)]">{UNCONFIGURED_HINT}</p>
      </div>
    );
  }
  if (snapshot.failureReason === "capabilities") {
    return (
      <p role="status" data-work-notice="capabilities" className="m-0 text-[var(--text-2)]">
        {CAPS_FAILED}
      </p>
    );
  }
  return (
    <div
      role="status"
      data-work-notice="unavailable"
      data-reason={snapshot.failureReason ?? undefined}
      className="border-t border-border py-6"
    >
      <p className="m-0 text-base font-semibold">{UNREADABLE_TITLE}</p>
      <p className="mt-1.5 mb-0 max-w-[64ch] text-[var(--text-2)]">{UNREADABLE_BODY}</p>
    </div>
  );
}
