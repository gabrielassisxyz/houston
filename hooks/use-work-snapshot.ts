"use client";
import * as React from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useFrameCapabilities } from "@/components/shell/frame-capabilities";
import type { ComparisonBlock } from "@/lib/snapshot-sources";
import type { IncidentDetailResponse, SummarySources } from "@/lib/work-summary";

export const WORK_SNAPSHOT_QUERY_KEY = ["work-snapshot"] as const;
export const WORK_INCIDENT_QUERY_PREFIX = "work-incident" as const;
export const WORK_SNAPSHOT_POLL_MS = 30_000;
export const HISTORICAL_DETAIL_UNAVAILABLE_MESSAGE =
  "Detalhe indisponível: o snapshot não pôde ser lido e este incidente não tinha sido aberto antes.";

export type WorkSnapshotState =
  | "unconfigured"
  | "loading"
  | "ready"
  | "historical"
  | "unavailable";

export type WorkSnapshotFailureReason =
  | "unconfigured"
  | "missing"
  | "unreadable"
  | "not_a_file"
  | "too_large"
  | "malformed"
  | "http_error"
  | "network"
  | "capabilities";

export interface WorkSnapshotData {
  available: true;
  pathId: string;
  revision: string;
  generatedAt: string | null;
  sources: SummarySources;
  comparison: ComparisonBlock | null;
}

export interface WorkSnapshotResult {
  state: WorkSnapshotState;
  data: WorkSnapshotData | null;
  failureReason: WorkSnapshotFailureReason | null;
  isFetching: boolean;
  refetch: () => Promise<void>;
}

export interface WorkSnapshotOptions {
  /** Override the 30-second poll interval (used by automated tests). */
  pollIntervalMs?: number;
}

export interface WorkIncidentDetailData {
  available: true;
  pathId: string;
  revision: string;
  generatedAt: string | null;
  incident: IncidentDetailResponse;
}

export type WorkIncidentDetailState =
  | "unconfigured"
  | "loading"
  | "ready"
  | "historical"
  | "missing"
  | "unavailable";

export interface WorkIncidentDetailResult {
  state: WorkIncidentDetailState;
  data: WorkIncidentDetailData | null;
  historical: boolean;
  message: string | null;
  isFetching: boolean;
}

type WorkSnapshotCache =
  | {
      status: "ready";
      data: WorkSnapshotData;
      failureReason: null;
      pathId: string;
    }
  | {
      status: "historical";
      data: WorkSnapshotData;
      failureReason: WorkSnapshotFailureReason;
      pathId: string;
    }
  | {
      status: "unavailable";
      data: null;
      failureReason: WorkSnapshotFailureReason;
      pathId: string | null;
    };

