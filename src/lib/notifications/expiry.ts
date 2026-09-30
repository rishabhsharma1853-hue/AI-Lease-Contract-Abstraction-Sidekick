import type { SupabaseClient } from "@supabase/supabase-js";
import { sendEmail } from "@/lib/email/resend";
import {
  expirySubject, renderExpiryEmailHtml, renderExpiryEmailText, type ExpiringContract,
} from "@/lib/email/expiry-template";

const KIND = "expiry_30d";
const DAYS_AHEAD = 30;
const SEND_GAP_MS = 600; // Resend free tier allows 2 requests/second
const STALE_PENDING_MS = 60 * 60 * 1000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Calendar date (UTC) `days` from `now`, as YYYY-MM-DD — matches Postgres `date` columns. */
export function dateFromNow(now: Date, days: number): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + days));
  return d.toISOString().slice(0, 10);
}

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

function formatMoney(amount: unknown, currency: unknown): string | null {
  const n = typeof amount === "number" ? amount : Number(String(amount ?? "").replace(/[^0-9.-]/g, ""));
  if (amount === null || amount === undefined || amount === "" || !Number.isFinite(n)) return null;
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: typeof currency === "string" && /^[A-Z]{3}$/.test(currency) ? currency : "USD" }).format(n);
  } catch {
    return n.toLocaleString("en-US");
  }
}

export interface ExpiryRunOptions {
  now?: Date;
  appUrl: string;
  /** Extra days before the 30-day mark still alerted (catch-up after a missed run). 0 = exactly 30 days. */
  catchupDays?: number;
  deadline?: number;
}

export interface ExpiryRunSummary {
  date: string; candidates: number; users: number; sent: number; failed: number; skipped: number; deferred: number;
}

interface DocRow { id: string; title: string; uploaded_by: string; expiration_date: string; organization_id: string }

export async function sendExpiryAlerts(admin: SupabaseClient, opts: ExpiryRunOptions): Promise<ExpiryRunSummary> {
  const now = opts.now ?? new Date();
  const deadline = opts.deadline ?? Infinity;
  const target = dateFromNow(now, DAYS_AHEAD);
  const earliest = dateFromNow(now, DAYS_AHEAD - (opts.catchupDays ?? 0));

  // Contracts whose expiry is exactly 30 days away (plus any catch-up window).
  const { data: docs, error } = await admin
    .from("documents")
    .select("id, title, uploaded_by, expiration_date, organization_id")
    .gte("expiration_date", earliest)
    .lte("expiration_date", target)
    .in("status", ["extracted", "in_review", "approved"])
    .returns<DocRow[]>();
  if (error) throw error;

  const summary: ExpiryRunSummary = { date: target, candidates: docs?.length ?? 0, users: 0, sent: 0, failed: 0, skipped: 0, deferred: 0 };
  if (!docs?.length) return summary;

  // One email per user, listing all of their expiring contracts.
  const byUser = new Map<string, DocRow[]>();
  for (const d of docs) byUser.set(d.uploaded_by, [...(byUser.get(d.uploaded_by) ?? []), d]);
  summary.users = byUser.size;

  // Field data for richer emails (vendor, rent, currency, auto-renewal).
  const { data: fields } = await admin
    .from("contract_fields")
    .select("document_id, field_key, extracted_value, reviewed_value")
    .in("document_id", docs.map((d) => d.id))
    .in("field_key", ["vendor_name", "base_rent", "currency", "auto_renewal"]);
  const fieldOf = (docId: string, key: string) => {
    const f = fields?.find((x) => x.document_id === docId && x.field_key === key);
    return f ? (f.reviewed_value ?? f.extracted_value ?? null) : null;
  };

  let first = true;
  for (const [userId, userDocs] of byUser) {
    if (Date.now() >= deadline) { summary.deferred += userDocs.length; continue; }

    // Claim rows first: the unique key stops concurrent/duplicate runs from double-sending.
    const claimed = await claim(admin, userId, userDocs);
    summary.skipped += userDocs.length - claimed.length;
    if (!claimed.length) continue;

    try {
      const [{ data: authUser }, { data: profile }] = await Promise.all([
        admin.auth.admin.getUserById(userId),
        admin.from("profiles").select("full_name").eq("id", userId).single(),
      ]);
      const email = authUser?.user?.email;
      if (!email) throw new Error("User has no email address");

      const contracts: ExpiringContract[] = claimed.map((d) => ({
        title: d.title,
        vendor: (fieldOf(d.id, "vendor_name") as string | null) ?? null,
        expirationDate: d.expiration_date,
        value: formatMoney(fieldOf(d.id, "base_rent"), fieldOf(d.id, "currency")),
        autoRenews: typeof fieldOf(d.id, "auto_renewal") === "boolean" ? (fieldOf(d.id, "auto_renewal") as boolean) : null,
        url: `${opts.appUrl}/documents/${d.id}`,
      })).sort((a, b) => a.expirationDate.localeCompare(b.expirationDate));

      const daysLeft = daysBetween(dateFromNow(now, 0), contracts[0].expirationDate);
      const input = { recipientName: profile?.full_name ?? null, contracts, daysLeft, dashboardUrl: `${opts.appUrl}/documents` };

      if (!first) await sleep(SEND_GAP_MS);
      first = false;
      const { id } = await sendEmail({
        to: email,
        subject: expirySubject(input),
        html: renderExpiryEmailHtml(input),
        text: renderExpiryEmailText(input),
        idempotencyKey: `${KIND}-${userId}-${claimed.map((d) => d.id).sort().join(",").slice(0, 200)}-${target}`,
      });
      await admin.from("notification_log").update({ status: "sent", provider_id: id, error: null })
        .eq("kind", KIND).in("document_id", claimed.map((d) => d.id));
      summary.sent++;
    } catch (e) {
      console.error("expiry alert failed", userId, e);
      await admin.from("notification_log").update({ status: "failed", error: (e instanceof Error ? e.message : "send failed").slice(0, 300) })
        .eq("kind", KIND).in("document_id", claimed.map((d) => d.id));
      summary.failed++;
    }
  }
  return summary;
}

/**
 * Returns the subset of `docs` this run now owns. New rows are claimed via the unique key;
 * previously failed (or long-stale pending) rows are re-claimed for a retry.
 */
async function claim(admin: SupabaseClient, userId: string, docs: DocRow[]): Promise<DocRow[]> {
  const rows = docs.map((d) => ({ document_id: d.id, user_id: userId, kind: KIND, expiration_date: d.expiration_date, status: "pending" }));
  const { data: fresh } = await admin
    .from("notification_log")
    .upsert(rows, { onConflict: "document_id,kind,expiration_date", ignoreDuplicates: true })
    .select("document_id");
  const claimed = new Set((fresh ?? []).map((r) => r.document_id as string));

  const stale = new Date(Date.now() - STALE_PENDING_MS).toISOString();
  for (const d of docs) {
    if (claimed.has(d.id)) continue;
    const { data: retry } = await admin
      .from("notification_log")
      .update({ status: "pending", error: null })
      .eq("document_id", d.id).eq("kind", KIND).eq("expiration_date", d.expiration_date)
      .or(`status.eq.failed,and(status.eq.pending,updated_at.lt.${stale})`)
      .select("document_id");
    if (retry?.length) claimed.add(d.id);
  }
  return docs.filter((d) => claimed.has(d.id));
}
