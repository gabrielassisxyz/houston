"use client";
import * as React from "react";
import Link from "next/link";
import { CalendarRange } from "lucide-react";
import { Icon } from "@/components/icons";
import { useApp } from "@/components/app-context";
import { ProjectSwitcher } from "@/components/project-switcher";
import { needsHuman, readyHumanGate } from "@/lib/beads-view";
import { useGamification } from "@/hooks/use-beads";
import { ResizeHandle } from "@/components/resize-handle";
import { useResizableWidth } from "@/hooks/use-resizable-width";
import { cn } from "@/lib/utils";
import { navViews, type ViewNavItem } from "@/lib/views";
import type { View } from "@/components/app-context";

export interface SidebarProps {
  view?: View;
  onView?: (v: View) => void;
  kind?: "bd" | "br" | "demo";
  projectId: string;
  live?: boolean;
  /** The views to offer, for a page that has fewer than a project's own. */
  views?: ViewNavItem[];
}

function ViewButtons({
  view,
  onView,
  viewList,
  epicCount,
  needsYouCount,
  orientation,
}: {
  view?: View;
  onView?: (v: View) => void;
  viewList: ViewNavItem[];
  epicCount: number;
  needsYouCount: number;
  orientation: "vertical" | "horizontal";
}) {
  return (
    <>
      {viewList.map((n) => {
        const active = view === n.key;
        return (
          <button
            key={n.key}
            onClick={() => onView?.(n.key)}
            aria-current={active ? "page" : undefined}
            className={cn(
              orientation === "vertical"
                ? "flex w-full items-center gap-[10px] rounded-[9px] px-[10px] py-2 text-left text-[13.5px] transition-colors"
                : "flex flex-none items-center gap-[10px] rounded-[9px] px-[10px] py-2 text-left text-[13.5px] transition-colors whitespace-nowrap",
              active
                ? "bg-[var(--brand-weak)] font-semibold text-[var(--brand)]"
                : "font-medium text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]",
            )}
          >
            <Icon name={n.icon} size={17} className="flex-shrink-0" />
            <span className="flex-1">{n.label}</span>
            {n.key === "epics" && epicCount > 0 && (
              <span className="font-mono text-[11px] text-[var(--text-3)]">{epicCount}</span>
            )}
            {n.key === "needsyou" && needsYouCount > 0 && (
              <span
                className="min-w-[18px] rounded-full px-[6px] py-px text-center text-[11px] font-semibold text-white"
                style={{ background: "var(--brand)" }}
              >
                {needsYouCount}
              </span>
            )}
          </button>
        );
      })}
    </>
  );
}

/**
 * The board's second column: the project switcher, the board views, and a
 * Sprints link at the bottom. The navigation frame owns the primary sidebar;
 * this column sits beside the board on wide windows and above it on narrow
 * ones, where it has no resize handle.
 */
export function Sidebar({ view, onView, kind, projectId, live, views }: SidebarProps) {
  const { meta, beads, index } = useApp();
  const epicCount = beads.filter((b) => b.issue_type === "epic").length;
  // "Needs You" = agent-flagged beads (bd human) + ready human-approval gates.
  const needsYouCount =
    beads.filter(needsHuman).length + beads.filter((b) => readyHumanGate(b, index)).length;
  const game = useGamification(projectId, !!meta?.gamification);
  const { width, startResize } = useSidebarWidth();
  const viewList = views ?? navViews(!!meta?.gamification);

  const sprintsLink = (orientation: "vertical" | "horizontal") => (
    <Link
      href="/sprints"
      className={cn(
        orientation === "vertical"
          ? "flex w-full items-center gap-[10px] rounded-[9px] px-[10px] py-2 text-left text-[13.5px] transition-colors"
          : "flex flex-none items-center gap-[10px] rounded-[9px] px-[10px] py-2 text-left text-[13.5px] transition-colors whitespace-nowrap",
        "font-medium text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]",
      )}
    >
      <CalendarRange size={17} className="flex-shrink-0" aria-hidden="true" />
      <span className="flex-1">Sprints</span>
    </Link>
  );

  return (
    <>
      {/* Wide: a vertical column beside the board, with a resize handle. */}
      <aside
        aria-label="Board navigation"
        style={{ width }}
        className="relative hidden min-h-0 w-auto flex-shrink-0 flex-col border-r border-border bg-[var(--surface)] p-[18px_14px] min-[900px]:flex"
      >
        <ResizeHandle label="Resize sidebar" onPointerDown={startResize} className="right-0" />
        <ProjectSwitcher projectId={projectId} kind={kind} live={live} />

        <nav aria-label="Board views" className="flex flex-col gap-[2px]">
          <div data-nav-group="views" className="flex flex-col gap-[2px]">
            <ViewButtons
              view={view}
              onView={onView}
              viewList={viewList}
              epicCount={epicCount}
              needsYouCount={needsYouCount}
              orientation="vertical"
            />
          </div>
        </nav>

        <div className="mt-auto flex flex-col gap-[10px]">
          {meta?.gamification && game.data && (
            <div className="rounded-[10px] border border-border bg-[var(--surface)] px-[11px] py-[9px]">
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="font-[650]">Level {game.data.you.level}</span>
                <span className="font-mono text-[var(--text-3)]">{game.data.you.xp} XP</span>
              </div>
              <div className="mt-[6px] h-[6px] overflow-hidden rounded-full bg-[var(--surface-3)]">
                <div
                  className="h-full rounded-full transition-[width]"
                  style={{
                    width: `${Math.round(game.data.you.progress * 100)}%`,
                    background: "var(--brand)",
                  }}
                />
              </div>
              <div className="mt-[4px] text-[10.5px] text-[var(--text-3)]">
                {game.data.you.closed} closed ·{" "}
                {Math.max(0, game.data.you.span - game.data.you.intoLevel)} XP to L
                {game.data.you.level + 1}
              </div>
            </div>
          )}

          {sprintsLink("vertical")}
        </div>
      </aside>

      {/* Narrow: a row above the board, with no resize handle. */}
      <div className="flex shrink-0 flex-col gap-2 border-b border-border bg-[var(--surface)] px-3 py-2 min-[900px]:hidden">
        <ProjectSwitcher projectId={projectId} kind={kind} live={live} />
        <nav
          aria-label="Board views"
          className="flex min-w-0 flex-1 items-center gap-[2px] overflow-x-auto"
        >
          <ViewButtons
            view={view}
            onView={onView}
            viewList={viewList}
            epicCount={epicCount}
            needsYouCount={needsYouCount}
            orientation="horizontal"
          />
          {sprintsLink("horizontal")}
        </nav>
      </div>
    </>
  );
}

const DEFAULT_WIDTH = 228;

function subscribeNever() {
  return () => {};
}

function useSidebarWidth() {
  const { width, startResize } = useResizableWidth({
    storageKey: "bmus.width.sidebar",
    defaultWidth: DEFAULT_WIDTH,
    min: 180,
    max: 400,
    deltaFactor: 1,
  });
  // The column renders on the server, which can't see the saved width, so
  // apply it only after hydration or React reports a markup mismatch.
  const hydrated = React.useSyncExternalStore(subscribeNever, () => true, () => false);
  return { width: hydrated ? width : DEFAULT_WIDTH, startResize };
}
