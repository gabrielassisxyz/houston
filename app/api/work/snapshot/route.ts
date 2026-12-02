import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getConfig } from "@/lib/config";
import { readSnapshot, type FileIdentity } from "@/lib/snapshot";
import { summarizeSnapshot } from "@/lib/work-summary";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

/**
 * Revision of a good read: the file signature the cache keeps plus the
 * settings the vetted links depend on, so a config edit is never answered by
 * a stale `304`.
 */
function computeRevision(
  identity: FileIdentity,
  snapshotPath: string | undefined,
  serviceNowHost: string | undefined,
  githubOrgs: string[] | undefined,
): string {
  const payload = JSON.stringify({
    dev: identity.dev.toString(),
    ino: identity.ino.toString(),
    size: identity.size.toString(),
    mtimeNs: identity.mtimeNs.toString(),
    ctimeNs: identity.ctimeNs.toString(),
    path: snapshotPath ?? null,
    host: serviceNowHost ?? null,
    orgs: githubOrgs ?? null,
  });
  return crypto.createHash("sha256").update(payload).digest("hex");
}

function matchesEtag(header: string | null, etag: string, revision: string): boolean {
  if (header === null) return false;
  if (header.trim() === "*") return true;
  const candidates = header.split(",").map((part) => part.trim());
  return candidates.includes(etag) || candidates.includes(revision);
}

/**
 * The snapshot summary the browser polls: `revision`, `pathId`,
 * `generatedAt`, every source with its effective status, completeness, times,
 * vetted link and list records, the comparison, the daily load, the
 * observability sources and the series. A good read sends its revision as a
 * quoted strong `ETag` and answers `304` to a matching `If-None-Match`. A
 * failed read answers `200` with `{available: false, pathId, reason}` where
 * `reason` is one of `unconfigured`, `missing`, `unreadable`, `not_a_file`,
 * `too_large`, `malformed`.
 */
export function GET(req: Request) {
  const read = readSnapshot();
  if (!read.available) {
    return NextResponse.json({ available: false, pathId: read.pathId, reason: read.code }, { headers });
  }
  const cfg = getConfig();
  const revision = computeRevision(read.identity, cfg.snapshotPath, cfg.serviceNowHost, cfg.githubOrgs);
  const etag = `"${revision}"`;
  if (matchesEtag(req.headers.get("if-none-match"), etag, revision)) {
    return new NextResponse(null, { status: 304, headers: { ...headers, ETag: etag } });
  }
  const summarized = summarizeSnapshot(read.snapshot, {
    serviceNowHost: cfg.serviceNowHost ?? null,
    githubOrgs: cfg.githubOrgs ?? null,
  });
  return NextResponse.json(
    {
      available: true,
      pathId: read.pathId,
      revision,
      generatedAt: summarized.generatedAt,
      sources: summarized.sources,
      comparison: summarized.comparison,
    },
    { headers: { ...headers, ETag: etag } },
  );
}