const SERVER_FAILURE_REASONS: ReadonlySet<string> = new Set([
  "unconfigured",
  "missing",
  "unreadable",
  "not_a_file",
  "too_large",
  "malformed",
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeFailureReason(value: unknown): WorkSnapshotFailureReason {
  if (typeof value === "string" && SERVER_FAILURE_REASONS.has(value)) {
    return value as WorkSnapshotFailureReason;
  }
  return "malformed";
}

function isGoodSnapshotBody(value: unknown): value is WorkSnapshotData {
  if (!isPlainRecord(value)) return false;
  return (
    value.available === true &&
    typeof value.pathId === "string" &&
    value.pathId.length > 0 &&
    typeof value.revision === "string" &&
    value.revision.length > 0 &&
    isPlainRecord(value.sources)
  );
}

function isUnavailableSnapshotBody(
  value: unknown,
): value is { available: false; pathId: string | null; reason: unknown } {
  return isPlainRecord(value) && value.available === false;
}

function isGoodIncidentDetailBody(value: unknown): value is WorkIncidentDetailData {
  if (!isPlainRecord(value)) return false;
  if (value.available !== true) return false;
  if (typeof value.pathId !== "string" || typeof value.revision !== "string") return false;
  if (!isPlainRecord(value.incident)) return false;
  return typeof value.incident.key === "string";
}

export function workIncidentQueryKey(
  pathId: string | null,
  revision: string | null,
  key: string | null,
) {
  return [WORK_INCIDENT_QUERY_PREFIX, pathId, revision, key] as const;
}

function dropAllIncidentDetails(queryClient: QueryClient): void {
  queryClient.removeQueries({ queryKey: [WORK_INCIDENT_QUERY_PREFIX] });
}

function dropOtherIncidentDetails(
  queryClient: QueryClient,
  pathId: string,
  revision: string,
): void {
  queryClient.removeQueries({
    queryKey: [WORK_INCIDENT_QUERY_PREFIX],
    predicate: (query) => {
      const [, cachedPathId, cachedRevision] = query.queryKey;
      return cachedPathId !== pathId || cachedRevision !== revision;
    },
  });
}

function keepOrDropOnTransportFailure(
  held: WorkSnapshotData | null,
  reason: WorkSnapshotFailureReason,
): WorkSnapshotCache {
  if (held !== null) {
    return {
      status: "historical",
      data: held,
      failureReason: reason,
      pathId: held.pathId,
    };
  }
  return {
    status: "unavailable",
    data: null,
    failureReason: reason,
    pathId: null,
  };
}

/**
 * Conditional fetcher for `GET /api/work/snapshot`. Cannot use `lib/api-client.ts`
 * because the shared client throws on every non-2xx status, `304` included.
 * Sends `If-None-Match` with the held revision, turns a `304` back into the
 * held snapshot in `ready` state (also when recovering from `historical`), and
 * discards held data whenever `pathId` changes.
 */
async function fetchWorkSnapshot(
  queryClient: QueryClient,
  signal?: AbortSignal,
): Promise<WorkSnapshotCache> {
  const prev = queryClient.getQueryData<WorkSnapshotCache>(WORK_SNAPSHOT_QUERY_KEY);
  const held = prev?.data ?? null;
  const headers: Record<string, string> = {};
  if (held !== null) {
    headers["If-None-Match"] = `"${held.revision}"`;
  }

  let res: Response;
  try {
    res = await fetch("/api/work/snapshot", {
      cache: "no-store",
      headers,
      signal,
    });
  } catch (error) {
    if (signal?.aborted || (error instanceof DOMException && error.name === "AbortError")) {
      throw error;
    }
    return keepOrDropOnTransportFailure(held, "network");
  }

  if (res.status === 304) {
    if (held !== null) {
      return {
        status: "ready",
        data: held,
        failureReason: null,
        pathId: held.pathId,
      };
    }
    return {
      status: "unavailable",
      data: null,
      failureReason: "http_error",
      pathId: null,
    };
  }

  if (res.status !== 200) {
    return keepOrDropOnTransportFailure(held, "http_error");
  }

  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return keepOrDropOnTransportFailure(held, "malformed");
  }

  if (isGoodSnapshotBody(body)) {
    if (held !== null && (held.pathId !== body.pathId || held.revision !== body.revision)) {
      dropOtherIncidentDetails(queryClient, body.pathId, body.revision);
    }
    return {
      status: "ready",
      data: body,
      failureReason: null,
      pathId: body.pathId,
    };
  }

  if (isUnavailableSnapshotBody(body)) {
    const responsePathId = typeof body.pathId === "string" ? body.pathId : null;
    const reason = normalizeFailureReason(body.reason);
    if (held !== null && responsePathId !== null && held.pathId === responsePathId) {
      return {
        status: "historical",
        data: held,
        failureReason: reason,
        pathId: held.pathId,
      };
    }
    if (held !== null) {
      dropAllIncidentDetails(queryClient);
    }
    return {
      status: "unavailable",
      data: null,
      failureReason: reason,
      pathId: responsePathId,
    };
  }

  return keepOrDropOnTransportFailure(held, "malformed");
}

class IncidentDetailError extends Error {
  kind: "missing" | "unavailable";
  reason?: WorkSnapshotFailureReason;
  constructor(kind: "missing" | "unavailable", reason?: WorkSnapshotFailureReason) {
    super(kind);
    this.name = "IncidentDetailError";
    this.kind = kind;
    this.reason = reason;
  }
}

async function fetchWorkIncidentDetail(
  key: string,
  signal?: AbortSignal,
): Promise<WorkIncidentDetailData> {
  let res: Response;
  try {
    res = await fetch(`/api/work/incidents/${encodeURIComponent(key)}`, {
      cache: "no-store",
      signal,
    });
  } catch (error) {
    if (signal?.aborted || (error instanceof DOMException && error.name === "AbortError")) {
      throw error;
    }
    throw new IncidentDetailError("unavailable", "network");
  }

  if (res.status === 404) {
    throw new IncidentDetailError("missing");
  }
  if (res.status !== 200) {
    throw new IncidentDetailError("unavailable", "http_error");
  }

  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new IncidentDetailError("unavailable", "malformed");
  }

  // Never store an `available: false` or malformed answer in the detail cache.
  if (!isGoodIncidentDetailBody(body)) {
    const reason =
      isPlainRecord(body) && body.available === false
        ? normalizeFailureReason(body.reason)
        : "malformed";
    throw new IncidentDetailError("unavailable", reason);
  }
  return body;
}

