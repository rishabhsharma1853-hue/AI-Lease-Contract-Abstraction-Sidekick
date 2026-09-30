import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Data-retention utilities. Service-role client only (bypasses RLS).
 *
 * Retention model: raw text never lives in the database. The text sent to /api/extract
 * is processed in memory and not stored. The only raw-text residue our pipeline produces
 * is `contract_fields.source_quote` (verbatim clauses) and error strings, so those are
 * what gets scrubbed. Metadata (title, dates, status) and the extracted JSON values stay.
 */

/** Overwrites raw-text columns for a document. Safe to call repeatedly. */
export async function scrubRawText(admin: SupabaseClient, documentId: string) {
  const { error } = await admin
    .from("contract_fields")
    .update({ source_quote: null, source_page: null })
    .eq("document_id", documentId);
  if (error) throw error;
}

/**
 * Call once extraction results are saved. In Strict Privacy Mode the verbatim quotes
 * are cleared immediately, before the request returns.
 */
export async function finalizeExtraction(admin: SupabaseClient, documentId: string) {
  const { data: doc } = await admin
    .from("documents").select("privacy_mode").eq("id", documentId).single();
  if (doc?.privacy_mode) await scrubRawText(admin, documentId);
  return { scrubbed: !!doc?.privacy_mode };
}

/** Error text stored for strict documents must never echo document content. */
export const safeError = (privacy: boolean, message: string) =>
  privacy ? "Extraction failed" : message.slice(0, 500);

/**
 * Deletes files (and leftover raw text) for documents past their purge_at. Storage
 * objects must be removed through the Storage API — deleting the storage.objects row
 * in SQL would orphan the underlying file. Metadata rows are kept.
 */
export async function purgeExpiredDocuments(admin: SupabaseClient, batch = 100) {
  const { data: due, error } = await admin
    .from("documents")
    .select("id, organization_id, storage_path")
    .lte("purge_at", new Date().toISOString())
    .is("purged_at", null)
    .limit(batch);
  if (error) throw error;

  let purged = 0;
  const failed: string[] = [];
  for (const doc of due ?? []) {
    try {
      if (doc.storage_path) {
        const { error: rmErr } = await admin.storage.from("contracts").remove([doc.storage_path]);
        if (rmErr) throw rmErr;
      }
      await scrubRawText(admin, doc.id);
      const { error: upErr } = await admin
        .from("documents")
        .update({ storage_path: null, purged_at: new Date().toISOString(), error_message: null })
        .eq("id", doc.id);
      if (upErr) throw upErr;
      await admin.from("audit_log").insert({
        organization_id: doc.organization_id, actor_id: null, action: "document.purge",
        entity_type: "document", entity_id: doc.id, metadata: { reason: "strict_privacy_24h" },
      });
      purged++;
    } catch (e) {
      console.error("purge failed", doc.id, e);
      failed.push(doc.id); // stays due; retried on the next run
    }
  }
  return { purged, failed: failed.length, more: (due?.length ?? 0) === batch };
}
