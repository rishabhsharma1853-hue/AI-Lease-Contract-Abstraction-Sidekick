"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { extractPdfText, PdfTextError } from "@/lib/pdf/extract-text";
import { MIN_TEXT_CHARS } from "@/lib/pdf/clean-text";
import { ProcessingStatus, type UploadItem, type Stage } from "./ProcessingStatus";

const MAX_BYTES = 20 * 1024 * 1024;

async function sha256(file: File) {
  const buf = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function UploadDropzone({ organizationId }: { organizationId: string }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [items, setItems] = useState<UploadItem[]>([]);

  const patch = (id: string, p: Partial<UploadItem>) =>
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...p } : i)));

  const processFile = useCallback(async (file: File) => {
    const id = crypto.randomUUID();
    const setStage = (stage: Stage, error?: string) => patch(id, { stage, error });
    setItems((prev) => [{ id, name: file.name, stage: "uploading" }, ...prev]);

    if (file.type !== "application/pdf") return setStage("error", "Only PDF files are supported");
    if (file.size > MAX_BYTES) return setStage("error", "File exceeds 20 MB");

    try {
      const supabase = createClient();
      const path = `${organizationId}/${id}/${file.name.replace(/[^\w.-]+/g, "_")}`;
      const up = await supabase.storage.from("contracts").upload(path, file, { contentType: file.type });
      if (up.error) throw up.error;

      const ins = await supabase.from("documents").insert({
        id, organization_id: organizationId, title: file.name.replace(/\.pdf$/i, ""),
        storage_path: path, original_name: file.name, mime_type: file.type,
        size_bytes: file.size, sha256: await sha256(file),
      });
      if (ins.error) {
        await supabase.storage.from("contracts").remove([path]);
        throw new Error(ins.error.code === "23505" ? "This file was already uploaded" : ins.error.message);
      }

      setStage("extracting");
      // Read the PDF text in the browser. Scanned (image-only) PDFs yield no text,
      // so those fall back to the server route, where Gemini reads the PDF directly.
      let text = "";
      let pageCount: number | undefined;
      try {
        ({ text, pageCount } = await extractPdfText(file));
      } catch (e) {
        if (e instanceof PdfTextError && /password/i.test(e.message)) throw e;
      }
      if (pageCount) await supabase.from("documents").update({ page_count: pageCount }).eq("id", id);

      const res = text.length >= MIN_TEXT_CHARS
        ? await fetch("/api/extract", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ documentId: id, text }),
          })
        : await fetch(`/api/documents/${id}/extract`, { method: "POST" });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "Extraction failed");
      setStage("done");
      router.refresh();
    } catch (e) {
      setStage("error", e instanceof Error ? e.message : "Upload failed");
      router.refresh();
    }
  }, [organizationId, router]);

  const handleFiles = (files: FileList | null) => {
    if (files) Array.from(files).forEach((f) => void processFile(f));
  };

  return (
    <section aria-label="Upload contracts">
      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && inputRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); handleFiles(e.dataTransfer.files); }}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
          dragging ? "border-indigo-500 bg-indigo-50" : "border-slate-300 bg-white hover:border-indigo-400 hover:bg-slate-50"}`}
      >
        <svg className="mb-3 h-10 w-10 text-indigo-500" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
          <path d="M12 16V4m0 0L8 8m4-4l4 4M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3" />
        </svg>
        <p className="text-sm font-medium text-slate-900">
          Drag &amp; drop PDF contracts here, or <span className="text-indigo-600">browse</span>
        </p>
        <p className="mt-1 text-xs text-slate-500">PDF only · up to 20 MB each · encrypted at rest</p>
        <input ref={inputRef} type="file" accept="application/pdf" multiple hidden
          onChange={(e) => { handleFiles(e.target.files); e.target.value = ""; }} />
      </div>

      {items.length > 0 && (
        <ul className="mt-4 space-y-2">
          {items.map((i) => <ProcessingStatus key={i.id} item={i} />)}
        </ul>
      )}
    </section>
  );
}
