"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { buildRows, downloadBlob, exportFilename, toCsvBlob, toXlsxBlob, type ExportDoc } from "@/lib/export/contracts";

export function ExportButton() {
  const [busy, setBusy] = useState<"xlsx" | "csv" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(format: "xlsx" | "csv") {
    setBusy(format);
    setError(null);
    try {
      // RLS limits this to the signed-in user's organizations.
      const { data, error } = await createClient()
        .from("documents")
        .select("title, status, created_at, effective_date, expiration_date, contract_fields(field_key, extracted_value, reviewed_value, confidence)")
        .order("created_at", { ascending: false })
        .limit(5000);
      if (error) throw error;
      if (!data?.length) throw new Error("No contracts to export");

      const rows = buildRows(data as unknown as ExportDoc[]);
      const blob = format === "xlsx" ? await toXlsxBlob(rows) : toCsvBlob(rows);
      downloadBlob(blob, exportFilename(format));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Export failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="inline-flex items-center gap-3">
        <button
          type="button"
          onClick={() => run("csv")}
          disabled={busy !== null}
          className="text-sm font-medium text-slate-600 hover:text-slate-900 disabled:opacity-50"
        >
          {busy === "csv" ? "Exporting…" : "CSV"}
        </button>
        <button
          type="button"
          onClick={() => run("xlsx")}
          disabled={busy !== null}
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <svg className={`h-4 w-4 ${busy === "xlsx" ? "animate-spin" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden>
            {busy === "xlsx" ? <path d="M12 3a9 9 0 109 9" /> : <path d="M12 4v11m0 0l-4-4m4 4l4-4M5 20h14" />}
          </svg>
          {busy === "xlsx" ? "Exporting…" : "Export to Excel"}
        </button>
      </div>
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
