// Esteira, the pipeline screen: the five panels of Rules table E, built from the
// summary's `pipeline` source. Pure on purpose (no `server-only`), importing
// only relative `./` modules, so the transpile-then-`vm` loader of the pure
// tests can load it without a build.
//
// The anomalies, the gates and the existing pull requests are computed by the
// collector; this module only selects, orders and words them. Links arrive
// already vetted by the summary (`lib/work-summary.ts`), never built here.
// Instants stay as exported: the screen formats them in the browser's time.

import { isIsoDateTime } from "./snapshot-detail";
import { WORK_DASH, classifyWorkSource, type WorkStatusSource } from "./work-status";
import type {
  SummaryIssueRecord,
  SummaryPipelineRecord,
  SummaryPrRecord,
  SummaryRunRecord,
} from "./work-summary";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** "Falhas recentes" keeps failures created no more than this long before the reference. */
export const PIPELINE_FAILURE_WINDOW_MS = 14 * DAY_MS;

export const PIPELINE_FAILED_CONCLUSIONS: readonly string[] = ["failure", "timed_out", "startup_failure"];

/** The anomaly wordings, in the order Motivo lists them. */
export const PIPELINE_ANOMALY_WORDINGS: readonly (readonly [string, string])[] = [
  ["multiple_main", "Mais de um PR para main"],
  ["dependabot_main", "Dependabot para main"],
  ["stale_release", "Release aberta há mais do que o limite"],
];

const AUTHOR_WORDINGS: Readonly<Record<string, string>> = {
  bot: "Bot",
  dependabot: "Dependabot",
  human: "Pessoa",
};

export const PIPELINE_NOT_CONFIRMED = "Não confirmados";
export const PIPELINE_GATE_NONE = "Sem código nas annotations";
export const PIPELINE_KNOWN_WARNING = "Aviso conhecido, não bloqueante";

/** The surface of the summary's pipeline source this module reads. */
export interface PipelineSource extends WorkStatusSource {
  last_success_at?: string | null;
  records?: readonly SummaryPipelineRecord[];
}

/** A link out, already vetted by the summary, with the text it shows. */
export interface PipelineLink {
  text: string;
  href: string | null;
}

export interface PipelineWaitingRow {
  key: string;
  repo: string;
  head: string;
  age: string;
  changes: string;
  schedule: string;
  run: PipelineLink;
}

export interface PipelineAnomalyRow {
  key: string;
  repo: string;
  pr: PipelineLink;
  route: string;
  author: string;
  /** `created_at` as exported, or null when the record has none. */
  openedAt: string | null;
  reason: string;
}

export interface PipelineFailureRow {
  key: string;
  repo: string;
  head: string;
  createdAt: string | null;
  gate: string;
  /** "Aviso conhecido, não bloqueante" when `known_warning` is true. */
  gateNote: string | null;
  run: PipelineLink;
}

export interface PipelineExistingPrRow {
  key: string;
  repo: string;
  head: string;
  prs: PipelineLink[];
  run: PipelineLink;
}

export interface PipelineReadingRow {
  key: string;
  repo: string;
  reading: string;
  reason: string;
}

export interface PipelineView {
  /** The instant ages and the 14 days are measured against, or null with neither. */
  reference: string | null;
  waiting: PipelineWaitingRow[];
  anomalies: PipelineAnomalyRow[];
  failures: PipelineFailureRow[];
  existingPrs: PipelineExistingPrRow[];
  /** The rows of "Leituras não confirmadas", or null when the panel does not exist. */
  readings: PipelineReadingRow[] | null;
  /** "orçamento de chamadas: N de M usadas nesta coleta", or null without a budget record. */
  budgetLine: string | null;
}

function instantMs(value: unknown): number | null {
  if (typeof value !== "string" || !isIsoDateTime(value)) return null;
  return Date.parse(value);
}

function textOrDash(value: unknown): string {
  return typeof value === "string" && value.trim() !== "" ? value : WORK_DASH;
}

/**
 * The instant ages are measured against: the snapshot's `generated_at`, or,
 * while the real file has none, the pipeline source's `last_success_at`.
 */
export function pipelineReference(
  generatedAt: string | null | undefined,
  source: Pick<PipelineSource, "last_success_at"> | null | undefined,
): string | null {
  if (instantMs(generatedAt) !== null) return generatedAt as string;
  const success = source?.last_success_at;
  if (instantMs(success) !== null) return success as string;
  return null;
}

/**
 * Age of a creation instant: whole days ("N d"), else whole hours ("N h"),
 * else "< 1 h"; a dash when the creation is in the future or unreadable, or
 * when there is no reference to measure against.
 */
