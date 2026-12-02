// The daily load as Rules table F words it: the verdict and its sentence, the
// five facts, the last loads on a time track and the dispatch sentence. The
// day's status is the collector's; this module only words it and never
// recomputes it. Every time is read in America/Sao_Paulo, named here rather
// than taken from the machine, and the current instant is an argument, so a
// test never depends on the clock. Pure on purpose (no `server-only`),
// importing only relative `./` modules, so the transpile-then-`vm` loader of
// the pure tests can load it.
import type { DailyLoadDay, DailyLoadSummary, DayStatus } from "./snapshot-sources";
import { WORK_DASH } from "./work-status";

export const LOAD_TIME_ZONE = "America/Sao_Paulo";

/** Table F: the verdict each `day_status` shows. */
export const LOAD_VERDICTS: Record<DayStatus, string> = {
  ok: "Rodou no horário",
  late: "Rodou atrasada",
  not_run: "Não rodou",
  failed: "Falhou",
  not_expected: "Sem carga esperada",
};

export const LOAD_START_LIMIT = "05:00";
export const LOAD_END_LIMIT = "09:00";
const START_LIMIT_MINUTES = 5 * 60;
const END_LIMIT_MINUTES = 9 * 60;
const TRACK_END_MINUTES = 10 * 60;
const MINUTES_PER_DAY = 24 * 60;
// Past this share of the track the "após 05:00" note goes before the bar, so
// it never runs off the track's right edge.
const NOTE_AFTER_BAR_LIMIT_PERCENT = 85;

export const LOAD_AFTER_LIMIT_NOTE = `após ${LOAD_START_LIMIT}`;
export const LOAD_STALE_SUFFIX = "último recorte coletado";
export const LOAD_DISPATCH_EXPECTED = "● Padrão de disparo por arquivo, como esperado";
export const LOAD_DISPATCH_UNEXPECTED = "Configuração diferente do esperado";

/** The track runs from 00:00 to 10:00, with marks at 05:00 and 09:00. */
export const LOAD_TRACK_MARKS: readonly { label: string; percent: number }[] = [
  { label: "00h", percent: 0 },
  { label: "05h", percent: (START_LIMIT_MINUTES / TRACK_END_MINUTES) * 100 },
  { label: "09h", percent: (END_LIMIT_MINUTES / TRACK_END_MINUTES) * 100 },
];

export interface ZonedTime {
  /** Calendar date in São Paulo, `YYYY-MM-DD`. */
  date: string;
  /** Minutes since that date's midnight, with seconds as a fraction. */
  minutes: number;
  /** `HH:mm`. */
  clock: string;
}

const zonedFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: LOAD_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export function parseInstant(value: string | Date | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function zoned(instant: Date): ZonedTime {
  const parts: Record<string, string> = {};
  for (const part of zonedFormat.formatToParts(instant)) parts[part.type] = part.value;
  const hour = Number(parts.hour);
  const minute = Number(parts.minute);
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: hour * 60 + minute + Number(parts.second) / 60,
    clock: `${parts.hour}:${parts.minute}`,
  };
}

/** Whole days from calendar date `from` to calendar date `to`, both `YYYY-MM-DD`. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** `YYYY-MM-DD` as the screens write a day: `19/11/2026`. Anything else is shown as it came. */
export function formatLoadDate(date: string | null | undefined): string {
  if (typeof date !== "string" || date.trim() === "") return WORK_DASH;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : date;
}

/** Today's calendar date in São Paulo at `now`. */
export function loadToday(now: Date): string {
  return zoned(now).date;
}

/**
 * True when the summary is dated before today in São Paulo: there is no data
 * for today, so Início and Madrugada show the load as unavailable and this
 * screen titles the block as the last cut collected.
 */
export function isLoadBeforeToday(summaryDate: string, now: Date): boolean {
  return summaryDate < loadToday(now);
}

/**
 * A time of the load as `HH:mm` in São Paulo. A time on another day than the
 * load's own date adds that date ("00:41 de 20/11/2026"); a missing or
 * unreadable value is the dash.
 */
