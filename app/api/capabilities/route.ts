import { NextResponse } from "next/server";
import { getConfig } from "@/lib/config";

const headers = { "Cache-Control": "no-store" };

export function GET() {
  const { snapshotPath, notesServiceUrl, obsidianVault, humanActor } = getConfig();
  // The notes service's address stays on the server: a page only learns that
  // there is one. `work` and `chain` both read the snapshot path: the frame's
  // Trabalho group and the bead chain draw on the same file.
  return NextResponse.json(
    {
      work: typeof snapshotPath === "string",
      humanActor,
      chain: typeof snapshotPath === "string",
      notes: typeof notesServiceUrl === "string",
      obsidianVault: obsidianVault ?? null,
    },
    { headers },
  );
}
