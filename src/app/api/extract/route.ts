import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { extractFromText, MODEL } from "@/lib/gemini/extract-text";
import { FIELD_CATALOG } from "@/lib/gemini/schema";

export const runtime = "nodejs";
export const maxDuration = 60; // Vercel Hobby limit

const MAX_CHARS = 200_000; // ~50k tokens; keeps within free-tier token limits

const bodySchema = z.object({
  documentId: z.string().uuid(),
  text: z.string().trim().min(50, "Document text is too short").max(MAX_CHARS, `Text exceeds ${MAX_CHARS} characters`),
});

export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
  const { documentId, text } = parsed.data;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Mark processing through the user-scoped client: RLS (docs_update) limits this
  // to owner/admin/analyst members, so a zero-row result means no access.
  const { data: doc } = await supabase
    .from("documents")
    .update({ status: "processing", error_message: null })
    .eq("id", documentId)
    .select("id, organization_id")
    .maybeSingle();
  if (!doc) return NextResponse.json({ error: "Document not found" }, { status: 404 });

  const admin = createServiceClient(); // RLS bypass, only for writing AI output
  const { data: run } = await admin
    .from("extraction_runs")
    .insert({ document_id: doc.id, organization_id: doc.organization_id, triggered_by: user.id, model: MODEL, schema_version: "text-v1" })
    .select("id")
    .single();

  try {
    const out = await extractFromText(text);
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
        review_status: "pending" as const,
        // A re-run replaces the AI value and clears any previous human review.
        reviewed_value: null, reviewed_by: null, reviewed_at: null,
      };
    });

    const { error: upsertErr } = await admin.from("contract_fields").upsert(rows, { onConflict: "document_id,field_key" });
    if (upsertErr) throw upsertErr;

    await Promise.all([
      admin.from("documents").update({ status: "extracted", counterparty: out.result.vendor_name.value }).eq("id", doc.id),
      run && admin.from("extraction_runs").update({
        status: "succeeded", prompt_tokens: out.promptTokens, output_tokens: out.outputTokens,
        latency_ms: out.latencyMs, finished_at: new Date().toISOString(),
      }).eq("id", run.id),
      admin.from("audit_log").insert({
        organization_id: doc.organization_id, actor_id: user.id, action: "document.extract",
        entity_type: "document", entity_id: doc.id, metadata: { model: MODEL, source: "text" },
      }),
    ]);

    return NextResponse.json({
      ok: true,
      documentId: doc.id,
      fields: Object.fromEntries(Object.entries(out.result).map(([k, v]) => [k, v.value])),
    });
  } catch (e) {
    console.error("extract failed", e);
    const message = e instanceof Error ? e.message : "Extraction failed";
    await Promise.all([
      admin.from("documents").update({ status: "failed", error_message: message.slice(0, 500) }).eq("id", doc.id),
      run && admin.from("extraction_runs").update({ status: "failed", error_message: message.slice(0, 500), finished_at: new Date().toISOString() }).eq("id", run.id),
    ]);
    return NextResponse.json({ error: "Extraction failed" }, { status: 502 });
  }
}
