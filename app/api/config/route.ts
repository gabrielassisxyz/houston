import { ConfigError, getConfig, publicConfig, saveConfig } from "@/lib/config";
import { resetStore } from "@/lib/store";
import { ok, fail } from "@/lib/api";
import { z } from "zod";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  humanActor: z.string().optional(),
  humanAllowlist: z.array(z.string()).optional(),
  pollIntervalMs: z.number().int().min(1000).max(300000).optional(),
  gamification: z.boolean().optional(),
  workDashboardUrl: z.string().nullable().optional(),
  snapshotPath: z.string().nullable().optional(),
  serviceNowHost: z.string().nullable().optional(),
  githubOrgs: z.array(z.string()).nullable().optional(),
  notesServiceUrl: z.string().nullable().optional(),
  obsidianVault: z.string().nullable().optional(),
  workRenewCommand: z.string().nullable().optional(),
});

export async function GET() {
  return ok(publicConfig(getConfig()));
}

export async function PUT(req: Request) {
  try {
    const body: unknown = await req.json();
    // Checked before the schema: it drops a key it does not know, so a write
    // naming the token would otherwise answer as if it had worked.
    if (typeof body === "object" && body !== null && Object.hasOwn(body, "workDashboardToken")) {
      throw new ConfigError("workDashboardToken is set in the config file only.", "server_only_key");
    }
    const patch = patchSchema.parse(body);
    const normalized = {
      ...patch,
      ...(patch.workDashboardUrl === "" || patch.workDashboardUrl === null
        ? { workDashboardUrl: null }
        : {}),
      ...(patch.snapshotPath === "" || patch.snapshotPath === null ? { snapshotPath: null } : {}),
      ...(patch.serviceNowHost === "" || patch.serviceNowHost === null
        ? { serviceNowHost: null }
        : {}),
      ...(patch.notesServiceUrl === "" || patch.notesServiceUrl === null
        ? { notesServiceUrl: null }
        : {}),
      ...(patch.obsidianVault === "" || patch.obsidianVault === null
        ? { obsidianVault: null }
        : {}),
      ...(patch.workRenewCommand === "" || patch.workRenewCommand === null
        ? { workRenewCommand: null }
        : {}),
    };
    const next = saveConfig(normalized);
    // Actor changes affect write attribution; drop cached stores so the next
    // write picks up the new value.
    resetStore();
    return ok(publicConfig(next));
  } catch (e) {
    return fail(e);
  }
}
