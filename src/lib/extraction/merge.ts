import type { TextExtraction } from "@/lib/gemini/extract-text";

type FieldKey = keyof TextExtraction;
export interface Conflict { field: FieldKey; values: (string | number | boolean)[] }

const norm = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : v);

/**
 * Merges per-chunk extractions into one result.
 * Rule per field: take the non-null candidate with the highest confidence; ties go to
 * the earliest chunk (parties, dates and currency are usually stated up front).
 * If distinct non-null values were proposed, confidence is cut by 20% and the field is
 * reported as a conflict so a human reviews it instead of trusting a silent pick.
 */
export function mergeExtractions(results: (TextExtraction | null)[]) {
  const ok = results.filter((r): r is TextExtraction => r !== null);
  const conflicts: Conflict[] = [];
  const empty = { value: null, confidence: 0, source_quote: null, source_page: null };
  const merged = {} as TextExtraction;

  for (const key of ["vendor_name", "auto_renewal", "next_payout_date", "expiration_date", "currency"] as FieldKey[]) {
    const candidates = ok.map((r) => r[key]).filter((f) => f.value !== null);
    if (!candidates.length) {
      (merged as Record<string, unknown>)[key] = { ...empty };
      continue;
    }
    let best = candidates[0];
    for (const c of candidates) if (c.confidence > best.confidence) best = c;

    const distinct = new Map(candidates.map((c) => [norm(c.value), c.value as string | number | boolean]));
    const conflicted = distinct.size > 1;
    if (conflicted) conflicts.push({ field: key, values: [...distinct.values()] });

    (merged as Record<string, unknown>)[key] = {
      ...best,
      confidence: conflicted ? Number((best.confidence * 0.8).toFixed(3)) : best.confidence,
    };
  }
  return { merged, conflicts };
}
