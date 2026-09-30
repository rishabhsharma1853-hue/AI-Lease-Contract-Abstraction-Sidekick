import { NextResponse } from "next/server";
import { z } from "zod";
import { finalizeExtraction, safeError } from "@/lib/privacy";
import { isPremium } from "@/lib/billing";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { MODEL } from "@/lib/gemini/extract-text";
import { extractLargeDocument } from "@/lib/extraction/pipeline";
import { FIELD_CATALOG } from "@/lib/gemini/schema";
import { cleanText, MAX_TEXT_CHARS, MIN_TEXT_CHARS } from "@/lib/pdf/clean-text";

export const runtime = "nodejs";
export const maxDuration = 60; // Vercel Hobby limit

const bodySchema = z.object({
  documentId: z.string().uuid(),
  // Raw limit guards memory before cleaning; cleaned length is re-checked below.
  text: z.string().max(MAX_TEXT_CHARS * 2, "Document text is too large"),
});

export async function POST(req: Request) {
  const requestStart = Date.now();
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
  const { documentId } = parsed.data;
  // Never trust client-side cleaning: normalise again before it reaches the model.
  const text = cleanText(parsed.data.text);
  if (text.length < MIN_TEXT_CHARS) {
    return NextResponse.json({ error: "Document text is too short (scanned PDF?)" }, { status: 422 });
  }
  if (text.length > MAX_TEXT_CHARS) {
    return NextResponse.json({ error: `Text exceeds ${MAX_TEXT_CHARS} characters` }, { status: 413 });
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await isPremium(supabase, user.id))) {
    return NextResponse.json({ error: "Premium subscription required" }, { status: 402 });
  }

  // Mark processing through the user-scoped client: RLS (docs_update) limits this
  // to owner/admin/analyst members, so a zero-row result means no access.
  const { data: doc } = await supabase
    .from("documents")
    .update({ status: "processing", error_message: null })
    .eq("id", documentId)
    .select("id, organization_id, privacy_mode")
    .maybeSingle();
  if (!doc) return NextResponse.json({ error: "Document not found" }, { status: 404 });

  const admin = createServiceClient(); // RLS bypass, only for writing AI output
  const { data: run } = await admin
    .from("extraction_runs")
    .insert({ document_id: doc.id, organization_id: doc.organization_id, triggered_by: user.id, model: MODEL, schema_version: "text-v1" })
    .select("id")
    .single();

  try {
    // Leave ~8 s of the 60 s budget for saving results; chunks not started by then are skipped.
    const out = await extractLargeDocument(text, { concurrency: 3, deadline: requestStart + 52_000 });
    const catalog = new Map<string, (typeof FIELD_CATALOG)[number]>(FIELD_CATALOG.map((f) => [f.key, f]));

    const rows = (Object.keys(out.result) as (keyof typeof out.result)[]).map((key) => {
      const f = out.result[key];
      const meta = catalog.get(key)!;
      return {
        document_id: doc.id,
        organization_id: doc.organization_id,
        extraction_run_id: run?.id ?? null,
        field_key: key,
        label: meta.label,
        field_type: meta.type,
        extracted_value: f.value,
        confidence: f.confidence,
        source_quote: f.source_quote,
        source_page: f.source_page,
        review_status: "pending" as const,
        // A re-run replaces the AI value and clears any previous human review.
        reviewed_value: null, reviewed_by: null, reviewed_at: null,
      };
    });

    const { error: upsertErr } = await admin.from("contract_fields").upsert(rows, { onConflict: "document_id,field_key" });
    if (upsertErr) throw upsertErr;

    // Strict Privacy Mode: clear verbatim quotes now that the JSON is saved.
    const { scrubbed } = await finalizeExtraction(admin, doc.id);

    await Promise.all([
      admin.from("documents").update({ status: "extracted", counterparty: out.result.vendor_name.value, expiration_date: out.result.expiration_date.value }).eq("id", doc.id),
      run && admin.from("extraction_runs").update({
        status: "succeeded",
        error_message: out.meta.partial ? `Partial: ${out.meta.failed + out.meta.skipped} of ${out.meta.chunks} sections not processed` : null,
        prompt_tokens: out.promptTokens, output_tokens: out.outputTokens,
        latency_ms: out.latencyMs, finished_at: new Date().toISOString(),
      }).eq("id", run.id),
      admin.from("audit_log").insert({
        organization_id: doc.organization_id, actor_id: user.id, action: "document.extract",
        entity_type: "document", entity_id: doc.id, metadata: { model: MODEL, source: "text", raw_text_scrubbed: scrubbed, chunks: out.meta.chunks, partial: out.meta.partial },
      }),
    ]);

    return NextResponse.json({
      ok: true,
      documentId: doc.id,
      meta: out.meta, // { chunks, failed, skipped, partial, conflicts } — UI can warn on partial/conflicts
      fields: Object.fromEntries(Object.entries(out.result).map(([k, v]) => [k, v.value])),
    });
  } catch (e) {
    console.error("extract failed", e);
    const message = safeError(doc.privacy_mode, e instanceof Error ? e.message : "Extraction failed");
    await Promise.all([
      admin.from("documents").update({ status: "failed", error_message: message }).eq("id", doc.id),
      run && admin.from("extraction_runs").update({ status: "failed", error_message: message, finished_at: new Date().toISOString() }).eq("id", run.id),
    ]);
    return NextResponse.json({ error: "Extraction failed" }, { status: 502 });
  }
}
