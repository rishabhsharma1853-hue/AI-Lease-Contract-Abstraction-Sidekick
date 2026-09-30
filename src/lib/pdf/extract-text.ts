import { cleanText } from "./clean-text";

export interface PdfTextResult {
  text: string;
  pageCount: number;
}

export class PdfTextError extends Error {}

/**
 * Extracts text from a PDF in the browser with pdfjs-dist, so the file never
 * needs a server round-trip just to be read. Pages are separated with
 * "[Page N]" markers so the model can cite page numbers.
 *
 * Returns empty text for scanned/image-only PDFs — callers should fall back to OCR.
 */
export async function extractPdfText(file: File, maxPages = 200): Promise<PdfTextResult> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();

  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    const name = (e as { name?: string }).name;
    throw new PdfTextError(name === "PasswordException" ? "PDF is password-protected" : "Could not read this PDF");
  }

  try {
    const pages: string[] = [];
    const last = Math.min(doc.numPages, maxPages);
    for (let n = 1; n <= last; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();

      // Rebuild lines: pdf.js items carry a y-position and an end-of-line flag.
      let line = "";
      let lastY: number | null = null;
      const lines: string[] = [];
      for (const item of content.items) {
        if (!("str" in item)) continue;
        const y = item.transform[5] as number;
        if (lastY !== null && Math.abs(y - lastY) > 2 && line) {
          lines.push(line);
          line = "";
        }
        line += item.str;
        if (item.hasEOL) { lines.push(line); line = ""; }
        lastY = y;
      }
      if (line) lines.push(line);

      const body = lines.join("\n");
      if (body.trim()) pages.push(`[Page ${n}]\n${body}`);
      page.cleanup();
    }
    return { text: cleanText(pages.join("\n\n")), pageCount: doc.numPages };
  } finally {
    void task.destroy();
  }
}
