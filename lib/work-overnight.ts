// Madrugada (overnight screen) composition: header date, new-incident selection
// (reusing `lib/work-compare.ts`), today's daily load and previous four loads
// (reusing `lib/work-load.ts`), and the services grid with series or fallback
// join (reusing `lib/work-observability.ts` and `lib/work-series.ts`).
//
// Pure on purpose (no `server-only`), importing only relative `./` modules so
// the transpile-then-`vm` loader of the pure tests can load it without a build.
import type {
  ComparisonBlock,
  DayStatus,
  ObservabilityApmRecord,
  ObservabilityLogRecord,
  ObservabilityMonitorRecord,
  SeriesMetricName,
} from "./snapshot-sources";
import { describeWorkComparison } from "./work-compare";
import {
  LOAD_TIME_ZONE,
  LOAD_VERDICTS,
  describeLoadDay,
  formatLoadDate,
  formatLoadDuration,
  formatLoadTime,
  isLoadBeforeToday,
  parseInstant,
} from "./work-load";
import { indexSource, joinObservabilitySources } from "./work-observability";
import {
  buildFallbackCell,
  buildSeriesCell,
  computeHourMarks,
  type SeriesCellView,
  type SeriesHourMark,
} from "./work-series";
import {
  WORK_DASH,
  describeWorkEmptyBlock,
  describeWorkStatus,
  type WorkEmptyBlock,
  type WorkStatusDisplay,
} from "./work-status";
import type {
  SummaryDailyLoadSource,
  SummaryIncidentRecord,
  SummarySeriesSource,
  SummarySource,
} from "./work-summary";

const CARD_NOT_COLLECTED_DASH = "–";

const headerDateFormat = new Intl.DateTimeFormat("pt-BR", {
  timeZone: LOAD_TIME_ZONE,
  weekday: "long",
  day: "numeric",
  month: "long",
});

const shortWeekdayFormat = new Intl.DateTimeFormat("pt-BR", {
  timeZone: LOAD_TIME_ZONE,
  weekday: "short",
});

/** Header subtitle for Madrugada: "Quinta-feira, 19 de novembro", in São Paulo. */
export function formatOvernightHeaderDate(now: Date): string {
  const raw = headerDateFormat.format(now);
  return raw.length > 0 ? raw[0].toUpperCase() + raw.slice(1) : raw;
}

/** Previous-load column heading: "qua 18/11", read from `YYYY-MM-DD`. */
export function formatOvernightLoadDayLabel(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return formatLoadDate(date);
  const weekday = shortWeekdayFormat
    .format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0)))
    .replace(/\.$/, "");
  return `${weekday} ${match[3]}/${match[2]}`;
}

/** Compact priority code for a Madrugada incident row (`"P3 (Moderada)"` -> `"P3"`), or a dash. */
export function formatOvernightPriority(priority: string | null | undefined): string {
  if (typeof priority !== "string") return WORK_DASH;
  const trimmed = priority.trim();
  if (trimmed === "") return WORK_DASH;
  return trimmed.split(/\s+/)[0] ?? WORK_DASH;
}

export interface OvernightServiceRow {
  service: string;
  cells: Record<SeriesMetricName, SeriesCellView>;
}

export interface OvernightServicesSources {
  series: SummarySeriesSource | null | undefined;
  logs: SummarySource<ObservabilityLogRecord> | null | undefined;
  apm: SummarySource<ObservabilityApmRecord> | null | undefined;
  monitors: SummarySource<ObservabilityMonitorRecord> | null | undefined;
}

export interface OvernightServicesView {
  mode: "series" | "fallback" | "empty";
  status: WorkStatusDisplay;
  rows: OvernightServiceRow[];
  hourMarks: SeriesHourMark[];
  empty: WorkEmptyBlock | null;
}

function hasValidSeriesWindow(series: SummarySeriesSource | null | undefined): series is SummarySeriesSource & {
  interval_minutes: number;
  end_at: string;
} {
  if (!series) return false;
  return (
    typeof series.interval_minutes === "number" &&
    Number.isSafeInteger(series.interval_minutes) &&
    series.interval_minutes > 0 &&
    parseInstant(series.end_at) !== null
  );
}

/**
 * Build the Services section of Madrugada. Uses `series` when it carries
 * records with a valid window (deduplicating through `indexSource` so a
 * repeated service marks the source incomplete); shows Table A's confirmed
 * empty block when `series` is complete with zero records; otherwise reuses
 * `joinObservabilitySources` for current log/APM values with dashes in the two
 * CloudWatch columns, keeping the `series` source's own Table A state.
 */
