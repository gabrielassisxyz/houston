"use client";
import * as React from "react";
import { focusManager, useQueryClient } from "@tanstack/react-query";
import { useFrameCapabilities } from "@/components/shell/frame-capabilities";
import { WORK_SNAPSHOT_QUERY_KEY } from "@/hooks/use-work-snapshot";
import type { CollectAnswer, CollectOutcome, CollectStatus } from "@/lib/work-collect";

export const WORK_COLLECT_POLL_MS = 2_000;
export const COLLECT_FAILED_RUN_MESSAGE =
  "A coleta não terminou com sucesso. Confira a situação das fontes.";
export const COLLECT_UNAUTHORIZED_MESSAGE = "Coleta não autorizada: confira o token.";
export const COLLECT_NOT_REQUESTED_MESSAGE = "Não foi possível solicitar a coleta local.";

export interface WorkCollectControl {
  /** The `collect` capability: without it the header has no button. */
  available: boolean;
  /** A start request is in flight, or the collector reports a run in progress. */
  busy: boolean;
  /** The sentence of the last failure, kept until the next click or the next run. */
  message: string | null;
  /** Ask the collector for a collection; does nothing while `busy`. */
  start: () => void;
}

interface MonitorState {
  pending: boolean;
  running: boolean;
  message: string | null;
}

