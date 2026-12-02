import { NextResponse } from "next/server";
import { getConfig } from "@/lib/config";
import { collectEnabled } from "@/lib/work-collect";

const headers = { "Cache-Control": "no-store" };

export function GET() {
  const config = getConfig();
  const { snapshotPath, notesServiceUrl, obsidianVault, humanActor, workRenewCommand } = config;
  // The notes service's address stays on the server: a page only learns that
  // there is one. `work` and `chain` both read the snapshot path: the frame's
  // Trabalho group and the bead chain draw on the same file. `collect` says
  // only that a collection can be requested; the address and the token stay here.
  // `workRenewCommand` is display text the daily-load screen shows when the
  // collector's session expired.
  return NextResponse.json(
    {
      work: typeof snapshotPath === "string",
      collect: collectEnabled(config),
      humanActor,
      chain: typeof snapshotPath === "string",
      notes: typeof notesServiceUrl === "string",
      obsidianVault: obsidianVault ?? null,
      workRenewCommand: workRenewCommand ?? null,
    },
    { headers },
  );
}
