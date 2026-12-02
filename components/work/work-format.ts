import { WORK_DASH } from "@/lib/work-status";

/** A non-blank string as it is, or the dash a missing field shows (table D). */
export function orDash(value: string | null | undefined): string {
  return typeof value === "string" && value.trim() !== "" ? value : WORK_DASH;
}

/**
 * An instant of the snapshot (`generated_at`, a source's last success) in the
 * browser's own time, as the design writes it: "19/11/2026, 09:13". A value
 * that does not parse is shown as it came, never dropped.
 */
export function formatWorkInstant(raw: string | null | undefined): string | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
