"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCapabilities } from "@/hooks/use-capabilities";
import { useTheme } from "@/components/theme-provider";
import { Icon } from "@/components/icons";
import { BuildBadge } from "@/components/build-badge";
import { ReadOnlyBanner } from "@/components/read-only-banner";
import { FrameCapabilitiesProvider } from "@/components/shell/frame-capabilities";
import { OvernightEntryGlyph } from "@/components/shell/overnight-entry-glyph";
import { WorkEntryCount } from "@/components/shell/work-entry-count";
import { avatarColor, initials } from "@/lib/beads-view";
import { cn } from "@/lib/utils";

interface FrameEntry {
  href: string;
  label: string;
  indented?: boolean;
  lang?: boolean;
  /**
   * Count slot, worded by Rules table A through
   * `components/shell/frame-entry-count.tsx`: a work screen with a source
   * passes `<WorkEntryCount sourceKey="..." />`. Only work entries carry one,
   * so the frame polls `/api/work/snapshot` only while `work` is on.
   */
  count?: React.ReactNode;
}

function isBoardArea(pathname: string | null): boolean {
  if (!pathname) return false;
  return pathname === "/all" || pathname.startsWith("/p/");
}

function activeHref(pathname: string | null): string | null {
  if (!pathname) return null;
  if (pathname === "/") return "/";
  if (pathname === "/overnight") return "/overnight";
  if (pathname === "/all" || pathname.startsWith("/p/")) return "/all";
  if (pathname === "/sprints" || pathname.startsWith("/sprints/")) return "/sprints";
  if (pathname === "/work/incidents" || pathname.startsWith("/work/incidents/")) return "/work/incidents";
  if (pathname === "/work/approvals") return "/work/approvals";
  if (pathname === "/work/changes") return "/work/changes";
  if (pathname === "/work/tracker") return "/work/tracker";
  if (pathname === "/work/draft") return "/work/draft";
  if (pathname === "/work/pipeline") return "/work/pipeline";
  if (pathname === "/work/load") return "/work/load";
  if (pathname === "/work/observability") return "/work/observability";
  if (pathname === "/search") return "/search";
  if (pathname === "/settings") return "/settings";
  return null;
}

const itemClass = (active: boolean) =>
  cn(
    "flex w-full items-center gap-[10px] rounded-[9px] px-[10px] py-2 text-left text-[13.5px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]",
    active
      ? "bg-[var(--brand-weak)] font-semibold text-[var(--brand)]"
      : "font-medium text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]",
  );

const stripItemClass = (active: boolean) =>
  cn(
    "flex flex-none items-center gap-[6px] whitespace-nowrap rounded-[9px] px-[10px] py-2 text-[13.5px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]",
    active
      ? "bg-[var(--brand-weak)] font-semibold text-[var(--brand)]"
      : "font-medium text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]",
  );

