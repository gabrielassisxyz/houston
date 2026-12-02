"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Check, Plus, Layers, ChevronsUpDown, TriangleAlert } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { useProjects } from "@/hooks/use-projects";
import { allBeadsKey } from "@/hooks/use-all-beads";
import { api } from "@/lib/api-client";
import { ALL_PROJECT_ID } from "@/lib/aggregate";
import { FolderBrowserModal } from "@/components/folder-browser-modal";

/** A bead counts as open when it is not closed and not archived. Epics count. */
function isOpenBead(bead: { status: string; labels?: string[] | null }): boolean {
  return bead.status !== "closed" && !((bead.labels ?? []) as string[]).includes("archived");
}

export function ProjectSwitcher({
  projectId,
  kind,
  live,
}: {
  projectId: string;
  kind?: "bd" | "br" | "demo";
  /** Whether the SSE change stream is connected (real projects only). */
  live?: boolean;
}) {
  const router = useRouter();
  const { data } = useProjects();
  const [menuOpen, setMenuOpen] = React.useState(false);
  // The merged list is read here and on the all-projects board only, under the
  // board's own query key. The frame never mounts it. On a project page no
  // other reader exists, so enabling this query on menu open — not on page
  // mount — keeps a project page from opening every tracker to render.
  const allBeadsQuery = useQuery({
    queryKey: allBeadsKey,
    queryFn: () => api.allBeads(),
    enabled: menuOpen,
  });
  const [addOpen, setAddOpen] = React.useState(false);

  // The Demo keeps its route and store but is unlisted: it never appears here,
  // even if a stale registry still names it.
  const projects = (data?.projects ?? []).filter((p) => p.id !== "demo");
  const current = (data?.projects ?? []).find((p) => p.id === projectId);
  // The page over every project has no project of its own to name, and no stream state to show.
  const isAll = projectId === ALL_PROJECT_ID;
  const currentName = isAll
    ? "All projects"
    : (current?.name ?? (projectId === "demo" ? "Demo" : projectId));

  const isDemo = kind === "demo" || projectId === "demo";
  const isLive = !isDemo && !!live;
  const dot = (
    <span
      title={isLive ? "Live — changes stream in instantly" : undefined}
      className={
        "h-[7px] w-[7px] flex-shrink-0 rounded-full" + (isLive ? " animate-pulse" : "")
      }
      style={{
        background: isDemo ? "#d97706" : "#22c55e",
        boxShadow: `0 0 0 3px ${isDemo ? "#d9770622" : "#22c55e22"}`,
      }}
    />
  );

  const beads = React.useMemo(
    () => allBeadsQuery.data?.beads ?? [],
    [allBeadsQuery.data],
  );
  const failedIds = React.useMemo(
    () => new Set((allBeadsQuery.data?.meta.failed ?? []).map((f) => f.id)),
    [allBeadsQuery.data],
  );
  const knownIds = React.useMemo(
    () => new Set((allBeadsQuery.data?.meta.projects ?? []).map((p) => p.id)),
    [allBeadsQuery.data],
  );
  const loadingCounts = allBeadsQuery.isPending;
  const countsFailed = allBeadsQuery.isError && !allBeadsQuery.data;
  const totalOpen = React.useMemo(() => beads.filter(isOpenBead).length, [beads]);
  const openOf = React.useCallback(
    (id: string) => beads.filter((b) => b.project.id === id && isOpenBead(b)).length,
    [beads],
  );

  // A dash while the answer loads, for a project added since the last read,
  // or for one that failed; a failed project also carries an alert mark and
  // never a zero.
  function countFor(id: string): { text: string; failed: boolean } {
    if (loadingCounts || countsFailed) return { text: "–", failed: false };
    if (failedIds.has(id)) return { text: "–", failed: true };
    if (!knownIds.has(id)) return { text: "–", failed: false };
    return { text: String(openOf(id)), failed: false };
  }

  const totalText = loadingCounts || countsFailed ? "–" : String(totalOpen);

  return (
    <>
      <DropdownMenu onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          aria-label={`Select project, current project ${currentName}`}
          className="mb-[6px] flex w-full items-center gap-[9px] rounded-[10px] border border-border bg-[var(--surface-2)] px-[11px] py-[9px] text-left hover:bg-[var(--surface-3)] focus:outline-none"
        >
          {!isAll && dot}
          <div className="min-w-0 flex-1 leading-[1.15]">
            <div className="truncate text-[13px] font-[600] text-[var(--text)]">{currentName}</div>
            <div className="text-[10.5px] text-[var(--text-3)]">
              {isAll
                ? "every project"
                : isDemo
                  ? "sample data"
                  : isLive
                    ? "live"
                    : "project"}
            </div>
          </div>
          <ChevronsUpDown size={14} className="flex-shrink-0 text-[var(--text-3)]" />
        </DropdownMenuTrigger>

        <DropdownMenuContent className="w-[210px]">
          <DropdownMenuLabel>Switch project</DropdownMenuLabel>

          <DropdownMenuItem onClick={() => router.push("/all")}>
            <Layers size={14} />
            <span className="flex-1 truncate">All projects</span>
            <span className="font-mono text-[11px] tabular-nums text-[var(--text-3)]">{totalText}</span>
            {isAll && <Check size={14} />}
          </DropdownMenuItem>

          {projects.length > 0 && <DropdownMenuSeparator />}
          {projects.map((p) => {
            const count = countFor(p.id);
            return (
              <DropdownMenuItem key={p.id} onClick={() => router.push(`/p/${p.id}`)}>
                <span
                  className="h-[6px] w-[6px] flex-shrink-0 rounded-full"
                  style={{ background: p.hasBeads ? "#22c55e" : "#ef4444" }}
                />
                <span className="flex-1 truncate">{p.name}</span>
                <span className="font-mono text-[11px] tabular-nums text-[var(--text-3)]">{count.text}</span>
                {count.failed && (
                  <span role="img" aria-label={`${p.name} could not be read`}>
                    <TriangleAlert size={14} className="text-[var(--alert)]" />
                  </span>
                )}
                {p.id === projectId && <Check size={14} />}
              </DropdownMenuItem>
            );
          })}

          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setAddOpen(true)}>
            <Plus size={14} />
            <span>Add project…</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <FolderBrowserModal open={addOpen} onOpenChange={setAddOpen} />
    </>
  );
}
