import { extractFromText, type ChunkContext, type TextExtraction } from "@/lib/gemini/extract-text";
import { chunkText, type ChunkOptions } from "./chunk";
import { mergeExtractions, type Conflict } from "./merge";

type Extractor = typeof extractFromText;

export interface PipelineOptions extends ChunkOptions {
  /** Parallel Gemini calls. 1 = sequential. Keep low: the free tier is ~10-15 requests/min. */
  concurrency?: number;
  /** Absolute epoch-ms after which no new chunk is started (serverless time budget). */
  deadline?: number;
  /** Characters of the document's opening passed to every chunk as context. */
  headerChars?: number;
  extractor?: Extractor; // injectable for tests
}

export interface PipelineResult {
  result: TextExtraction;
  promptTokens: number;
  outputTokens: number;
  latencyMs: number;
  meta: { chunks: number; failed: number; skipped: number; partial: boolean; conflicts: Conflict[] };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isTransient = (e: unknown) => {
  const status = (e as { status?: number })?.status;
  return status === 429 || (typeof status === "number" && status >= 500);
};

/** Exponential backoff with jitter for rate limits / overload; other errors fail fast. */
async function withRetry<T>(fn: () => Promise<T>, deadline: number, attempts = 3): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      const wait = 1000 * 2 ** i + Math.random() * 500;
      if (i >= attempts - 1 || !isTransient(e) || Date.now() + wait > deadline) throw e;
      await sleep(wait);
    }
  }
}

/** Runs `fn` over items with bounded parallelism, preserving order; stops launching at `deadline`. */
async function mapPool<T, R>(items: T[], limit: number, deadline: number, fn: (item: T, i: number) => Promise<R>) {
  const out: ({ ok: R } | { err: unknown } | { skipped: true })[] = items.map(() => ({ skipped: true }));
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      if (Date.now() >= deadline) continue; // leave as skipped
      try { out[i] = { ok: await fn(items[i], i) }; } catch (err) { out[i] = { err }; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * Map-reduce extraction for contracts of any length:
 *   1. split into ~8k-token, paragraph-aligned chunks with overlap,
 *   2. extract each chunk (bounded parallelism, retries) with the document header and
 *      page range as context so references like "the Company" still resolve,
 *   3. merge per-field by confidence, flagging conflicting values.
 * A failed/skipped chunk degrades to a partial result rather than failing the request;
 * only a total failure throws.
 */
export async function extractLargeDocument(text: string, opts: PipelineOptions = {}): Promise<PipelineResult> {
  const started = Date.now();
  const deadline = opts.deadline ?? Infinity;
  const extract = opts.extractor ?? extractFromText;
  const chunks = chunkText(text, opts);
  if (!chunks.length) throw new Error("No text to extract");

  const header = chunks.length > 1 ? text.slice(0, opts.headerChars ?? 1500) : undefined;
  const outcomes = await mapPool(chunks, Math.max(1, opts.concurrency ?? 3), deadline, (chunk) => {
    const ctx: ChunkContext = { index: chunk.index, total: chunks.length, startPage: chunk.startPage, endPage: chunk.endPage, header: chunk.index === 0 ? undefined : header };
    return withRetry(() => extract(chunk.text, ctx), deadline);
  });

  let promptTokens = 0, outputTokens = 0, failed = 0, skipped = 0;
  const results: (TextExtraction | null)[] = outcomes.map((o) => {
    if ("ok" in o) {
      promptTokens += o.ok.promptTokens ?? 0;
      outputTokens += o.ok.outputTokens ?? 0;
      return o.ok.result;
    }
    if ("err" in o) { failed++; console.error("chunk extraction failed", o.err); } else skipped++;
    return null;
  });

  if (failed + skipped === chunks.length) throw new Error("Extraction failed for every section");

  const { merged, conflicts } = mergeExtractions(results);
  return {
    result: merged,
    promptTokens, outputTokens,
    latencyMs: Date.now() - started,
    meta: { chunks: chunks.length, failed, skipped, partial: failed + skipped > 0, conflicts },
  };
}
