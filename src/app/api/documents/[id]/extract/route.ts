import { NextResponse } from "next/server";
import { finalizeExtraction, safeError } from "@/lib/privacy";
import { isPremium } from "@/lib/billing";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { extractFromPdf, MODEL } from "@/lib/gemini/extract";
import { FIELD_CATALOG } from "@/lib/gemini/schema";

export const maxDuration = 60; // Vercel Hobby limit

export async function POST(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await isPremium(supabase, user.id))) {
    return NextResponse.json({ error: "Premium subscription required" }, { status: 402 });
  }

  // RLS guarantees the caller can only see documents in their orgs.
  const { data: doc } = await supabase.from("documents").select("*").eq("id", id).single();
  if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404 });

  if (!doc.storage_path) return NextResponse.json({ error: "File has been deleted" }, { status: 410 });

  const admin = createServiceClient();
  await admin.from("documents").update({ status: "processing", error_message: null }).eq("id", id);
  const { data: run } = await admin
    .from("extraction_runs")
    .insert({ document_id: id, organization_id: doc.organization_id, model: MODEL })
    .select("id").single();

  try {
    const { data: file, error } = await supabase.storage.from("contracts").download(doc.storage_path);
    if (error || !file) throw error ?? new Error("Download failed");

    const out = await extractFromPdf(Buffer.from(await file.arrayBuffer()));
    const labels = new Map<string, (typeof FIELD_CATALOG)[number]>(FIELD_CATALOG.map((f) => [f.key, f]));

    const rows = out.result.fields
      .filter((f) => labels.has(f.field_key))
      .map((f) => ({
        document_id: id,
        organization_id: doc.organization_id,
        extraction_run_id: run!.id,
        field_key: f.field_key,
        label: labels.get(f.field_key)!.label,
        field_type: labels.get(f.field_key)!.type,
        extracted_value: f.value,
        confidence: f.confidence,
        source_page: f.source_page,
        source_quote: f.source_quote,
      }));

    await admin.from("contract_fields").upsert(rows, { onConflict: "document_id,field_key" });
    await finalizeExtraction(admin, id); // Strict Privacy Mode: clear verbatim quotes
    await admin.from("extraction_runs").update({
      status: "succeeded", prompt_tokens: out.promptTokens, output_tokens: out.outputTokens,
      latency_ms: out.latencyMs, finished_at: new Date().toISOString(),
    }).eq("id", run!.id);
    // Promote validated dates to the documents table (used by the expiry-alert cron).
    const asDate = (k: string) => {
      const v = rows.find((r) => r.field_key === k)?.extracted_value;
      return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null;
    };
    await admin.from("documents").update({
      status: "extracted", effective_date: asDate("effective_date"), expiration_date: asDate("expiration_date"),
    }).eq("id", id);
    return NextResponse.json({ ok: true, fields: rows.length });
  } catch (e) {
    const message = safeError(doc.privacy_mode, e instanceof Error ? e.message : "Extraction failed");
    await admin.from("extraction_runs").update({ status: "failed", error_message: message, finished_at: new Date().toISOString() }).eq("id", run!.id);
    await admin.from("documents").update({ status: "failed", error_message: message }).eq("id", id);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