export function buildOvernightServicesView(
  sources: OvernightServicesSources,
  options: { historical?: boolean } = {},
): OvernightServicesView {
  const historical = options.historical === true;
  const indexedSeries = indexSource(sources.series);
  const seriesStatus = describeWorkStatus(indexedSeries.source, { historical });

  if (!seriesStatus.isNotCollected && indexedSeries.byService.size > 0 && hasValidSeriesWindow(sources.series)) {
    const intervalMinutes = sources.series.interval_minutes;
    const endAt = sources.series.end_at;
    const rows: OvernightServiceRow[] = [...indexedSeries.byService.values()].map((record) => ({
      service: record.service,
      cells: {
        log_errors: buildSeriesCell(record.metrics.log_errors, {
          intervalMinutes,
          endAt,
          historical: seriesStatus.isHistorical,
        }),
        latency_p95_ms: buildSeriesCell(record.metrics.latency_p95_ms, {
          intervalMinutes,
          endAt,
          historical: seriesStatus.isHistorical,
        }),
        requests: buildSeriesCell(record.metrics.requests, {
          intervalMinutes,
          endAt,
          historical: seriesStatus.isHistorical,
        }),
        errors_5xx: buildSeriesCell(record.metrics.errors_5xx, {
          intervalMinutes,
          endAt,
          historical: seriesStatus.isHistorical,
        }),
      },
    }));
    return {
      mode: "series",
      status: seriesStatus,
      rows,
      hourMarks: computeHourMarks(endAt),
      empty: null,
    };
  }

  if (seriesStatus.isComplete && indexedSeries.byService.size === 0) {
    return {
      mode: "empty",
      status: seriesStatus,
      rows: [],
      hourMarks: [],
      empty: describeWorkEmptyBlock(seriesStatus, { total: 0 }),
    };
  }

  const joined = joinObservabilitySources(
    { logs: sources.logs, apm: sources.apm, monitors: sources.monitors },
    { historical },
  );
  const [logsStatus, apmStatus, monitorsStatus] = joined.blocks.map((block) => block.status);

  if (joined.rows.length === 0) {
    const allNotCollected =
      seriesStatus.isNotCollected &&
      logsStatus.isNotCollected &&
      apmStatus.isNotCollected &&
      monitorsStatus.isNotCollected;
    const fallbackConfirmedEmpty =
      seriesStatus.isNotCollected &&
      logsStatus.isComplete &&
      apmStatus.isComplete &&
      monitorsStatus.isComplete;
    return {
      mode: "empty",
      status: seriesStatus,
      rows: [],
      hourMarks: [],
      empty: describeWorkEmptyBlock({ isNotCollected: allNotCollected, isComplete: fallbackConfirmedEmpty }, { total: 0 }),
    };
  }

  const rows: OvernightServiceRow[] = joined.rows.map(({ service, log, apm }) => ({
    service,
    cells: {
      log_errors: buildFallbackCell(log?.errors_last_hour, logsStatus.isHistorical),
      latency_p95_ms: buildFallbackCell(apm?.status === "ok" ? apm.latency_p95_ms : undefined, apmStatus.isHistorical),
      requests: buildFallbackCell(undefined, false),
      errors_5xx: buildFallbackCell(undefined, false),
    },
  }));

  return {
    mode: "fallback",
    status: seriesStatus,
    rows,
    hourMarks: [],
    empty: null,
  };
}

export type OvernightLoadGlyphTone = "text" | "muted" | "alert";
export type OvernightLoadCardBg = "brand" | "alert" | "muted";

export interface OvernightLoadTodayView {
  available: boolean;
  frameGlyph: string;
  frameTone: OvernightLoadGlyphTone;
  cardGlyph: string;
  cardBg: OvernightLoadCardBg;
  label: string;
  dayStatus: DayStatus | null;
  start: string;
  end: string;
  duration: string;
}

export interface OvernightLoadPreviousDay {
  date: string;
  label: string;
  glyph: string;
  start: string;
  end: string;
  duration: string;
}

export interface OvernightLoadView {
  status: WorkStatusDisplay;
  today: OvernightLoadTodayView;
  previous: OvernightLoadPreviousDay[];
}