export function formatPipelineAge(createdAt: unknown, reference: string | null): string {
  const created = instantMs(createdAt);
  const at = instantMs(reference);
  if (created === null || at === null) return WORK_DASH;
  const elapsed = at - created;
  if (elapsed < 0) return WORK_DASH;
  const days = Math.floor(elapsed / DAY_MS);
  if (days >= 1) return `${days} d`;
  const hours = Math.floor(elapsed / HOUR_MS);
  if (hours >= 1) return `${hours} h`;
  return "< 1 h";
}

/**
 * Motivo of a pull request: the known anomalies in table E's order, joined by
 * " · ". A code the table does not word is shown as exported after them,
 * because the collector computed it and hiding it would empty the reason.
 */
export function wordPipelineAnomalies(anomalies: readonly string[] | null | undefined): string {
  const codes = Array.isArray(anomalies) ? anomalies.filter((code) => typeof code === "string" && code.trim() !== "") : [];
  const known = new Set(PIPELINE_ANOMALY_WORDINGS.map(([code]) => code));
  const words = PIPELINE_ANOMALY_WORDINGS.filter(([code]) => codes.includes(code)).map(([, word]) => word);
  const unknown = [...new Set(codes.filter((code) => !known.has(code)))];
  const all = [...words, ...unknown];
  return all.length > 0 ? all.join(" · ") : WORK_DASH;
}

/** Autor: `bot`, `dependabot` and `human` are worded; `unknown` or absent is a dash. */
export function wordPipelineAuthor(author: unknown): string {
  return typeof author === "string" && Object.prototype.hasOwnProperty.call(AUTHOR_WORDINGS, author)
    ? AUTHOR_WORDINGS[author]
    : WORK_DASH;
}

function nonBlankList(list: readonly string[] | null | undefined): string[] {
  return Array.isArray(list) ? list.filter((item) => typeof item === "string" && item.trim() !== "") : [];
}

/**
 * CHGs and Agendamento: the list joined by " · ". An empty or absent list is a
 * dash when the annotations were read in full, otherwise "Não confirmados".
 */
export function wordAnnotatedList(
  list: readonly string[] | null | undefined,
  annotationsComplete: boolean | undefined,
): string {
  const items = nonBlankList(list);
  if (items.length > 0) return items.join(" · ");
  return annotationsComplete === true ? WORK_DASH : PIPELINE_NOT_CONFIRMED;
}

/**
 * Gate: the gates joined by " · ". With none, "Sem código nas annotations"
 * when the annotations were read in full, otherwise "Não confirmados".
 */
export function wordPipelineGate(gates: readonly string[] | null | undefined, annotationsComplete: boolean | undefined): string {
  const items = nonBlankList(gates);
  if (items.length > 0) return items.join(" · ");
  return annotationsComplete === true ? PIPELINE_GATE_NONE : PIPELINE_NOT_CONFIRMED;
}

/** The budget line from the budget issue: N is `used`, or the limit when absent. */
export function wordPipelineBudget(limit: number, used: number | undefined): string {
  const spent = typeof used === "number" ? used : limit;
  return `orçamento de chamadas: ${spent} de ${limit} usadas nesta coleta`;
}

function isRun(record: SummaryPipelineRecord): record is SummaryRunRecord {
  return record.kind === "run";
}

function isPr(record: SummaryPipelineRecord): record is SummaryPrRecord {
  return record.kind === "pr";
}

function isIssue(record: SummaryPipelineRecord): record is SummaryIssueRecord {
  return record.kind === "issue";
}

function isBudget(record: SummaryIssueRecord): record is Extract<SummaryIssueRecord, { part: "budget" }> {
  return record.part === "budget";
}

