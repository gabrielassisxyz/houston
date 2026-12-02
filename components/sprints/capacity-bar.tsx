export interface CapacityFigures {
  committed: number;
  capacity: number | null;
  /** Points of the closed members, read now; shown only once the sprint has started. */
  done: number | null;
  /** Points frozen at the sprint's start (from `sprint.planned`); shown only on a started sprint. */
  planned?: number | null;
  /** Optional count of unsized members, for layouts without a separate footer note. */
  unsized?: number;
}

export function CapacityBar({ committed, capacity, done, planned = null, unsized = 0 }: CapacityFigures) {
  const over = capacity !== null ? committed - capacity : 0;
  const pct =
    capacity === null
      ? 0
      : capacity > 0
        ? Math.min(100, Math.round((committed / capacity) * 100))
        : committed > 0
          ? 100
          : 0;
  const committedText =
    capacity !== null
      ? `${committed} / ${capacity} points committed`
      : `${committed} ${committed === 1 ? "point" : "points"} committed`;

  const hasSecondary = done !== null || planned !== null || unsized > 0;

  return (
    <div data-testid="capacity-bar" className="flex flex-col gap-[6px]">
      <div className="flex flex-wrap items-baseline justify-between gap-2 font-mono text-[12px]">
        <span className="text-[var(--text)]">{committedText}</span>
        {capacity !== null && (
          <span
            data-testid="capacity-room"
            className={over > 0 ? "font-medium text-[var(--alert)]" : "text-[var(--text-2)]"}
          >
            {over > 0 ? `${over} over capacity` : `${capacity - committed} fit`}
          </span>
        )}
      </div>
      {capacity !== null && (
        <div className="flex h-[8px] w-full overflow-hidden rounded-[4px] bg-[var(--surface-3)]">
          <div
            data-testid="capacity-fill"
            className="h-full transition-[width]"
            style={{ width: `${pct}%`, background: over > 0 ? "var(--alert)" : "var(--brand)" }}
          />
        </div>
      )}
      {hasSecondary && (
        <div data-testid="capacity-totals" className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-[var(--text-2)]">
          {done !== null && <span>{done} done now</span>}
          {planned !== null && <span>{planned} planned at start</span>}
          {unsized > 0 && <span>{unsized} unsized</span>}
        </div>
      )}
    </div>
  );
}