// Prototype draws `✓` (brand) for ok, `!` (alert) for non-ok/unavailable, and
// `–` (en dash, muted) for not collected on the Hoje card; and `✓`, `⊘`, `—`
// on the frame entry. Table F's non-ok collected statuses (`late`, `failed`,
// `not_run`) stay inside that glyph vocabulary (`!`), with `not_expected`
// sharing the neutral dash mark.
const DAY_STATUS_GLYPH: Record<
  DayStatus,
  { frameGlyph: string; frameTone: OvernightLoadGlyphTone; cardGlyph: string; cardBg: OvernightLoadCardBg }
> = {
  ok: { frameGlyph: "✓", frameTone: "text", cardGlyph: "✓", cardBg: "brand" },
  late: { frameGlyph: "!", frameTone: "text", cardGlyph: "!", cardBg: "alert" },
  failed: { frameGlyph: "!", frameTone: "alert", cardGlyph: "!", cardBg: "alert" },
  not_run: { frameGlyph: "!", frameTone: "alert", cardGlyph: "!", cardBg: "alert" },
  not_expected: { frameGlyph: WORK_DASH, frameTone: "muted", cardGlyph: CARD_NOT_COLLECTED_DASH, cardBg: "muted" },
};

function unavailableToday(
  frameGlyph: string,
  frameTone: OvernightLoadGlyphTone,
  cardGlyph: string,
  cardBg: OvernightLoadCardBg,
  reason: string,
): OvernightLoadTodayView {
  return {
    available: false,
    frameGlyph,
    frameTone,
    cardGlyph,
    cardBg,
    label: `Carga diária: ${reason}`,
    dayStatus: null,
    start: WORK_DASH,
    end: WORK_DASH,
    duration: WORK_DASH,
  };
}

/**
 * Derive today's load card + frame entry glyph and the four previous loads
 * from `daily_load`, delegating all day verdicts, time formatting and day
 * boundaries in São Paulo to `lib/work-load.ts`. Previous days carry no
 * `day_status` in the contract, so they draw `✓` as the prototype does without
 * matching deployment-specific run state names.
 */
export function describeOvernightLoad(
  source: SummaryDailyLoadSource | null | undefined,
  now: Date,
  options: { historical?: boolean } = {},
): OvernightLoadView {
  const historical = options.historical === true;
  const status = describeWorkStatus(source, { historical, total: 0 });

  let today: OvernightLoadTodayView;
  if (!source || status.isNotCollected) {
    today = unavailableToday(WORK_DASH, "muted", CARD_NOT_COLLECTED_DASH, "muted", "Não coletado");
  } else if (historical) {
    today = unavailableToday("⊘", "alert", "!", "alert", "Histórico");
  } else if (status.state === "auth_expired") {
    today = unavailableToday("⊘", "alert", "!", "alert", "Sessão expirada");
  } else if (status.state === "error") {
    today = unavailableToday("⊘", "alert", "!", "alert", "Erro na coleta");
  } else if (source.summary === undefined || isLoadBeforeToday(source.summary.date, now)) {
    today = unavailableToday("⊘", "alert", "!", "alert", "Sem dado de hoje");
  } else {
    const summary = source.summary;
    const style = DAY_STATUS_GLYPH[summary.day_status];
    today = {
      available: true,
      frameGlyph: style.frameGlyph,
      frameTone: style.frameTone,
      cardGlyph: style.cardGlyph,
      cardBg: style.cardBg,
      label: `Carga diária: ${LOAD_VERDICTS[summary.day_status]}`,
      dayStatus: summary.day_status,
      start: formatLoadTime(summary.started_at, summary.date),
      end: formatLoadTime(summary.finished_at, summary.date),
      duration: formatLoadDuration(summary.started_at, summary.finished_at),
    };
  }

  const previous = (source?.days ?? [])
    .filter((day) => isLoadBeforeToday(day.date, now))
    .slice(0, 4)
    .map((day) => {
      const described = describeLoadDay(day);
      return {
        date: day.date,
        label: formatOvernightLoadDayLabel(day.date),
        glyph: "✓",
        start: described.start,
        end: described.end,
        duration: described.duration,
      };
    });

  return { status, today, previous };
}

/**
 * Incidents marked `new` by an available comparison on a complete (and
 * non-historical) incidents source. Empty whenever the comparison is
 * unavailable or there are no new incidents.
 */
export function selectNewIncidents(
  source: SummarySource<SummaryIncidentRecord> | null | undefined,
  comparison: ComparisonBlock | null | undefined,
  options: { historical?: boolean } = {},
): SummaryIncidentRecord[] {
  const comp = describeWorkComparison(source, comparison, "incidents", options);
  if (!comp.available) return [];
  return (source?.records ?? []).filter((record) => comp.marksFor(record.key).isNew);
}
