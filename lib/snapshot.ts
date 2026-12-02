import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import { getConfig } from "./config";
import { parseSnapshot, type Snapshot } from "./snapshot-format";

/** A file larger than this is reported without being parsed. */
export const MAX_SNAPSHOT_BYTES = 20 * 1024 * 1024;

/** Closed reason a route sends when the file cannot be read. */
export type SnapshotFailureCode = "unconfigured" | "missing" | "unreadable" | "not_a_file" | "too_large" | "malformed";

export type SnapshotRead =
  | { available: true; snapshot: Snapshot; pathId: string; identity: FileIdentity }
  | { available: false; reason: string; code: SnapshotFailureCode; pathId: string | null };

/** Exact identity of the bytes read: the collector rewrites the file atomically, which changes the inode. */
export interface FileIdentity {
  dev: bigint;
  ino: bigint;
  size: bigint;
  mtimeNs: bigint;
  ctimeNs: bigint;
}

interface CacheEntry {
  path: string;
  identity: FileIdentity;
  result: SnapshotRead;
}

let cache: CacheEntry | null = null;

function identityOf(stat: fs.BigIntStats): FileIdentity {
  return { dev: stat.dev, ino: stat.ino, size: stat.size, mtimeNs: stat.mtimeNs, ctimeNs: stat.ctimeNs };
}

// The target is ES2017, so the bigints are compared with `===` and never against a `0n` literal.
function sameIdentity(a: FileIdentity, b: FileIdentity): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

/**
 * Opaque token of the configured path: the first 16 hexadecimal characters of
 * its SHA-256. The same while the path is the same, never the path, and null
 * when no path is set.
 */
export function pathIdFor(snapshotPath: string | undefined): string | null {
  if (snapshotPath === undefined) return null;
  return crypto.createHash("sha256").update(snapshotPath).digest("hex").slice(0, 16);
}

function unavailable(reason: string, code: SnapshotFailureCode, pathId: string | null): SnapshotRead {
  cache = null;
  return { available: false, reason, code, pathId };
}

function describeError(error: unknown): { reason: string; code: SnapshotFailureCode } {
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === "ENOENT") return { reason: "the snapshot file does not exist", code: "missing" };
  if (code === "EACCES" || code === "EPERM") return { reason: "the snapshot file is not readable", code: "unreadable" };
  return { reason: `the snapshot file could not be read${code ? ` (${code})` : ""}`, code: "unreadable" };
}

/**
 * Reads the snapshot file at the configured `snapshotPath`, parsing it again only when the file
 * is not the one last read. Synchronous, so two requests never race on the cache. Every answer
 * that is not a file read clears the cache, so a file that comes back is read again.
 */
export function readSnapshot(): SnapshotRead {
  const snapshotPath = getConfig().snapshotPath;
  const pathId = pathIdFor(snapshotPath);
  if (snapshotPath === undefined) return unavailable("the snapshot path is not set", "unconfigured", pathId);
  let fd: number | undefined;
  try {
    // O_NONBLOCK: a named pipe at the path must not hold the server before the check below refuses it.
    fd = fs.openSync(snapshotPath, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    const stat = fs.fstatSync(fd, { bigint: true });
    if (!stat.isFile()) return unavailable("the snapshot path is not a regular file", "not_a_file", pathId);
    if (stat.size > BigInt(MAX_SNAPSHOT_BYTES)) return unavailable("the snapshot file is larger than 20 MB", "too_large", pathId);
    const identity = identityOf(stat);
    if (cache && cache.path === snapshotPath && sameIdentity(cache.identity, identity)) return cache.result;
    // The same descriptor, so the identity above describes exactly the bytes read here.
    const parsed = parseSnapshot(fs.readFileSync(fd, "utf8"));
    const result: SnapshotRead = parsed.ok
      ? { available: true, snapshot: parsed.snapshot, pathId: pathId as string, identity }
      : { available: false, reason: parsed.reason, code: "malformed", pathId };
    cache = { path: snapshotPath, identity, result };
    return result;
  } catch (error) {
    const described = describeError(error);
    return unavailable(described.reason, described.code, pathId);
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        /* already closed */
      }
    }
  }
}
