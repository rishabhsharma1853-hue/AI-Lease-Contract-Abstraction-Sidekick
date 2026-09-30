/**
 * Normalises raw PDF text for LLM input. Pure + isomorphic: used in the browser
 * after extraction and again on the server, since client input is untrusted.
 */
export const MIN_TEXT_CHARS = 50;
export const MAX_TEXT_CHARS = 400_000 // ~115k tokens ≈ 14 chunks: fits a 60 s function at concurrency 3;

export function cleanText(raw: string): string {
  return raw
    .replace(/\0/g, "")                               // null bytes break Postgres/JSON
    .replace(/\r\n?/g, "\n")
    .replace(/[​-‍﻿­]/g, "")      // zero-width chars, soft hyphens
    .replace(/ /g, " ")
    .replace(/(\w)-\n(?=[a-z])/g, "$1")               // re-join words hyphenated at line end
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")                       // at most one blank line
    .trim();
}