/**
 * Poll the work snapshot summary every 30 seconds and on window focus,
 * exposing its five states (`unconfigured`, `loading`, `ready`, `historical`,
 * `unavailable`). Reads capabilities strictly from the frame's context so no
 * second `["capabilities"]` subscription can break hydration.
 */
export function useWorkSnapshot(options: WorkSnapshotOptions = {}): WorkSnapshotResult {
  const pollIntervalMs = options.pollIntervalMs ?? WORK_SNAPSHOT_POLL_MS;
  const queryClient = useQueryClient();
  const { caps, isPending: capsPending, isError: capsError } = useFrameCapabilities();
  // TanStack keeps the last capabilities beside a failed refetch, so a failure
  // that still has `work` to go on is not a reason to drop what the hook holds:
  // only a pathId change or `work` turning false discards it.
  const capsFailed = capsError && !caps.work;

  const shouldFetch = !capsPending && !capsFailed && caps.work;

  const query = useQuery({
    queryKey: WORK_SNAPSHOT_QUERY_KEY,
    queryFn: ({ signal }) => fetchWorkSnapshot(queryClient, signal),
    enabled: shouldFetch,
    retry: false,
    staleTime: 2_000,
    refetchInterval: shouldFetch ? pollIntervalMs : false,
    refetchOnWindowFocus: shouldFetch ? "always" : false,
  });

  // Turning `work` off, or capabilities that failed with no answer to go on,
  // discards any held snapshot and cached incident details immediately.
  React.useEffect(() => {
    if (capsPending) return;
    if (!capsFailed && caps.work) return;
    void queryClient.cancelQueries({ queryKey: WORK_SNAPSHOT_QUERY_KEY });
    queryClient.removeQueries({ queryKey: WORK_SNAPSHOT_QUERY_KEY });
    dropAllIncidentDetails(queryClient);
  }, [capsPending, capsFailed, caps.work, queryClient]);

  // `useCapabilities` has `retry: false`, so when the capabilities read fails
  // the hook reports `unavailable` and asks the frame's query again on the
  // next 30-second tick without adding a second subscription.
  React.useEffect(() => {
    if (capsPending || !capsFailed) return;
    const id = window.setInterval(() => {
      if (queryClient.isFetching({ queryKey: ["capabilities"] }) === 0) {
        void queryClient.refetchQueries({ queryKey: ["capabilities"] });
      }
    }, pollIntervalMs);
    return () => window.clearInterval(id);
  }, [capsPending, capsFailed, pollIntervalMs, queryClient]);

  const refetch = React.useCallback(async () => {
    if (capsFailed) {
      await queryClient.refetchQueries({ queryKey: ["capabilities"] });
      return;
    }
    if (!shouldFetch) return;
    await query.refetch();
  }, [capsFailed, query, queryClient, shouldFetch]);

  if (capsPending) {
    return {
      state: "loading",
      data: null,
      failureReason: null,
      isFetching: false,
      refetch,
    };
  }
  if (capsFailed) {
    return {
      state: "unavailable",
      data: null,
      failureReason: "capabilities",
      isFetching: false,
      refetch,
    };
  }
  if (!caps.work) {
    return {
      state: "unconfigured",
      data: null,
      failureReason: null,
      isFetching: false,
      refetch,
    };
  }

  const cached = query.data;
  if (!cached) {
    return {
      state: "loading",
      data: null,
      failureReason: null,
      isFetching: query.isFetching,
      refetch,
    };
  }

  return {
    state: cached.status,
    data: cached.data,
    failureReason: cached.failureReason,
    isFetching: query.isFetching,
    refetch,
  };
}

