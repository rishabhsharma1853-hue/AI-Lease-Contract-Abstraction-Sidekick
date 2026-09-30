import assert from "node:assert/strict";
import { test } from "node:test";
import { chunkText, estimateTokens } from "./chunk";
import { mergeExtractions } from "./merge";
import { extractLargeDocument } from "./pipeline";
import type { TextExtraction } from "@/lib/gemini/extract-text";

const para = (n: number) => `Clause ${n}. ` + "The parties agree to the terms set out herein. ".repeat(20);
const pages = (count: number) =>
  Array.from({ length: count }, (_, i) => `[Page ${i + 1}]\n${para(i * 2)}\n\n${para(i * 2 + 1)}`).join("\n\n");

test("chunks respect the token ceiling and cover every paragraph", () => {
  const text = pages(60);
  const chunks = chunkText(text, { maxTokens: 2000, overlapTokens: 200 });
  assert.ok(chunks.length > 3);
  for (const c of chunks) assert.ok(c.approxTokens <= 2000 + 20, `chunk ${c.index} has ${c.approxTokens} tokens`);
  for (let i = 0; i < 120; i++) assert.ok(chunks.some((c) => c.text.includes(`Clause ${i}.`)), `clause ${i} lost`);
});

test("consecutive chunks overlap and page ranges advance", () => {
  const chunks = chunkText(pages(60), { maxTokens: 2000, overlapTokens: 300 });
  for (let i = 1; i < chunks.length; i++) {
    assert.ok(chunks[i].startPage! >= chunks[i - 1].startPage!);
    const tailOfPrev = chunks[i - 1].text.split("\n\n").at(-1)!;
    assert.ok(chunks[i].text.includes(tailOfPrev.slice(0, 40)), `no overlap at chunk ${i}`);
  }
});

test("a single paragraph larger than a chunk is split, never dropped", () => {
  const big = "Sentence about payment terms. ".repeat(5000);
  const chunks = chunkText(big, { maxTokens: 1000, overlapTokens: 0 });
  assert.ok(chunks.length > 1);
  assert.equal(chunks.map((c) => c.text).join(" ").split("Sentence about payment terms.").length - 1 >= 5000, true);
  for (const c of chunks) assert.ok(estimateTokens(c.text) <= 1010);
});

test("short text is one chunk; empty text is none", () => {
  assert.equal(chunkText("hello world").length, 1);
  assert.equal(chunkText("  \n\n ").length, 0);
});

const field = (value: unknown, confidence = 0.9) => ({ value, confidence, source_quote: null, source_page: null });
const ext = (o: Partial<Record<keyof TextExtraction, unknown>>) =>
  ({ vendor_name: field(null, 0), auto_renewal: field(null, 0), next_payout_date: field(null, 0), expiration_date: field(null, 0), currency: field(null, 0), ...o }) as TextExtraction;

test("merge takes highest confidence and flags conflicts", () => {
  const { merged, conflicts } = mergeExtractions([
    ext({ vendor_name: field("Acme Corp", 0.6), auto_renewal: field(true, 0.9) }),
    null,
    ext({ vendor_name: field("Acme Corporation", 0.95), auto_renewal: field(true, 0.7), currency: field("USD", 0.9) }),
  ]);
  assert.equal(merged.vendor_name.value, "Acme Corporation");
  assert.equal(merged.vendor_name.confidence, 0.76); // 0.95 * 0.8 conflict penalty
  assert.equal(merged.auto_renewal.confidence, 0.9);  // agreement: no penalty
  assert.equal(merged.currency.value, "USD");
  assert.deepEqual(conflicts.map((c) => c.field), ["vendor_name"]);
});

test("pipeline: parallel chunks, order-stable merge, retry on 429, partial on failure", async () => {
  const text = pages(60);
  let calls = 0, flaked = false, inflight = 0, maxInflight = 0;
  const extractor = async (t: string, ctx?: { index: number; total: number }) => {
    calls++; inflight++; maxInflight = Math.max(maxInflight, inflight);
    await new Promise((r) => setTimeout(r, 5));
    inflight--;
    if (ctx!.index === 1 && !flaked) { flaked = true; throw Object.assign(new Error("rate"), { status: 429 }); }
    if (ctx!.index === 2) throw new Error("boom"); // permanent failure
    return { result: ext(ctx!.index === 0 ? { vendor_name: field("Acme") } : { currency: field("EUR") }), promptTokens: 10, outputTokens: 1, latencyMs: 1 };
  };
  const out = await extractLargeDocument(text, { maxTokens: 4000, concurrency: 3, extractor: extractor as never });
  assert.ok(out.meta.chunks >= 4);
  assert.equal(out.meta.failed, 1);
  assert.equal(out.meta.partial, true);
  assert.equal(out.result.vendor_name.value, "Acme");
  assert.equal(out.result.currency.value, "EUR");
  assert.ok(maxInflight <= 3 && maxInflight > 1, `concurrency was ${maxInflight}`);
  assert.equal(out.promptTokens, 10 * (out.meta.chunks - 1));
  assert.ok(calls >= out.meta.chunks + 1); // includes the retried 429
});

test("pipeline: deadline skips remaining chunks; total failure throws", async () => {
  const text = pages(60);
  const slow = async () => { await new Promise((r) => setTimeout(r, 30)); return { result: ext({ currency: field("USD") }), promptTokens: 1, outputTokens: 1, latencyMs: 1 }; };
  const out = await extractLargeDocument(text, { maxTokens: 2000, concurrency: 1, deadline: Date.now() + 50, extractor: slow as never });
  assert.ok(out.meta.skipped > 0 && out.meta.partial);
  await assert.rejects(() => extractLargeDocument("x".repeat(100), { extractor: (async () => { throw new Error("x"); }) as never }));
});
