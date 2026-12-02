"use client";
import * as React from "react";
import Link from "next/link";
import { useAllBeads, useAllBeadsStream } from "@/hooks/use-all-beads";
import { displayId, type AllBead } from "@/lib/aggregate";
import { cn } from "@/lib/utils";
import { homeBeadHref, incompleteProjectsMessage, selectHomeTasks } from "./home-tasks";

function TaskRow({ bead, kind }: { bead: AllBead; kind: "in_progress" | "next" }) {
  const isNext = kind === "next";
  // Full navigation rather than Next.js <Link> because AllProjectsShell seeds
  // `?bead=` from `window.location.search` in a useState initializer, which
  // reads the previous route's empty query during a soft-navigation transition.
  return (
    <a
      href={homeBeadHref(bead.id)}
      data-home-task={bead.id}
      data-home-task-kind={kind}
      className={cn(
        "flex w-full flex-wrap items-center gap-x-4 gap-y-1.5 rounded-[10px] px-4 py-[15px] text-left text-[var(--text)] no-underline transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]",
        isNext
          ? "border border-dashed border-[var(--border-strong)] bg-transparent hover:border-[var(--text-3)]"
          : "border border-border bg-[var(--surface)] hover:border-[var(--border-strong)]",
      )}
    >
      <span
        data-home-task-label
        className={cn(
          "w-[96px] flex-none text-[12px] font-medium",
          isNext ? "text-[var(--text-2)]" : "text-[var(--text)]",
        )}
      >
        {isNext ? "Próxima" : "Em andamento"}
      </span>
      <span
        data-home-task-title
        className="min-w-0 flex-[1_1_220px] truncate text-[14.5px] font-medium"
      >
        {bead.title}
      </span>
      <span
        data-home-task-meta
        title={bead.project?.name}
        className="flex-none whitespace-nowrap font-mono text-[11.5px] tabular-nums text-[var(--text-2)]"
      >
        {displayId(bead)} · P{bead.priority}
      </span>
    </a>
  );
}

/**
 * Início's "Tarefas" block: beads in progress across every registered project,
 * the next ready bead drawn dashed, a notice when any project failed to load,
 * and an empty-registry prompt linking to Ajustes.
 */
export function HomeTasksSection() {
  const headingId = React.useId();
  const { data, isPending, error } = useAllBeads();
  useAllBeadsStream();

  const beads = data?.beads;
  const { inProgress, nextReady } = React.useMemo(
    () => (beads ? selectHomeTasks(beads) : { inProgress: [], nextReady: null }),
    [beads],
  );

  const projects = data?.meta.projects ?? [];
  const failed = data?.meta.failed ?? [];
  const noProjects = data !== undefined && projects.length === 0 && failed.length === 0;
  const hasTasks = inProgress.length > 0 || nextReady !== null;

  return (
    <section
      aria-labelledby={headingId}
      data-home-section="tasks"
      className="flex min-w-0 flex-col gap-3"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id={headingId} className="m-0 text-[15px] font-semibold tracking-[-0.01em]">
          Tarefas
        </h2>
        <Link
          href="/all"
          prefetch={false}
          data-home-view-all
          className="rounded-[7px] border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1 text-[12.5px] font-medium text-[var(--text)] no-underline transition-colors hover:border-[var(--text-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
        >
          Ver todos
        </Link>
      </div>

      {isPending ? (
        <p role="status" data-home-tasks-state="loading" className="m-0 text-[var(--text-2)]">
          Carregando tarefas…
        </p>
      ) : !data ? (
        <p role="alert" data-home-tasks-state="error" className="m-0 text-[var(--alert)]">
          Não foi possível ler as tarefas{error?.message ? `: ${error.message}` : "."}
        </p>
      ) : noProjects ? (
        <div
          data-home-tasks-state="no-projects"
          className="rounded-[10px] border border-dashed border-[var(--border-strong)] px-4 py-[15px] text-[var(--text-2)]"
        >
          <p className="m-0 text-[var(--text)] font-medium">Nenhum projeto cadastrado.</p>
          <p className="mt-1 mb-0">
            Cadastre seus projetos em{" "}
            <Link
              href="/settings"
              prefetch={false}
              className="font-medium text-[var(--brand-2)] underline underline-offset-2 hover:text-[var(--brand)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
            >
              Ajustes
            </Link>{" "}
            para acompanhar as tarefas aqui.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {failed.length > 0 ? (
            <p
              role="status"
              data-home-tasks-incomplete={failed.length}
              className="m-0 text-[12.5px] font-medium text-[var(--alert)]"
            >
              {incompleteProjectsMessage(failed.length)}
            </p>
          ) : null}

          {hasTasks ? (
            <>
              {inProgress.map((bead) => (
                <TaskRow key={bead.id} bead={bead} kind="in_progress" />
              ))}
              {nextReady !== null ? <TaskRow bead={nextReady} kind="next" /> : null}
            </>
          ) : (
            <div
              data-home-tasks-state="empty"
              className="rounded-[10px] border border-dashed border-[var(--border-strong)] px-4 py-[15px] text-[var(--text-2)]"
            >
              Nenhuma tarefa em andamento nem pronta no momento.
            </div>
          )}
        </div>
      )}
    </section>
  );
}