export function formatLoadTime(value: string | null | undefined, loadDate: string): string {
  const instant = parseInstant(value);
  if (instant === null) return WORK_DASH;
  const time = zoned(instant);
  return time.date === loadDate ? time.clock : `${time.clock} de ${formatLoadDate(time.date)}`;
}

/**
 * The time between start and end: under a minute "N s", under an hour
 * "N min S s", otherwise "H h M min". A missing time, or an end before the
 * start, is the dash.
 */
export function formatLoadDuration(start: string | null | undefined, end: string | null | undefined): string {
  const from = parseInstant(start);
  const to = parseInstant(end);
  if (from === null || to === null) return WORK_DASH;
  const total = Math.floor((to.getTime() - from.getTime()) / 1000);
  if (total < 0) return WORK_DASH;
  if (total < 60) return `${total} s`;
  if (total < 3600) return `${Math.floor(total / 60)} min ${total % 60} s`;
  return `${Math.floor(total / 3600)} h ${Math.floor((total % 3600) / 60)} min`;
}

/** Minutes from the load date's midnight in São Paulo; a time on the day before is negative. */
function minutesFromLoadDay(instant: Date, loadDate: string): number {
  const time = zoned(instant);
  return daysBetween(loadDate, time.date) * MINUTES_PER_DAY + time.minutes;
}

function startsAfterLimit(start: Date | null, loadDate: string): boolean {
  return start !== null && minutesFromLoadDay(start, loadDate) > START_LIMIT_MINUTES;
}

export interface LoadTrackBar {
  /** Where the bar starts, as a share of the 00:00 to 10:00 track. */
  leftPercent: number;
  /** How long it is, clipped to the track; 0 when it lies wholly outside or has no end. */
  widthPercent: number;
  /** True when the load has a start and no end: the bar is a mark at the start. */
  openEnded: boolean;
  /** False when nothing of it falls on the track (a start after 10:00, say). */
  visible: boolean;
}

const clampToTrack = (minutes: number): number => Math.min(Math.max(minutes, 0), TRACK_END_MINUTES);
const toPercent = (minutes: number): number => Math.round((minutes / TRACK_END_MINUTES) * 10_000) / 100;

/**
 * The bar of one load on the track: from the start, as long as the duration,
 * clipped to 00:00 to 10:00. A load with no start has no bar.
 */
export function loadTrackBar(
  start: string | null | undefined,
  end: string | null | undefined,
  loadDate: string,
): LoadTrackBar | null {
  const from = parseInstant(start);
  if (from === null) return null;
  const startMinutes = minutesFromLoadDay(from, loadDate);
  const to = parseInstant(end);
  const openEnded = to === null;
  const endMinutes = to === null ? startMinutes : Math.max(startMinutes + (to.getTime() - from.getTime()) / 60_000, startMinutes);
  const left = clampToTrack(startMinutes);
  const right = clampToTrack(endMinutes);
  const onTrack = openEnded ? startMinutes >= 0 && startMinutes < TRACK_END_MINUTES : right > left;
  return {
    leftPercent: toPercent(left),
    widthPercent: toPercent(right - left),
    openEnded,
    visible: onTrack,
  };
}

export interface LoadFact {
  key: "start" | "end" | "duration" | "state" | "failures";
  label: string;
  value: string;
  sub: string | null;
}

export interface LoadSummaryView {
  dayStatus: DayStatus;
  /** "Carga de 19/11/2026", with "· último recorte coletado" when dated before today. */
  dayLabel: string;
  isBeforeToday: boolean;
  verdict: string;
  /** The sentence under the verdict, for `ok` and `late` only. */
  sentence: string | null;
  facts: LoadFact[];
}

function textOrDash(value: string | null | undefined): string {
  return typeof value === "string" && value.trim() !== "" ? value : WORK_DASH;
}

function endLimitClause(end: Date, loadDate: string): string {
  const after = minutesFromLoadDay(end, loadDate) > END_LIMIT_MINUTES;
  return after ? `, depois do limite de ${LOAD_END_LIMIT}` : `, antes do limite de ${LOAD_END_LIMIT}`;
}

