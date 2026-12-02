"use client";
import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * A list panel's table: a header and the rows, on one grid template. Below
 * `minWidth` the table scrolls sideways inside its own box, never the page.
 */
export function WorkTable({
  label,
  columns,
  template,
  minWidth,
  align,
  children,
}: {
  label: string;
  /** Header cells, usually text; Carga diária's track column draws its hour marks. */
  columns: readonly React.ReactNode[];
  /** CSS `grid-template-columns` shared by the header and every row. */
  template: string;
  /** Width under which the table scrolls sideways, for example 1108. */
  minWidth: number;
  /** Per column; a column of numbers is set to `end`, as its cells are. */
  align?: readonly ("start" | "end")[];
  children: React.ReactNode;
}) {
  return (
    <div data-work-table-scroll className="overflow-x-auto">
      <div role="table" aria-label={label} style={{ minWidth }}>
        <div role="rowgroup">
          <div
            role="row"
            className="grid gap-4 px-2 pb-2 text-[11.5px] font-medium text-[var(--text-2)]"
            style={{ gridTemplateColumns: template }}
          >
            {columns.map((column, index) => (
              <div key={index} role="columnheader" className={cn(align?.[index] === "end" && "text-right")}>
                {column}
              </div>
            ))}
          </div>
        </div>
        <div role="rowgroup">{children}</div>
      </div>
    </div>
  );
}

/**
 * One row. With `onOpen` the whole row opens the record, by click or by
 * Enter and Space once focused; a link inside it keeps its own click and keys.
 */
export function WorkTableRow({
  template,
  onOpen,
  muted = false,
  children,
  ...data
}: {
  template: string;
  onOpen?: () => void;
  /** Historical rows are drawn in the secondary text colour. */
  muted?: boolean;
  children: React.ReactNode;
} & { [key: `data-${string}`]: string | undefined }) {
  const handleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!onOpen) return;
    if ((event.target as HTMLElement).closest("a")) return;
    onOpen();
  };
  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!onOpen || event.target !== event.currentTarget) return;
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    onOpen();
  };
  return (
    <div
      {...data}
      role="row"
      tabIndex={onOpen ? 0 : undefined}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      className={cn(
        "grid items-baseline gap-4 border-t border-border px-2 py-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--brand)]",
        onOpen && "cursor-pointer hover:bg-[var(--surface-2)]",
        muted ? "text-[var(--text-2)]" : "text-[var(--text)]",
      )}
      style={{ gridTemplateColumns: template }}
    >
      {children}
    </div>
  );
}

/** A cell; `mono` for numbers and the times as exported, `end` for a column of numbers. */
export function WorkTableCell({
  mono = false,
  align = "start",
  children,
}: {
  mono?: boolean;
  align?: "start" | "end";
  children: React.ReactNode;
}) {
  return (
    <div
      role="cell"
      className={cn("min-w-0", mono && "font-mono text-[12px] tabular-nums", align === "end" && "text-right")}
    >
      {children}
    </div>
  );
}