function FrameWideNav({
  boardArea,
  active,
  actor,
  entries,
  workEntries,
  showSearch,
  mode,
  onToggle,
}: {
  boardArea: boolean;
  active: string | null;
  actor: string;
  entries: FrameEntry[];
  workEntries: FrameEntry[];
  showSearch: boolean;
  mode: "light" | "dark";
  onToggle: () => void;
}) {
  const [railOpen, setRailOpen] = React.useState(false);
  if (boardArea && !railOpen) {
    return (
      <aside
        aria-label="Navegação principal"
        className="flex w-[52px] flex-shrink-0 flex-col items-center gap-3 border-r border-border bg-[var(--surface)] px-0 py-5"
      >
        <div
          className="flex h-[30px] w-[30px] flex-shrink-0 items-center justify-center rounded-[9px] text-white"
          style={{ background: "var(--brand)", boxShadow: "0 2px 8px -2px var(--brand)" }}
          aria-hidden="true"
        >
          <Icon name="logo" size={17} />
        </div>
        <div className="flex-1" />
        <button
          type="button"
          onClick={() => setRailOpen(true)}
          title="Expandir a navegação"
          aria-label="Expandir a navegação"
          className="flex h-[30px] w-[30px] items-center justify-center rounded-[9px] text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
        >
          <span aria-hidden="true">»</span>
        </button>
        <div
          title={`${actor} · Ajustes`}
          aria-label={`${actor}`}
          className="flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-semibold text-white"
          style={{ background: avatarColor(actor) }}
        >
          {initials(actor)}
        </div>
      </aside>
    );
  }
  return (
    <aside
      aria-label="Navegação principal"
      className="flex w-[232px] flex-shrink-0 flex-col gap-[10px] border-r border-border bg-[var(--surface)] p-[18px_14px]"
    >
      <div className="flex items-center gap-[10px] px-2 pb-[18px] pt-1">
        <div
          className="flex h-[30px] w-[30px] flex-shrink-0 items-center justify-center rounded-[9px] text-white"
          style={{ background: "var(--brand)", boxShadow: "0 2px 8px -2px var(--brand)" }}
        >
          <Icon name="logo" size={17} />
        </div>
        <div className="text-sm font-[650] leading-[1.15] tracking-[-.01em]">Houston</div>
      </div>

      <nav lang="pt-BR" aria-label="Principal" className="flex flex-col gap-[2px]">
        {entries.slice(0, 4).map((entry) => {
          const isActive = active === entry.href;
          return (
            <Link
              key={entry.href}
              href={entry.href}
              prefetch={entry.href === "/settings" ? false : undefined}
              aria-current={isActive ? "page" : undefined}
              className={cn(itemClass(isActive), entry.indented && "pl-6")}
            >
              <span className="flex-1">{entry.label}</span>
              {entry.count ?? null}
            </Link>
          );
        })}
        {workEntries.length > 0 ? (
          <div data-nav-group="trabalho" className="flex flex-col gap-[2px]">
            <div className="px-2 pb-1 pt-3 font-mono text-[11px] uppercase tracking-[.06em] text-[var(--text-3)]">
              Trabalho
            </div>
            {workEntries.map((entry) => {
              const isActive = active === entry.href;
              return (
                <Link
                  key={entry.href}
                  href={entry.href}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(itemClass(isActive), entry.indented && "pl-6")}
                >
                  <span className="flex-1">{entry.label}</span>
                  {entry.count ?? null}
                </Link>
              );
            })}
          </div>
        ) : (
          <div data-nav-group="trabalho" hidden />
        )}
        {showSearch ? (
          <div data-nav-group="destinos" className="flex flex-col gap-[2px]">
            <div className="px-2 pb-1 pt-3 font-mono text-[11px] uppercase tracking-[.06em] text-[var(--text-3)]">
              Destinos
            </div>
            <Link
              href="/search"
              aria-current={active === "/search" ? "page" : undefined}
              className={itemClass(active === "/search")}
            >
              <span className="flex-1">Busca</span>
            </Link>
          </div>
        ) : null}
      </nav>

      <div className="mt-auto flex flex-col gap-[10px]">
        {boardArea ? (
          <button
            type="button"
            onClick={() => setRailOpen(false)}
            className="flex items-center gap-2 rounded-[9px] px-[10px] py-2 text-left text-[13.5px] font-medium text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
          >
            <span aria-hidden="true">«</span>
            <span>Recolher</span>
          </button>
        ) : null}
        <div className="flex items-center gap-2 px-1">
          <div
            className="flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold text-white"
            style={{ background: avatarColor(actor) }}
          >
            {initials(actor)}
          </div>
          <div className="flex-1 leading-[1.15]">
            <div className="text-[12.5px] font-[550]">{actor}</div>
            <div className="text-[11px] text-[var(--text-3)]">human actor</div>
          </div>
          <button
            onClick={onToggle}
            title="Toggle theme"
            className="flex h-[30px] w-[30px] items-center justify-center rounded-lg border border-border bg-[var(--surface)] text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <Icon name={mode === "dark" ? "sun" : "moon"} size={15} />
          </button>
        </div>
        <Link
          href="/settings"
          lang="pt-BR"
          prefetch={false}
          aria-current={active === "/settings" ? "page" : undefined}
          className="rounded-[9px] px-[10px] py-2 text-[13.5px] font-medium text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
        >
          Ajustes
        </Link>
        <BuildBadge />
      </div>
    </aside>
  );
}

