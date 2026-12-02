import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getConfig } from "@/lib/config";
import { readSnapshot, type FileIdentity } from "@/lib/snapshot";
import { shapeIncidentDetail } from "@/lib/work-summary";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

type Ctx = { params: Promise<{ key: string }> };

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
 * One incident's detail: the list fields and the detail with the links of
 * its tasks and attachments vetted like any other, with the `pathId` and
 * `revision` it was read from. `404` with `{missing: true}` for a key the
 * file does not have, and `{available: false, pathId, reason}` when the file
 * cannot be read.
 *
 * How the key travels: the key stays in the path. Next carries an encoded
 * `/` in `[key]` (verified against `/api/links/[id]` on this same router:
 * `a%2Fb` arrives as `a/b`, as do `%25`, `%3F`, `%23` and `%20`), so a client
 * sends `encodeURIComponent(key)` and the router hands the decoded key back.
 * A `?key=` parameter is also accepted on this route and wins when present,
 * for callers that cannot encode; the canonical form stays the path.
 */
export async function GET(req: Request, { params }: Ctx) {
  const { key: raw } = await params;
  const url = new URL(req.url);
  const queryKey = url.searchParams.get("key");
  // Keys are opaque and never trimmed: the path segment arrives decoded and
  // is used verbatim; `?key=` wins when present so a reserved character never
  // needs the path.
  const key = queryKey !== null ? queryKey : raw;
  const read = readSnapshot();
  if (!read.available) {
    return NextResponse.json({ available: false, pathId: read.pathId, reason: read.code }, { headers });
  }
  const record = read.snapshot.tickets.incidents.records.find((entry) => entry.key === key);
  if (!record) {
    return NextResponse.json({ missing: true }, { status: 404, headers });
  }
  const cfg = getConfig();
  const revision = computeRevision(read.identity, cfg.snapshotPath, cfg.serviceNowHost, cfg.githubOrgs);
  const etag = `"${revision}"`;
  if (matchesEtag(req.headers.get("if-none-match"), etag, revision)) {
    return new NextResponse(null, { status: 304, headers: { ...headers, ETag: etag } });
  }
  const shaped = shapeIncidentDetail(record, {
    serviceNowHost: cfg.serviceNowHost ?? null,
    githubOrgs: cfg.githubOrgs ?? null,
  });
  return NextResponse.json(
    {
      available: true,
      pathId: read.pathId,
      revision,
      generatedAt: read.snapshot.generated_at ?? null,
      incident: shaped,
    },
    { headers: { ...headers, ETag: etag } },
  );
}
