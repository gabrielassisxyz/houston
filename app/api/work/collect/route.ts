import { NextResponse } from "next/server";
import { getConfig } from "@/lib/config";
import { answerCollectCall } from "@/lib/work-collect";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

/**
 * Ask the collector to start a collection. Takes no body and never reads one: the shared client
 * sends a JSON content type on every request, so parsing the empty body would turn a click into
 * a `500`. Answers `404` while `collect` is off, otherwise `200` with `{outcome, status}`.
 */
export async function POST(req: Request) {
  const answer = await answerCollectCall("start", getConfig(), req);
  return NextResponse.json(answer.body, { status: answer.httpStatus, headers });
}
