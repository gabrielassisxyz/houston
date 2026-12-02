import { NextResponse } from "next/server";
import { getConfig } from "@/lib/config";
import { answerCollectCall } from "@/lib/work-collect";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

/**
 * How the collector's collection is going. Answers `404` while `collect` is off, otherwise
 * `200` with `{outcome, status}`: `already_running` or `not_started` when the collector answered
 * a valid status, `unauthorized` or `unavailable` when it did not.
 */
export async function GET(req: Request) {
  const answer = await answerCollectCall("status", getConfig(), req);
  return NextResponse.json(answer.body, { status: answer.httpStatus, headers });
}
