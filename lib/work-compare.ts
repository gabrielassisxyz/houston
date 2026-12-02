// Left-the-scope wording and new/chronic marks for a work source, implementing
// Rules table A. Pure on purpose (no `server-only`), importing only relative
// `./` modules so the transpile-then-`vm` loader of the pure tests can load it
// without a build.
import type {
  ComparisonBlock,
  ComparisonChanged,
  ComparisonEntry,
  ComparisonKind,
  ComparisonLeft,
} from "./snapshot-sources";
import { describeWorkStatus, type WorkStatusSource } from "./work-status";

export interface WorkRecordMarks {
  isNew: boolean;
  isChronic: boolean;
  kind: ComparisonKind | null;
  changed: readonly ComparisonChanged[];
}

export interface WorkSourceComparison {
  /**
   * True only when the source is confirmed complete (not historical) and the
   * comparison block has a reference (`yesterday` or `previous`) and an
   * available entry for this source.
   */
  available: boolean;
  /**
   * Left-the-scope wording from Rules table A, or `null` when the source was
   * never collected (`not_collected`).
   */
  leftScopeText: string | null;
  /** Records that left the scope since the reference; empty unless `available`. */
  left: readonly ComparisonLeft[];
  /** Look up the new and chronic marks for one record key. Always false when `!available`. */
  marksFor: (key: string) => WorkRecordMarks;
}

export interface WorkCompareOptions {
  /** True when the snapshot hook is holding the last good snapshot after a failed read. */
  historical?: boolean;
}

const NO_MARKS: WorkRecordMarks = Object.freeze({
  isNew: false,
  isChronic: false,
  kind: null,
  changed: Object.freeze([]),
});

const UNAVAILABLE_TEXT = "Comparação indisponível.";
const NO_REFERENCE_TEXT = "Sem coleta anterior para comparar.";

function emptyResult(leftScopeText: string | null): WorkSourceComparison {
  return {
    available: false,
    leftScopeText,
    left: [],
    marksFor: () => NO_MARKS,
  };
}

/**
 * Format the left-the-scope sentence for a complete source with a comparison
 * reference. Zero uses the plural verb ("0 saíram do escopo…"); one uses the
 * singular verb ("1 saiu do escopo…").
 */
export function formatLeftScope(
  count: number,
  reference: "yesterday" | "previous",
): string {
  const n = Math.max(0, Math.floor(count));
  const verb = n === 1 ? "saiu" : "saíram";
  if (reference === "yesterday") {
    return `${n} ${verb} do escopo desde ontem`;
  }
  return `${n} ${verb} do escopo desde a coleta anterior (sem referência de ontem)`;
}

/**
 * Derive the left-the-scope sentence and per-record new/chronic marks for one
 * source, following Rules table A.
 *
 * - A source not collected produces `leftScopeText: null` (nothing shown).
 * - Any non-complete or historical source, or any missing/unavailable
 *   comparison, produces `"Comparação indisponível."` and suppresses all marks.
 * - A complete source with `reference: null` produces
 *   `"Sem coleta anterior para comparar."` and suppresses all marks.
 * - A complete source with an available comparison and `reference` of
 *   `"yesterday"` or `"previous"` produces the exact left-the-scope wording
 *   and exposes the `new` and `chronic` marks per record key.
 */
export function describeWorkComparison(
  source: WorkStatusSource | null | undefined,
  comparison: ComparisonBlock | null | undefined,
  sourceKey: string,
  options: WorkCompareOptions = {},
): WorkSourceComparison {
  const status = describeWorkStatus(source, { historical: options.historical });
  if (status.isNotCollected) return emptyResult(null);
  if (!status.isComplete) return emptyResult(UNAVAILABLE_TEXT);
  if (!comparison) return emptyResult(UNAVAILABLE_TEXT);

  const sources = comparison.sources as
    | Record<
        string,
        {
          available?: unknown;
          records?: Record<string, ComparisonEntry>;
          left?: ComparisonLeft[];
        }
      >
    | undefined;
  const hasEntry =
    sources !== undefined &&
    sources !== null &&
    Object.prototype.hasOwnProperty.call(sources, sourceKey);
  const entry = hasEntry ? sources[sourceKey] : undefined;

  if (entry !== undefined && entry.available !== true) {
    return emptyResult(UNAVAILABLE_TEXT);
  }
  if (comparison.reference === null) {
    return emptyResult(NO_REFERENCE_TEXT);
  }
  if (!entry || entry.available !== true) {
    return emptyResult(UNAVAILABLE_TEXT);
  }
  if (comparison.reference !== "yesterday" && comparison.reference !== "previous") {
    return emptyResult(UNAVAILABLE_TEXT);
  }

  const left = Array.isArray(entry.left) ? entry.left : [];
  const records = entry.records ?? {};
  const leftScopeText = formatLeftScope(left.length, comparison.reference);

  return {
    available: true,
    leftScopeText,
    left,
    marksFor: (key: string): WorkRecordMarks => {
      if (!Object.prototype.hasOwnProperty.call(records, key)) return NO_MARKS;
      const item = records[key];
      if (!item) return NO_MARKS;
      return {
        isNew: item.kind === "new",
        isChronic: item.chronic === true,
        kind: item.kind,
        changed: Array.isArray(item.changed) ? item.changed : [],
      };
    },
  };
}
