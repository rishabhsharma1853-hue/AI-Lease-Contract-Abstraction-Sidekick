import { nextAction, STATUS_META, type DocStatus } from "@/lib/documents";

/** Shape returned by the export query (documents + all their extracted fields). */
export interface ExportDoc {
  title: string;
  status: DocStatus;
  created_at: string;
  effective_date: string | null;
  expiration_date: string | null;
  contract_fields: {
    field_key: string;
    extracted_value: unknown;
    reviewed_value: unknown;
    confidence: number | null;
  }[];
}

export interface ExportRow {
  fileName: string;
  vendor: string | null;
  status: string;
  uploadDate: Date | null;
  effectiveDate: Date | null;
  expiryDate: Date | null;
  autoRenewal: "Yes" | "No" | null;
  nextPayoutDate: Date | null;
  currency: string | null;
  baseRent: number | null;
  nextAction: string;
  confidence: number | null; // average across fields, 0-1
}

const toDate = (v: unknown): Date | null => {
  if (typeof v !== "string" || !v) return null;
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00Z` : v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const toNumber = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : null;
};

/** Human-reviewed value wins over the AI value. */
export function buildRows(docs: ExportDoc[]): ExportRow[] {
  return docs.map((d) => {
    const val = (key: string) => {
      const f = d.contract_fields.find((x) => x.field_key === key);
      return f ? (f.reviewed_value ?? f.extracted_value ?? null) : null;
    };
    const confs = d.contract_fields.map((f) => f.confidence).filter((c): c is number => typeof c === "number");
    const renewal = val("auto_renewal");
    const expiry = d.expiration_date ?? (val("expiration_date") as string | null);
    return {
      fileName: d.title,
      vendor: (val("vendor_name") as string | null) ?? null,
      status: STATUS_META[d.status].label,
      uploadDate: toDate(d.created_at.slice(0, 10)),
      effectiveDate: toDate(d.effective_date ?? val("effective_date")),
      expiryDate: toDate(expiry),
      autoRenewal: renewal === true ? "Yes" : renewal === false ? "No" : null,
      nextPayoutDate: toDate(val("next_payout_date")),
      currency: (val("currency") as string | null) ?? null,
      baseRent: toNumber(val("base_rent")),
      nextAction: nextAction({ status: d.status, expiration_date: expiry }).text,
      confidence: confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length : null,
    };
  });
}

const COLUMNS = [
  { header: "File Name", key: "fileName", width: 36 },
  { header: "Vendor", key: "vendor", width: 28 },
  { header: "Status", key: "status", width: 14 },
  { header: "Upload Date", key: "uploadDate", width: 14, date: true },
  { header: "Effective Date", key: "effectiveDate", width: 15, date: true },
  { header: "Expiry Date", key: "expiryDate", width: 14, date: true },
  { header: "Auto-Renewal", key: "autoRenewal", width: 14 },
  { header: "Next Payout Date", key: "nextPayoutDate", width: 17, date: true },
  { header: "Currency", key: "currency", width: 10 },
  { header: "Base Rent", key: "baseRent", width: 16, money: true },
  { header: "Next Action", key: "nextAction", width: 30 },
  { header: "AI Confidence", key: "confidence", width: 14, pct: true },
] as const;

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

/** Neutralise spreadsheet formula injection (=, +, -, @, tab, CR) in text cells. */
const safeText = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = v instanceof Date ? isoDate(v) : typeof v === "string" ? safeText(v) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsvBlob(rows: ExportRow[]): Blob {
  const head = COLUMNS.map((c) => csvCell(c.header)).join(",");
  const body = rows.map((r) =>
    COLUMNS.map((c) => {
      const v = r[c.key as keyof ExportRow];
      return csvCell("pct" in c && typeof v === "number" ? Number(v.toFixed(3)) : v);
    }).join(","),
  );
  // BOM so Excel opens UTF-8 correctly; CRLF per RFC 4180.
  return new Blob(["﻿" + [head, ...body].join("\r\n")], { type: "text/csv;charset=utf-8" });
}

export async function toXlsxBlob(rows: ExportRow[]): Promise<Blob> {
  // exceljs is CommonJS: bundlers expose named exports, Node exposes them on default.
  const mod = await import("exceljs");
  const Workbook = mod.Workbook ?? mod.default.Workbook;
  const wb = new Workbook();
  wb.creator = "Lease Sidekick";
  wb.created = new Date();
  const ws = wb.addWorksheet("Contracts", { views: [{ state: "frozen", ySplit: 1 }] });

  ws.columns = COLUMNS.map((c) => ({ header: c.header, key: c.key, width: c.width }));
  rows.forEach((r) => {
    ws.addRow({ ...r, fileName: safeText(r.fileName), vendor: r.vendor && safeText(r.vendor) });
  });

  // Header styling
  const header = ws.getRow(1);
  header.height = 22;
  header.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4F46E5" } };
    cell.alignment = { vertical: "middle", horizontal: "left" };
  });

  // Number formats per column
  COLUMNS.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    if ("date" in c) col.numFmt = "yyyy-mm-dd";
    if ("money" in c) col.numFmt = "#,##0.00";
    if ("pct" in c) col.numFmt = "0%";
    if ("money" in c || "pct" in c) col.alignment = { horizontal: "right" };
    if ("date" in c) col.alignment = { horizontal: "left" };
  });

  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: COLUMNS.length } };

  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const exportFilename = (ext: "xlsx" | "csv") => `contracts-${isoDate(new Date())}.${ext}`;
