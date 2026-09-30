import { GoogleGenAI } from "@google/genai";
import { FIELD_CATALOG, extractionResultSchema, type ExtractionResult } from "./schema";

// Lazy: constructing at import time runs during `next build` (which loads every route)
// and logs/throws when GEMINI_API_KEY is absent from the build environment.
let client: GoogleGenAI | undefined;
const ai = () => (client ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! }));
export const MODEL = process.env.GEMINI_MODEL ?? "gemini-2.5-flash";

export async function extractFromPdf(pdf: Buffer) {
  const started = Date.now();
  const res = await ai().models.generateContent({
    model: MODEL,
    contents: [
      { inlineData: { mimeType: "application/pdf", data: pdf.toString("base64") } },
      {
        text:
          "Extract the following fields from this contract. Use null when a field is absent; " +
          "never guess. Quote the source clause verbatim and give its page number.\n" +
          JSON.stringify(FIELD_CATALOG),
      },
    ],
    config: { responseMimeType: "application/json", temperature: 0 },
  });

  const result: ExtractionResult = extractionResultSchema.parse(JSON.parse(res.text ?? "{}"));
  return {
    result,
    promptTokens: res.usageMetadata?.promptTokenCount ?? null,
    outputTokens: res.usageMetadata?.candidatesTokenCount ?? null,
    latencyMs: Date.now() - started,
  };
}
