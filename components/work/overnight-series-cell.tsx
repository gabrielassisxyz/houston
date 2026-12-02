"use client";
import * as React from "react";
import type { SeriesMetricName } from "@/lib/snapshot-sources";
import {
  SERIES_VIEWBOX_HEIGHT,
  SERIES_VIEWBOX_WIDTH,
  type SeriesCellView,
} from "@/lib/work-series";
import { cn } from "@/lib/utils";

/**
 * One metric cell of the Madrugada services grid: current value, peak (when
 * positive and backed by a series), and the 24-hour sparkline with the night
 * band shaded in America/Sao_Paulo. Without a series (or for an absent metric)
 * only the current value (or a dash) is rendered.
 */
export function OvernightSeriesCell({
  metric,
  cell,
}: {
  metric: SeriesMetricName;
  cell: SeriesCellView;
}) {
  const strokeColor = cell.historical ? "var(--text-2)" : "var(--text)";
  return (
    <div
      data-series-cell={metric}
      data-cell-kind={cell.kind}
      data-cell-historical={cell.historical ? "" : undefined}
      className="flex flex-col gap-1.5"
    >
      <div className="flex items-baseline justify-between gap-2">
        <span
          data-series-current
          className={cn(
            "font-mono text-[15px] font-medium tabular-nums",
            cell.historical ? "text-[var(--text-2)]" : "text-[var(--text)]",
          )}
        >
          {cell.current}
        </span>
        {cell.peak !== null ? (
          <span
            data-series-peak
            className="whitespace-nowrap font-mono text-[11.5px] tabular-nums text-[var(--text-2)]"
          >
            {cell.peak}
          </span>
        ) : null}
      </div>
      {cell.kind === "series" ? (
        <svg
          viewBox={`0 0 ${SERIES_VIEWBOX_WIDTH} ${SERIES_VIEWBOX_HEIGHT}`}
          preserveAspectRatio="none"
          aria-hidden="true"
          data-series-chart
          data-series-has-data={cell.hasData ? "true" : "false"}
          className="block h-[44px] w-full"
        >
          {cell.nightBands.map((band, index) => (
            <rect
              key={`night-${index}`}
              data-night-band
              data-start-percent={band.startPercent}
              data-width-percent={band.widthPercent}
              x={band.x}
              y={0}
              width={band.width}
              height={SERIES_VIEWBOX_HEIGHT}
              fill="var(--surface-3)"
            />
          ))}
          {cell.segments.map((segment, index) => (
            <React.Fragment key={`seg-${index}`}>
              <polygon
                data-series-area
                points={segment.polygon}
                fill={strokeColor}
                opacity={0.07}
              />
              <polyline
                data-series-line
                points={segment.polyline}
                fill="none"
                stroke={strokeColor}
                strokeWidth={1.25}
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
              />
            </React.Fragment>
          ))}
          {cell.dots.map((dot, index) => (
            <circle
              key={`dot-${index}`}
              data-series-dot
              cx={dot.x}
              cy={dot.y}
              r={2.2}
              fill={strokeColor}
            />
          ))}
          <line
            x1={0}
            x2={SERIES_VIEWBOX_WIDTH}
            y1={SERIES_VIEWBOX_HEIGHT - 0.5}
            y2={SERIES_VIEWBOX_HEIGHT - 0.5}
            stroke="var(--border-strong)"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      ) : null}
    </div>
  );
}
