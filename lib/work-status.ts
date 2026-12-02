// Collection state, count, count line and empty-block wording for every work
// source, implementing Rules table A. Pure on purpose (no `server-only`),
// importing nothing at runtime so the transpile-then-`vm` loader of the pure
// tests can load it without a build.

/** Underlying effective state of a source before any historical snapshot overlay. */
export type WorkUnderlyingState =
  | "complete"
  | "partial_historical"
  | "partial_first"
  | "dropped"
  | "error"
  | "auth_expired"
  | "not_collected";

/** Effective display state of a source, including the historical snapshot overlay. */
export type WorkEffectiveState = WorkUnderlyingState | "historical";

export type WorkStatusGlyph = "●" | "◐" | "✕" | "⊘" | "○" | "◌";
export type WorkStatusTone = "muted" | "primary" | "alert";
export type WorkStatusWeight = "regular" | "semibold";

/**
 * Minimal shaped-source surface read by this module. Compatible with every
 * `SummarySource<R>`, `SummaryDailyLoadSource`, and `SummarySeriesSource`.
 * Always reads the effective `status` and `complete` fields on the shaped
 * source, never a raw envelope.
 */
export interface WorkStatusSource {
  status: string;
  complete: boolean;
  last_attempt_at?: string | null;
  last_success_at?: string | null;
  error?: string | null;
  dropped?: number;
  records?: readonly unknown[];
}

export interface WorkStatusOptions {
  /** True when the snapshot hook is holding the last good snapshot after a failed read. */
  historical?: boolean;
  /** Total record count to display; defaults to `source.records.length` (or 0). */
  total?: number;
  /** Visible record count after filtering for `countLine`; defaults to `total`. */
  shown?: number;
}

export interface WorkStatusDisplay {
  state: WorkEffectiveState;
  underlyingState: WorkUnderlyingState;
  glyph: WorkStatusGlyph;
  label: string;
  tone: WorkStatusTone;
  weight: WorkStatusWeight;
  note: string | null;
  count: string;
  countLine: string;
  timestamp: string | null;
  isComplete: boolean;
  isHistorical: boolean;
  isMinimum: boolean;
  isNotCollected: boolean;
}

export interface WorkEmptyBlock {
  title: string;
  body: string;
  clearLabel: string | null;
}

export interface WorkEmptyOptions {
  /** Total records in the source before any text or chip filter. */
  total: number;
  /** Active text filter, if any. */
  filter?: string;
}

export const WORK_DASH = "—";

const NOTE_PARTIAL_HISTORICAL =
  "A coleta foi parcial; o último snapshot completo foi mantido e aparece como histórico.";
const NOTE_PARTIAL_FIRST =
  "Primeira tentativa, incompleta: a contagem exibida é um mínimo.";
const NOTE_ERROR =
  "A última coleta falhou. Registros exibidos, se houver, são históricos e podem ter mudado.";
const NOTE_AUTH_EXPIRED =
  "A última coleta falhou: a sessão precisa ser renovada fora do Houston. Registros exibidos, se houver, são históricos e podem ter mudado.";

function nonBlank(value: string | null | undefined): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function droppedCountOf(source: WorkStatusSource | null | undefined): number {
  const raw = source?.dropped;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return 0;
  return Math.floor(raw);
}

/**
 * Classify a shaped source into its underlying state according to Rules table A.
 * A source that says `ok` and is not complete, or had a record dropped, is
 * partial. When the only thing wrong with a source is records the reader
 * dropped (no collector error, and either raw `ok`+`complete` or shaped
 * `partial` with `dropped > 0` and no `error`), it takes the dropped-records
 * row rather than either partial note.
 */
export function classifyWorkSource(
  source: WorkStatusSource | null | undefined,
): WorkUnderlyingState {
  if (!source || source.status === "not_collected") return "not_collected";
  if (source.status === "error") return "error";
  if (source.status === "auth_expired") return "auth_expired";

  const dropped = droppedCountOf(source);
  const hasError = nonBlank(source.error) !== null;
  const hasEarlierSuccess = nonBlank(source.last_success_at) !== null;

  if (source.status === "ok") {
    if (source.complete === true && dropped === 0) return "complete";
    if (source.complete === true && dropped > 0 && !hasError) return "dropped";
    return hasEarlierSuccess ? "partial_historical" : "partial_first";
  }
  if (source.status === "partial") {
    if (dropped > 0 && !hasError) return "dropped";
    return hasEarlierSuccess ? "partial_historical" : "partial_first";
  }
  return "error";
}

/** Format the sidebar / card count for a source from its underlying state. */
export function formatWorkCount(
  underlyingState: WorkUnderlyingState,
  total: number,
): string {
  if (underlyingState === "complete") return String(total);
  if (underlyingState === "partial_first" || underlyingState === "dropped") {
    return `${total}+`;
  }
  return WORK_DASH;
}

