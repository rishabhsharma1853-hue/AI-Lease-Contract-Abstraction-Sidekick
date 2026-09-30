export type DocStatus =
  | "uploaded" | "queued" | "processing" | "extracted" | "in_review" | "approved" | "failed";

export interface DocumentRow {
  id: string;
  title: string;
  status: DocStatus;
  created_at: string;
  expiration_date: string | null;
  contract_fields: { field_key: string; extracted_value: unknown; reviewed_value: unknown }[];
}

export const STATUS_META: Record<DocStatus, { label: string; tone: string }> = {
  uploaded:   { label: "Uploaded",   tone: "bg-slate-100 text-slate-700 ring-slate-200" },
  queued:     { label: "Queued",     tone: "bg-slate-100 text-slate-700 ring-slate-200" },
  processing: { label: "Processing", tone: "bg-blue-50 text-blue-700 ring-blue-200" },
  extracted:  { label: "Extracted",  tone: "bg-indigo-50 text-indigo-700 ring-indigo-200" },
  in_review:  { label: "In review",  tone: "bg-amber-50 text-amber-700 ring-amber-200" },
  approved:   { label: "Approved",   tone: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  failed:     { label: "Failed",     tone: "bg-red-50 text-red-700 ring-red-200" },
};

export const formatDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) : "—";

export function daysUntil(iso: string | null): number | null {
  if (!iso) return null;
  return Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000);
}

/** The single most useful thing the user should do with this contract next. */
export function nextAction(d: Pick<DocumentRow, "status" | "expiration_date">): { text: string; urgent: boolean } {
  switch (d.status) {
    case "failed": return { text: "Retry extraction", urgent: true };
    case "uploaded":
    case "queued":
    case "processing": return { text: "Awaiting extraction", urgent: false };
    case "extracted":
    case "in_review": return { text: "Review extracted fields", urgent: false };
  }
  const days = daysUntil(d.expiration_date);
  if (days !== null && days < 0) return { text: "Expired — archive or renew", urgent: true };
  if (days !== null && days <= 90) return { text: `Renewal decision in ${days}d`, urgent: true };
  return { text: "No action needed", urgent: false };
}

export function contractValue(d: DocumentRow): string {
  const f = d.contract_fields?.find((x) => x.field_key === "base_rent");
  const raw = f?.reviewed_value ?? f?.extracted_value;
  if (raw === null || raw === undefined || raw === "") return "—";
  const n = typeof raw === "number" ? raw : Number(String(raw).replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n)
    ? n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })
    : String(raw);
}