function compareKeys(a: { key: string }, b: { key: string }): number {
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

/**
 * Order by creation, then by key. A record whose creation does not read as an
 * instant goes after every dated one, whichever the direction.
 */
function byCreation<R extends { key: string; created_at?: string | null }>(direction: "oldest" | "newest") {
  return (a: R, b: R): number => {
    const at = instantMs(a.created_at);
    const bt = instantMs(b.created_at);
    if (at !== bt) {
      if (at === null) return 1;
      if (bt === null) return -1;
      return direction === "oldest" ? at - bt : bt - at;
    }
    return compareKeys(a, b);
  };
}

function runLinkOf(run: SummaryRunRecord): PipelineLink {
  return { text: `Run ${run.id}`, href: run.link };
}

/**
 * True when a failed run is recent enough for "Falhas recentes": created no
 * more than 14 days before the reference. With no reference every failure
 * counts; with one, a creation that does not read as an instant does not.
 */
export function isRecentFailure(createdAt: unknown, reference: string | null): boolean {
  const at = instantMs(reference);
  if (at === null) return true;
  const created = instantMs(createdAt);
  if (created === null) return false;
  return at - created <= PIPELINE_FAILURE_WINDOW_MS;
}

function waitingRows(runs: readonly SummaryRunRecord[], reference: string | null): PipelineWaitingRow[] {
  return runs
    .filter((run) => run.status === "waiting")
    .sort(byCreation("oldest"))
    .map((run) => ({
      key: run.key,
      repo: textOrDash(run.repo),
      head: textOrDash(run.head),
      age: formatPipelineAge(run.created_at, reference),
      changes: wordAnnotatedList(run.changes, run.annotations_complete),
      schedule: wordAnnotatedList(run.scheduled_for, run.annotations_complete),
      run: runLinkOf(run),
    }));
}

function anomalyRows(prs: readonly SummaryPrRecord[]): PipelineAnomalyRow[] {
  return prs
    .filter((pr) => pr.base === "main" && Array.isArray(pr.anomalies) && pr.anomalies.length > 0)
    .sort(byCreation("newest"))
    .map((pr) => ({
      key: pr.key,
      repo: textOrDash(pr.repo),
      pr: { text: `PR #${pr.number}`, href: pr.link },
      route: `${textOrDash(pr.head)} → ${textOrDash(pr.base)}`,
      author: wordPipelineAuthor(pr.author),
      openedAt: typeof pr.created_at === "string" && pr.created_at.trim() !== "" ? pr.created_at : null,
      reason: wordPipelineAnomalies(pr.anomalies),
    }));
}

function failureRows(runs: readonly SummaryRunRecord[], reference: string | null): PipelineFailureRow[] {
  return runs
    .filter((run) => run.conclusion !== null && PIPELINE_FAILED_CONCLUSIONS.includes(run.conclusion))
    .filter((run) => isRecentFailure(run.created_at, reference))
    .sort(byCreation("newest"))
    .map((run) => ({
      key: run.key,
      repo: textOrDash(run.repo),
      head: textOrDash(run.head),
      createdAt: typeof run.created_at === "string" && run.created_at.trim() !== "" ? run.created_at : null,
      gate: wordPipelineGate(run.gates, run.annotations_complete),
      gateNote: run.known_warning === true ? PIPELINE_KNOWN_WARNING : null,
      run: runLinkOf(run),
    }));
}

function existingPrRows(runs: readonly SummaryRunRecord[]): PipelineExistingPrRow[] {
  return runs
    .filter((run) => run.conclusion === "success" && Array.isArray(run.existing_prs) && run.existing_prs.length > 0)
    .sort(byCreation("newest"))
    .map((run) => ({
      key: run.key,
      repo: textOrDash(run.repo),
      head: textOrDash(run.head),
      prs: run.existing_prs.map((pr) => ({ text: `#${pr.number}`, href: pr.link })),
      run: runLinkOf(run),
    }));
}

function readingOf(issue: Exclude<SummaryIssueRecord, { part: "budget" }>): string {
  const part = textOrDash(issue.part);
  return typeof issue.run_id === "number" ? `${part} · Run ${issue.run_id}` : part;
}

const PARTIAL_STATES = new Set(["partial_historical", "partial_first", "dropped"]);

/**
 * The five panels of Rules table E. "Leituras não confirmadas" exists only
 * while the source is partial (the ◐ rows of table A); the budget issue is
 * never one of its rows but its line.
 */
export function buildPipelineView(
  source: PipelineSource | null | undefined,
  generatedAt: string | null | undefined,
): PipelineView {
  const records = Array.isArray(source?.records) ? source.records : [];
  const reference = pipelineReference(generatedAt, source);
  const runs = records.filter(isRun);
  const prs = records.filter(isPr);
  const issues = records.filter(isIssue);
  const budget = issues.find(isBudget);
  const partial = PARTIAL_STATES.has(classifyWorkSource(source));
  const readings = partial
    ? issues
        .filter((issue): issue is Exclude<SummaryIssueRecord, { part: "budget" }> => !isBudget(issue))
        .map((issue) => ({
          key: issue.key,
          repo: textOrDash(issue.repo),
          reading: readingOf(issue),
          reason: textOrDash(issue.error),
        }))
    : null;
  return {
    reference,
    waiting: waitingRows(runs, reference),
    anomalies: anomalyRows(prs),
    failures: failureRows(runs, reference),
    existingPrs: existingPrRows(runs),
    readings,
    budgetLine: partial && budget !== undefined ? wordPipelineBudget(budget.limit, budget.used) : null,
  };
}

/** Início's three counts: the row counts of the first three panels. */
export function pipelineHomeCounts(view: Pick<PipelineView, "waiting" | "anomalies" | "failures">): {
  waiting: number;
  anomalies: number;
  failures: number;
} {
  return { waiting: view.waiting.length, anomalies: view.anomalies.length, failures: view.failures.length };
}