export function AppFrame({ children }: { children: React.ReactNode }) {
  const caps = useCapabilities();
  const pathname = usePathname();
  const { mode, toggle } = useTheme();
  const boardArea = isBoardArea(pathname);
  const active = activeHref(pathname);
  const stripActiveRef = React.useRef<HTMLAnchorElement | null>(null);

  // The active strip entry scrolls into view; the row scrolls, never the document.
  React.useEffect(() => {
    stripActiveRef.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [active]);

  const data = caps.data;
  const actor = data?.humanActor ?? "you";
  const showSearch = data?.notes === true;
  const showWork = data?.work === true;
  const workEntries: FrameEntry[] = showWork
    ? [
        {
          href: "/work/incidents",
          label: "Incidentes",
          lang: true,
          count: <WorkEntryCount sourceKey="incidents" testId="frame-count-incidents" />,
        },
        {
          href: "/work/approvals",
          label: "Aprovações",
          lang: true,
          count: <WorkEntryCount sourceKey="approvals" testId="frame-count-approvals" />,
        },
        {
          href: "/work/changes",
          label: "CHGs",
          lang: true,
          count: <WorkEntryCount sourceKey="changes" testId="frame-count-changes" />,
        },
        { href: "/work/tracker", label: "Work tracker", lang: true },
        { href: "/work/draft", label: "Preparar item", lang: true },
        { href: "/work/pipeline", label: "Esteira", lang: true },
        { href: "/work/load", label: "Carga diária", lang: true },
        { href: "/work/observability", label: "Observabilidade", lang: true },
      ]
    : [];

  const entries: FrameEntry[] = [
    { href: "/", label: "Início", lang: true },
    {
      href: "/overnight",
      label: "Madrugada",
      indented: true,
      lang: true,
      count: showWork ? <OvernightEntryGlyph /> : undefined,
    },
    { href: "/all", label: "Tarefas", lang: true },
    { href: "/sprints", label: "Sprints", indented: true },
    ...workEntries,
    ...(showSearch ? [{ href: "/search", label: "Busca", lang: true } as FrameEntry] : []),
  ];

  const frameCapsValue = React.useMemo(
    () => ({
      caps: {
        work: data?.work ?? false,
        collect: data?.collect ?? false,
        humanActor: actor,
        chain: data?.chain ?? false,
        notes: data?.notes ?? false,
        obsidianVault: data?.obsidianVault ?? null,
        workRenewCommand: data?.workRenewCommand ?? null,
      },
      isPending: caps.isPending,
      isError: caps.isError,
    }),
    [
      data?.work,
      data?.collect,
      actor,
      data?.chain,
      data?.notes,
      data?.obsidianVault,
      data?.workRenewCommand,
      caps.isPending,
      caps.isError,
    ],
  );

  return (
    <FrameCapabilitiesProvider value={frameCapsValue}>
      <div className="flex h-full flex-col overflow-hidden bg-background text-foreground text-sm">
        <ReadOnlyBanner />
        <div className="flex min-h-0 flex-1 flex-col min-[900px]:flex-row">
          {/* Wide navigation: 232px sidebar, or the 52px rail on the board area.
              Keyed by area so leaving the board area resets the expanded
              sidebar back to the rail without a render-phase state update. */}
          <div className="hidden min-h-0 flex-shrink-0 min-[900px]:flex">
            <FrameWideNav
              key={boardArea ? "board" : "other"}
              boardArea={boardArea}
              active={active}
              actor={actor}
              entries={entries}
              workEntries={workEntries}
              showSearch={showSearch}
              mode={mode}
              onToggle={toggle}
            />
          </div>

          {/* Narrow strip: brand, one scrolling nav row, Ajustes and the theme button. */}
          <div className="flex shrink-0 flex-col gap-2 border-b border-border bg-[var(--surface)] px-3 py-2 min-[900px]:hidden">
            <div className="flex items-center gap-2">
              <div
                className="flex h-[26px] w-[26px] flex-shrink-0 items-center justify-center rounded-[8px] text-white"
                style={{ background: "var(--brand)" }}
                aria-hidden="true"
              >
                <Icon name="logo" size={15} />
              </div>
              <div className="min-w-0 flex-1 truncate text-[13px] font-semibold">Houston</div>
              <Link
                href="/settings"
                lang="pt-BR"
                prefetch={false}
                aria-current={active === "/settings" ? "page" : undefined}
                className="flex h-9 flex-shrink-0 items-center rounded-[9px] border border-border bg-[var(--surface-2)] px-3 text-[13px] font-medium text-[var(--text-2)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
              >
                Ajustes
              </Link>
              <button
                onClick={toggle}
                title="Toggle theme"
                aria-label="Toggle theme"
                className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[9px] border border-border bg-[var(--surface-2)] text-[var(--text-2)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]"
              >
                <Icon name={mode === "dark" ? "sun" : "moon"} size={15} />
              </button>
            </div>
            <nav
              lang="pt-BR"
              aria-label="Principal"
              className="flex min-w-0 flex-1 items-center gap-[2px] overflow-x-auto"
            >
              {entries.map((entry) => {
                const isActive = active === entry.href;
                return (
                  <Link
                    key={entry.href}
                    ref={isActive ? stripActiveRef : undefined}
                    href={entry.href}
                    aria-current={isActive ? "page" : undefined}
                    className={stripItemClass(isActive)}
                  >
                    <span>{entry.label}</span>
                    {entry.count ?? null}
                  </Link>
                );
              })}
            </nav>
          </div>

          {/* The page area is the flex child that can shrink, so the board's
              columns and the views that scroll inside the page keep their own scrolling. */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
        </div>
      </div>
    </FrameCapabilitiesProvider>
  );
}