const IDLE: MonitorState = { pending: false, running: false, message: null };
const UNAVAILABLE: CollectAnswer = { outcome: "unavailable", status: null };
const OUTCOMES: ReadonlySet<string> = new Set<CollectOutcome>([
  "started",
  "already_running",
  "not_started",
  "unauthorized",
  "unavailable",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `null`, a status with the fields this hook reads, or `undefined` for anything else. */
function readStatus(value: unknown): CollectStatus | null | undefined {
  if (value === null) return null;
  if (!isRecord(value) || typeof value.running !== "boolean") return undefined;
  if (value.finishedAt !== null && typeof value.finishedAt !== "string") return undefined;
  if (value.exitCode !== null && typeof value.exitCode !== "number") return undefined;
  return value as unknown as CollectStatus;
}

function readAnswer(body: unknown): CollectAnswer {
  if (!isRecord(body) || typeof body.outcome !== "string" || !OUTCOMES.has(body.outcome)) {
    return UNAVAILABLE;
  }
  const status = readStatus(body.status);
  if (status === undefined) return UNAVAILABLE;
  return { outcome: body.outcome as CollectOutcome, status };
}

/**
 * One call to the hub's collection routes. Anything short of an abort that is
 * not a well-formed answer counts as `unavailable`, a `404` included: it means
 * `collect` went off after the capabilities were read.
 */
async function callHub(call: "start" | "status", signal?: AbortSignal): Promise<CollectAnswer> {
  const url = call === "start" ? "/api/work/collect" : "/api/work/collect/status";
  try {
    const res = await fetch(url, { method: call === "start" ? "POST" : "GET", cache: "no-store", signal });
    if (res.status !== 200) return UNAVAILABLE;
    return readAnswer(await res.json());
  } catch (error) {
    if (signal?.aborted) throw error;
    return UNAVAILABLE;
  }
}

/** The sentence a start request's answer shows; a status read never shows one. */
function startSentence(outcome: CollectOutcome): string | null {
  if (outcome === "started" || outcome === "already_running") return null;
  return outcome === "unauthorized" ? COLLECT_UNAUTHORIZED_MESSAGE : COLLECT_NOT_REQUESTED_MESSAGE;
}

/**
 * The collection as one page header follows it, kept outside React and read
 * through `useSyncExternalStore`. The status is read when the header mounts
 * and when the window regains focus, and every 2 seconds while a run is in
 * progress. A finish is noticed by `finishedAt` changing, never by `runId`,
 * which starts over when the collector restarts.
 */
class CollectMonitor {
  private state: MonitorState = IDLE;
  private readonly listeners = new Set<() => void>();
  private generation = 0;
  private reading = false;
  private sent = 0;
  private applied = 0;
  /** The last `finishedAt` seen; `undefined` until the first answer after mount. */
  private finishedAt: string | null | undefined = undefined;
  private timer: number | undefined = undefined;
  private controller: AbortController | null = null;
  private unsubscribeFocus: (() => void) | null = null;

  constructor(private readonly onRunFinished: () => void) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): MonitorState => this.state;

  start(): void {
    this.stop();
    this.reading = false;
    this.sent = 0;
    this.applied = 0;
    this.finishedAt = undefined;
    this.controller = new AbortController();
    this.unsubscribeFocus = focusManager.subscribe((focused) => {
      if (focused) void this.read();
    });
    this.set(IDLE);
    void this.read();
  }

  stop(): void {
    this.generation += 1;
    this.controller?.abort();
    this.controller = null;
    this.unsubscribeFocus?.();
    this.unsubscribeFocus = null;
    window.clearTimeout(this.timer);
    this.timer = undefined;
  }

  requestStart = (): void => {
    if (this.controller === null || this.state.pending || this.state.running) return;
    const generation = this.generation;
    const seq = ++this.sent;
    this.set({ ...this.state, pending: true, message: null });
    // No abort signal: leaving the page must not cancel a start the collector may already have taken.
    void callHub("start").then((answer) => {
      if (generation === this.generation) this.apply(seq, answer, true);
    });
  };

  private async read(): Promise<void> {
    if (this.reading || this.controller === null) return;
    const generation = this.generation;
    const seq = ++this.sent;
    this.reading = true;
    try {
      const answer = await callHub("status", this.controller.signal);
      if (generation === this.generation) this.apply(seq, answer, false);
    } catch {
      // Aborted: the header unmounted or `collect` went off.
    } finally {
      if (generation === this.generation) this.reading = false;
    }
  }

  private apply(seq: number, answer: CollectAnswer, fromStart: boolean): void {
    const next: MonitorState = { ...this.state };
    if (fromStart) {
      next.pending = false;
      next.message = startSentence(answer.outcome);
    }
    // A status read sent before the start request it overtook says less about the run.
    if (seq > this.applied) {
      this.applied = seq;
      this.follow(answer.status, fromStart, next);
    }
    this.set(next);
    this.schedule();
  }

  private follow(status: CollectStatus | null, fromStart: boolean, next: MonitorState): void {
    if (status === null) {
      // A failed status read stops following the run; a failed start changes nothing about it.
      if (!fromStart) next.running = false;
      return;
    }
    next.running = status.running;
    if (this.finishedAt === undefined) {
      this.finishedAt = status.finishedAt;
      return;
    }
    if (status.running) {
      next.message = null;
      return;
    }
    if (status.finishedAt === null || status.finishedAt === this.finishedAt) return;
    this.finishedAt = status.finishedAt;
    this.onRunFinished();
    if (!fromStart) {
      next.message = status.exitCode !== null && status.exitCode !== 0 ? COLLECT_FAILED_RUN_MESSAGE : null;
    }
  }

  private schedule(): void {
    window.clearTimeout(this.timer);
    this.timer =
      this.state.running && this.controller !== null
        ? window.setTimeout(() => void this.read(), WORK_COLLECT_POLL_MS)
        : undefined;
  }

  private set(next: MonitorState): void {
    const same =
      next.pending === this.state.pending &&
      next.running === this.state.running &&
      next.message === this.state.message;
    if (same) return;
    this.state = next;
    for (const listener of this.listeners) listener();
  }
}

function idleState(): MonitorState {
  return IDLE;
}

/**
 * The refresh control's state: asks the hub to start a collection, follows
 * the run, and refetches the snapshot once when it sees a run finish. The
 * first status read after mount only records the `finishedAt` it saw. Reads
 * the capabilities from the frame's context, never through a second
 * subscription.
 */
export function useWorkCollect(): WorkCollectControl {
  const { caps } = useFrameCapabilities();
  const queryClient = useQueryClient();
  const available = caps.collect;
  const [monitor] = React.useState(
    () =>
      new CollectMonitor(() => {
        void queryClient.refetchQueries({ queryKey: WORK_SNAPSHOT_QUERY_KEY, exact: true });
      }),
  );

  React.useEffect(() => {
    if (!available) return;
    monitor.start();
    return () => monitor.stop();
  }, [available, monitor]);

  const state = React.useSyncExternalStore(monitor.subscribe, monitor.getSnapshot, idleState);
  return {
    available,
    busy: available && (state.pending || state.running),
    message: available ? state.message : null,
    start: monitor.requestStart,
  };
}