/**
 * The sentence under the verdict, built from the times as the prototype
 * builds it. A missing time is the dash, and with no end the late sentence
 * says nothing about the end limit, which it cannot know.
 */
function verdictSentence(summary: DailyLoadSummary): string | null {
  const start = formatLoadTime(summary.started_at, summary.date);
  const end = formatLoadTime(summary.finished_at, summary.date);
  if (summary.day_status === "ok") {
    return `Começou às ${start} e terminou às ${end}, dentro da janela esperada.`;
  }
  if (summary.day_status === "late") {
    const finished = parseInstant(summary.finished_at);
    const limit = finished === null ? "" : endLimitClause(finished, summary.date);
    return `Começou às ${start}. O início era esperado até ${LOAD_START_LIMIT}; terminou às ${end}${limit}.`;
  }
  return null;
}

function summaryFacts(summary: DailyLoadSummary): LoadFact[] {
  const failures = typeof summary.failures === "number" ? String(summary.failures) : WORK_DASH;
  const since = typeof summary.failures_since === "string" ? `desde ${formatLoadDate(summary.failures_since)}` : null;
  return [
    { key: "start", label: "Início", value: formatLoadTime(summary.started_at, summary.date), sub: `esperado até ${LOAD_START_LIMIT}` },
    { key: "end", label: "Fim", value: formatLoadTime(summary.finished_at, summary.date), sub: `esperado até ${LOAD_END_LIMIT}` },
    { key: "duration", label: "Duração", value: formatLoadDuration(summary.started_at, summary.finished_at), sub: null },
    { key: "state", label: "Estado do Glue", value: textOrDash(summary.state), sub: null },
    { key: "failures", label: "Falhas da SFN", value: failures, sub: since },
  ];
}

/** The verdict block of the day's summary, read at `now`. */
export function describeLoadSummary(summary: DailyLoadSummary, now: Date): LoadSummaryView {
  const isBeforeToday = isLoadBeforeToday(summary.date, now);
  const day = `Carga de ${formatLoadDate(summary.date)}`;
  return {
    dayStatus: summary.day_status,
    dayLabel: isBeforeToday ? `${day} · ${LOAD_STALE_SUFFIX}` : day,
    isBeforeToday,
    verdict: LOAD_VERDICTS[summary.day_status],
    sentence: verdictSentence(summary),
    facts: summaryFacts(summary),
  };
}

export interface LoadDayRow {
  date: string;
  dateLabel: string;
  state: string;
  start: string;
  end: string;
  duration: string;
  bar: LoadTrackBar | null;
  /** True when the load started after 05:00; the row is drawn in the heavier weight. */
  afterLimit: boolean;
  /** "após 05:00" beside the bar, or `null`. */
  afterLimitNote: string | null;
  /** Which side of the bar the note sits on. */
  noteSide: "after" | "before";
}

/** One of the last loads, as a row of the table and its bar on the track. */
export function describeLoadDay(day: DailyLoadDay): LoadDayRow {
  const bar = loadTrackBar(day.started_at, day.finished_at, day.date);
  const afterLimit = startsAfterLimit(parseInstant(day.started_at), day.date);
  const barEnd = bar === null ? 0 : bar.leftPercent + bar.widthPercent;
  return {
    date: day.date,
    dateLabel: formatLoadDate(day.date),
    state: textOrDash(day.state),
    start: formatLoadTime(day.started_at, day.date),
    end: formatLoadTime(day.finished_at, day.date),
    duration: formatLoadDuration(day.started_at, day.finished_at),
    bar,
    afterLimit,
    afterLimitNote: afterLimit ? LOAD_AFTER_LIMIT_NOTE : null,
    noteSide: barEnd <= NOTE_AFTER_BAR_LIMIT_PERCENT ? "after" : "before",
  };
}

/**
 * The sentence above the dispatch pairs: `true` and `false` each have one, an
 * absent value has neither. It never changes the day's status.
 */
export function describeDispatchExpected(value: boolean | null | undefined): string | null {
  if (value === true) return LOAD_DISPATCH_EXPECTED;
  if (value === false) return LOAD_DISPATCH_UNEXPECTED;
  return null;
}
