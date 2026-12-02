"use client";
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { FolderGit2, Loader2, Plus, Trash2 } from "lucide-react";
import { useProjects } from "@/hooks/use-projects";
import { allBeadsKey } from "@/hooks/use-all-beads";
import { FolderBrowserModal } from "@/components/folder-browser-modal";
import { api, type ProjectInfo } from "@/lib/api-client";

/**
 * The "Ajustes" page: every project in the registry, read from `/api/projects`
 * alone. It never asks Doctor, because Doctor fails for exactly the project
 * that most needs removing, the one whose tracker folder is gone.
 */
export function ProjectsPage() {
  const { data, isPending, error } = useProjects();
  const [addOpen, setAddOpen] = React.useState(false);
  const openAdd = () => setAddOpen(true);

  return (
    <main
      lang="pt-BR"
      aria-label="Ajustes"
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-[26px] overflow-y-auto px-4 py-5 pb-6 text-[13.5px] leading-[1.45] min-[900px]:px-11 min-[900px]:pb-[26px] min-[900px]:pt-[30px]"
    >
      <div>
        <h1 className="m-0 text-[30px] font-semibold leading-[1.1] tracking-[-0.025em]">Ajustes</h1>
        <p className="mt-2 max-w-[74ch] text-[var(--text-2)] text-pretty">
          Os projetos que o Houston acompanha. Remover um projeto só o tira desta lista: nenhum
          arquivo é apagado.
        </p>
      </div>

      <section aria-labelledby="settings-projects-title" className="flex max-w-[860px] flex-col gap-[14px]">
        <div className="flex items-center justify-between gap-3">
          <h2
            id="settings-projects-title"
            className="m-0 font-mono text-[11px] uppercase tracking-[.06em] text-[var(--text-2)]"
          >
            Projetos
          </h2>
          <button
            type="button"
            onClick={openAdd}
            className="flex h-[36px] items-center gap-[7px] rounded-[9px] px-[14px] text-[13px] font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
            style={{ background: "var(--brand)", boxShadow: "0 2px 8px -2px var(--brand)" }}
          >
            <Plus size={15} aria-hidden="true" />
            Adicionar projeto
          </button>
        </div>

        {isPending ? (
          <p role="status" className="text-[var(--text-2)]">
            Carregando os projetos…
          </p>
        ) : !data ? (
          <p role="alert" className="text-[var(--text-2)]">
            Não foi possível ler os projetos: {error?.message}
          </p>
        ) : data.projects.length === 0 ? (
          <button
            type="button"
            onClick={openAdd}
            className="flex min-h-[112px] flex-col items-center justify-center gap-2 rounded-[13px] border border-dashed border-[var(--border-strong)] p-5 text-[var(--text-3)] hover:border-[var(--brand)] hover:text-[var(--brand)]"
          >
            <Plus size={20} aria-hidden="true" />
            <span className="text-[12.5px] font-[550]">Adicione seu primeiro projeto</span>
          </button>
        ) : (
          <ul aria-label="Projetos" className="m-0 flex list-none flex-col gap-[10px] p-0">
            {data.projects.map((p) => (
              <ProjectRow key={p.id} project={p} />
            ))}
          </ul>
        )}
      </section>

      <FolderBrowserModal open={addOpen} onOpenChange={setAddOpen} />
    </main>
  );
}

function ProjectRow({ project }: { project: ProjectInfo }) {
  const qc = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api.projects.remove(project.id),
    onSuccess: () => {
      // The switcher lists the registry and counts from the merged list, so both go stale here.
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: allBeadsKey });
      toast.success(<span lang="pt-BR">Projeto {project.name} removido da lista</span>);
    },
    onError: (e) => toast.error((e as Error).message),
  });

  function confirmRemove() {
    if (!window.confirm(`Remover "${project.name}" da lista? Isso não apaga nenhum arquivo.`)) return;
    remove.mutate();
  }

  return (
    <li className="flex items-center gap-[12px] rounded-[13px] border border-border bg-[var(--surface)] p-[14px_16px]">
      <div className="flex h-[30px] w-[30px] flex-shrink-0 items-center justify-center rounded-[9px] bg-[var(--brand-weak)] text-[var(--brand)]">
        <FolderGit2 size={16} aria-hidden="true" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-[2px]">
        <div className="truncate text-[14px] font-[620]">{project.name}</div>
        {project.path !== null && (
          <div className="font-mono text-[11.5px] text-[var(--text-3)] [overflow-wrap:anywhere]">
            {project.path}
          </div>
        )}
        {!project.hasBeads && (
          <div className="flex items-center gap-1.5 text-[11.5px] text-[var(--text-2)]">
            <span className="h-[6px] w-[6px] rounded-full" style={{ background: "#ef4444" }} aria-hidden="true" />
            Nenhum .beads encontrado
          </div>
        )}
      </div>
      <button
        type="button"
        onClick={confirmRemove}
        disabled={remove.isPending}
        aria-label={`Remover ${project.name}`}
        className="flex h-[32px] flex-shrink-0 items-center gap-[6px] rounded-[9px] border border-border bg-[var(--surface-2)] px-3 text-[12.5px] font-[550] text-[var(--text-2)] hover:bg-[var(--surface-3)] hover:text-[#ef4444] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
      >
        {remove.isPending ? (
          <Loader2 size={14} className="animate-spin" aria-hidden="true" />
        ) : (
          <Trash2 size={14} aria-hidden="true" />
        )}
        Remover
      </button>
    </li>
  );
}