/**
 * Fetch one incident's detail, keyed by `(pathId, revision, key)`.
 * While the snapshot is `historical`, never hits the server: serves the
 * browser's cached detail for the held revision (marked `historical: true`) or
 * reports the unavailable message when that incident had not been opened yet.
 */
export function useWorkIncidentDetail(
  key: string | null,
  options: WorkSnapshotOptions = {},
): WorkIncidentDetailResult {
  const snapshot = useWorkSnapshot(options);
  const pathId = snapshot.data?.pathId ?? null;
  const revision = snapshot.data?.revision ?? null;
  const hasKey = typeof key === "string" && key.length > 0;
  const canFetch = snapshot.state === "ready" && hasKey && pathId !== null && revision !== null;

  const query = useQuery({
    queryKey: workIncidentQueryKey(pathId, revision, hasKey ? key : null),
    queryFn: ({ signal }) => fetchWorkIncidentDetail(key as string, signal),
    enabled: canFetch,
    retry: false,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    refetchOnWindowFocus: false,
  });

  if (snapshot.state === "unconfigured") {
    return { state: "unconfigured", data: null, historical: false, message: null, isFetching: false };
  }
  if (snapshot.state === "loading") {
    return { state: "loading", data: null, historical: false, message: null, isFetching: false };
  }
  if (snapshot.state === "unavailable") {
    return {
      state: "unavailable",
      data: null,
      historical: false,
      message: HISTORICAL_DETAIL_UNAVAILABLE_MESSAGE,
      isFetching: false,
    };
  }
  if (!hasKey) {
    return { state: "missing", data: null, historical: snapshot.state === "historical", message: null, isFetching: false };
  }

  if (snapshot.state === "historical") {
    if (query.data) {
      return {
        state: "historical",
        data: query.data,
        historical: true,
        message: null,
        isFetching: false,
      };
    }
    return {
      state: "unavailable",
      data: null,
      historical: true,
      message: HISTORICAL_DETAIL_UNAVAILABLE_MESSAGE,
      isFetching: false,
    };
  }

  // snapshot.state === "ready"
  if (query.data) {
    return {
      state: "ready",
      data: query.data,
      historical: false,
      message: null,
      isFetching: query.isFetching,
    };
  }
  if (query.isError) {
    const err = query.error;
    if (err instanceof IncidentDetailError && err.kind === "missing") {
      return {
        state: "missing",
        data: null,
        historical: false,
        message: null,
        isFetching: query.isFetching,
      };
    }
    return {
      state: "unavailable",
      data: null,
      historical: false,
      message: HISTORICAL_DETAIL_UNAVAILABLE_MESSAGE,
      isFetching: query.isFetching,
    };
  }
  return {
    state: "loading",
    data: null,
    historical: false,
    message: null,
    isFetching: query.isFetching,
  };
}
