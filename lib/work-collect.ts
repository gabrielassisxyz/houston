// Collection requests from the hub to the collector: whether they are offered, the call, and
// the reading of the collector's answer. Pure on purpose (no `server-only`, only relative `./`
// imports): the routes hand it the config and the incoming request, and the pure half of
// scripts/test-work-collect.mjs loads it without a build, with a fake `fetch`.
//
// The collector's address comes from the config, so the call follows no redirect, is bounded
// in time and in size, never targets Houston itself, and its answer is rebuilt field by field:
// neither the collector's body nor the token ever reaches an answer.
import { isIsoDateTime, isPlainObject } from "./snapshot-detail";
import { isSelfTarget } from "./work-probe";

export const COLLECT_TIMEOUT_MS = 5000;
export const COLLECT_MAX_BODY_BYTES = 65536;
export const COLLECT_TOKEN_HEADER = "X-Houston-Token";

/** `start` is the hub's `POST /api/work/collect`; `status` is `GET /api/work/collect/status`. */
export type CollectCall = "start" | "status";

const COLLECTOR_PATHS: Record<CollectCall, string> = {
  start: "/api/collect",
  status: "/api/collect/status",
};

/**
 * `started`: the collector answered `202` to a start. `already_running` and `not_started`: it
 * answered a valid status with `running` true or false; on a status read they mean a run is or
 * is not in progress, not that anything went wrong. `unauthorized`: it answered `403`.
 * `unavailable`: anything else.
 */
export type CollectOutcome = "started" | "already_running" | "not_started" | "unauthorized" | "unavailable";

export interface CollectStatus {
  running: boolean;
  runId: number | null;
  startedAt: string | null;
  finishedAt: string | null;
  exitCode: number | null;
  nextRunAt: string | null;
}

export interface CollectAnswer {
  outcome: CollectOutcome;
  status: CollectStatus | null;
}

export interface CollectSettings {
  workDashboardUrl?: string;
  workDashboardToken?: string;
}

export type CollectRouteAnswer =
  | { httpStatus: 404; body: { error: string; code: "collect_unconfigured" } }
  | { httpStatus: 200; body: CollectAnswer };

const UNAVAILABLE: CollectAnswer = { outcome: "unavailable", status: null };

/** The `collect` capability: both the collector's address and the token are set. */
export function collectEnabled(settings: CollectSettings): settings is Required<CollectSettings> {
  return typeof settings.workDashboardUrl === "string" && typeof settings.workDashboardToken === "string";
}

/** The collector's endpoint for `call`, at the origin of the configured address; its path is ignored. */
export function collectorUrl(base: string, call: CollectCall): URL {
  return new URL(COLLECTOR_PATHS[call], new URL(base).origin);
}

/**
 * What one of the hub's two routes answers: `404` while `collect` is off, and otherwise `200`
 * with the outcome and the shaped status, for every outcome, because the shared client throws
 * on any other status.
 */
export async function answerCollectCall(
  call: CollectCall,
  settings: CollectSettings,
  request: Request,
  fetchImpl: typeof fetch = fetch,
): Promise<CollectRouteAnswer> {
  if (!collectEnabled(settings)) {
    return { httpStatus: 404, body: { error: "Collection is not configured.", code: "collect_unconfigured" } };
  }
  return { httpStatus: 200, body: await requestCollector(call, settings, request, fetchImpl) };
}

async function requestCollector(
  call: CollectCall,
  settings: Required<CollectSettings>,
  request: Request,
  fetchImpl: typeof fetch,
): Promise<CollectAnswer> {
  const target = collectorUrl(settings.workDashboardUrl, call);
  // The incoming request is what names Houston's own address.
  if (isSelfTarget(target.href, request.url, request.headers.get("host"))) return UNAVAILABLE;
  try {
    // The timeout and the incoming request's cancellation cover the body too, not only the headers.
    const response = await fetchImpl(target, {
      method: call === "start" ? "POST" : "GET",
      headers: { [COLLECT_TOKEN_HEADER]: settings.workDashboardToken },
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(COLLECT_TIMEOUT_MS)]),
    });
    if (response.status < 200 || response.status > 299) {
      await response.body?.cancel().catch(() => {});
      return response.status === 403 ? { outcome: "unauthorized", status: null } : UNAVAILABLE;
    }
    const text = await readCapped(response.body);
    if (text === null) return UNAVAILABLE;
    const status = shapeCollectStatus(JSON.parse(text));
    if (status === null) return UNAVAILABLE;
    if (call === "start" && response.status === 202) return { outcome: "started", status };
    return { outcome: status.running ? "already_running" : "not_started", status };
  } catch {
    return UNAVAILABLE;
  }
}

/**
 * The body as UTF-8 text, or `null` once it passes the size bound. Bytes are counted as they
 * arrive, so a `Content-Length` that understates the body changes nothing.
 */
async function readCapped(body: ReadableStream<Uint8Array> | null): Promise<string | null> {
  if (body === null) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > COLLECT_MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

/** `null` or an instant, or `undefined` when the value is neither (a missing key included). */
function nullableInstant(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === "string" && isIsoDateTime(value) ? value : undefined;
}

function nullableIntegerIn(value: unknown, min: number, max: number): number | null | undefined {
  if (value === null) return null;
  return Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max
    ? (value as number)
    : undefined;
}

/**
 * The hub's status, rebuilt from the collector's snake_case object, or `null` when a field is
 * missing or breaks a rule. `source` and any other field are dropped.
 */
export function shapeCollectStatus(value: unknown): CollectStatus | null {
  if (!isPlainObject(value)) return null;
  const running = value.running;
  const runId = nullableIntegerIn(value.run_id, 0, Number.MAX_SAFE_INTEGER);
  const startedAt = nullableInstant(value.started_at);
  const finishedAt = nullableInstant(value.finished_at);
  const exitCode = nullableIntegerIn(value.exit_code, 0, 255);
  const nextRunAt = nullableInstant(value.next_run_at);
  if (typeof running !== "boolean") return null;
  if (runId === undefined || exitCode === undefined) return null;
  if (startedAt === undefined || finishedAt === undefined || nextRunAt === undefined) return null;
  if (running && (startedAt === null || finishedAt !== null)) return null;
  return { running, runId, startedAt, finishedAt, exitCode, nextRunAt };
}