/** Format the list count line according to Rules table A. */
export function formatWorkCountLine(
  state: WorkEffectiveState,
  shown: number,
  total: number,
): string {
  if (state === "not_collected") return "Total desconhecido";
  if (state === "complete") return `${shown} de ${total} registros`;
  if (state === "partial_first" || state === "dropped") {
    return `${shown} de ${total}+ registros · contagem mínima`;
  }
  return `${shown} de ${total} registros históricos · total não confirmado`;
}

function droppedNote(dropped: number): string {
  return `${dropped} registro(s) inválido(s) descartado(s): a contagem exibida é um mínimo.`;
}

function presentationOf(
  state: WorkEffectiveState,
  dropped: number,
): {
  glyph: WorkStatusGlyph;
  label: string;
  tone: WorkStatusTone;
  weight: WorkStatusWeight;
  note: string | null;
} {
  switch (state) {
    case "complete":
      return {
        glyph: "●",
        label: "Coleta completa",
        tone: "muted",
        weight: "regular",
        note: null,
      };
    case "partial_historical":
      return {
        glyph: "◐",
        label: "Coleta parcial",
        tone: "primary",
        weight: "semibold",
        note: NOTE_PARTIAL_HISTORICAL,
      };
    case "partial_first":
      return {
        glyph: "◐",
        label: "Coleta parcial",
        tone: "primary",
        weight: "semibold",
        note: NOTE_PARTIAL_FIRST,
      };
    case "dropped":
      return {
        glyph: "◐",
        label: "Coleta parcial",
        tone: "primary",
        weight: "semibold",
        note: droppedNote(dropped),
      };
    case "error":
      return {
        glyph: "✕",
        label: "Erro na coleta",
        tone: "alert",
        weight: "semibold",
        note: NOTE_ERROR,
      };
    case "auth_expired":
      return {
        glyph: "⊘",
        label: "Sessão expirada",
        tone: "alert",
        weight: "semibold",
        note: NOTE_AUTH_EXPIRED,
      };
    case "not_collected":
      return {
        glyph: "○",
        label: "Não coletado",
        tone: "primary",
        weight: "semibold",
        note: null,
      };
    case "historical":
      return {
        glyph: "◌",
        label: "Histórico",
        tone: "primary",
        weight: "semibold",
        note: null,
      };
  }
}

/**
 * Derive glyph, label, tone, weight, note, count, count line and timestamp for
 * one shaped source from Rules table A.
 */
export function describeWorkStatus(
  source: WorkStatusSource | null | undefined,
  options: WorkStatusOptions = {},
): WorkStatusDisplay {
  const underlyingState = classifyWorkSource(source);
  const isSnapshotHistorical = options.historical === true && underlyingState !== "not_collected";
  const state: WorkEffectiveState = isSnapshotHistorical ? "historical" : underlyingState;
  const dropped = droppedCountOf(source);
  const total =
    typeof options.total === "number"
      ? options.total
      : Array.isArray(source?.records)
        ? source.records.length
        : 0;
  const shown = typeof options.shown === "number" ? options.shown : total;
  const view = presentationOf(state, dropped);
  const count = formatWorkCount(underlyingState, total);
  const countLine = formatWorkCountLine(state, shown, total);
  const timestamp =
    state === "not_collected"
      ? null
      : (nonBlank(source?.last_success_at) ?? nonBlank(source?.last_attempt_at));

  return {
    state,
    underlyingState,
    glyph: view.glyph,
    label: view.label,
    tone: view.tone,
    weight: view.weight,
    note: view.note,
    count,
    countLine,
    timestamp,
    isComplete: state === "complete",
    isHistorical:
      state === "historical" ||
      state === "partial_historical" ||
      state === "error" ||
      state === "auth_expired",
    isMinimum: state === "partial_first" || state === "dropped",
    isNotCollected: state === "not_collected",
  };
}

/**
 * Derive the empty-block title, body and optional clear-filter label for a
 * list panel with zero visible rows, following Rules table A.
 */
export function describeWorkEmptyBlock(
  status: Pick<WorkStatusDisplay, "isNotCollected" | "isComplete">,
  options: WorkEmptyOptions,
): WorkEmptyBlock {
  if (status.isNotCollected) {
    return {
      title: "Ainda não coletado",
      body: "Nenhuma tentativa utilizável até agora. O total é desconhecido, não zero.",
      clearLabel: null,
    };
  }
  if (options.total > 0) {
    const filter = nonBlank(options.filter);
    if (filter !== null) {
      return {
        title: "Nenhum registro corresponde ao filtro",
        body: `Nada encontrado para "${filter}". Os registros continuam na coleta.`,
        clearLabel: "Limpar filtro",
      };
    }
    return {
      title: "Nenhum registro deste tipo",
      body: "Os outros tipos continuam na coleta.",
      clearLabel: null,
    };
  }
  if (status.isComplete) {
    return {
      title: "Nenhum registro nesta coleta",
      body: "A coleta completa retornou 0 registros para o escopo configurado. É um zero confirmado.",
      clearLabel: null,
    };
  }
  return {
    title: "Nenhum registro nesta coleta",
    body: "Não há registros históricos para mostrar. O total não está confirmado.",
    clearLabel: null,
  };
}
