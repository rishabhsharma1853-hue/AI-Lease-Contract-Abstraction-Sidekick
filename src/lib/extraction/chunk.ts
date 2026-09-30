/**
 * Paragraph-aware text chunker for long contracts.
 *
 * Gemini has no public tokenizer we can call cheaply, so tokens are estimated from
 * characters. 3.5 chars/token is deliberately conservative for English legal text
 * (typically ~4), so a chunk "of 8,000 tokens" never actually exceeds it.
 */
export const CHARS_PER_TOKEN = 3.5;
export const estimateTokens = (s: string) => Math.ceil(s.length / CHARS_PER_TOKEN);

export interface Chunk {
  index: number;
  text: string;
  startPage: number | null;
  endPage: number | null;
  approxTokens: number;
}

export interface ChunkOptions {
  maxTokens?: number;     // target ceiling per chunk
  overlapTokens?: number; // trailing context repeated at the start of the next chunk
}

interface Unit { text: string; page: number | null }

const PAGE_RE = /^\[Page (\d+)\]/m;

/** Splits an oversized paragraph on sentence boundaries, then hard-slices as a last resort. */
function splitLong(paragraph: string, maxChars: number): string[] {
  const out: string[] = [];
  let buf = "";
  for (const sentence of paragraph.split(/(?<=[.;:!?])\s+|\n/)) {
    if (sentence.length > maxChars) {
      if (buf) { out.push(buf); buf = ""; }
      for (let i = 0; i < sentence.length; i += maxChars) out.push(sentence.slice(i, i + maxChars));
    } else if (buf.length + sentence.length + 1 > maxChars) {
      out.push(buf);
      buf = sentence;
    } else {
      buf = buf ? `${buf} ${sentence}` : sentence;
    }
  }
  if (buf) out.push(buf);
  return out;
}

function toUnits(text: string, maxChars: number): Unit[] {
  const units: Unit[] = [];
  let page: number | null = null;
  for (const para of text.split(/\n{2,}/)) {
    if (!para.trim()) continue;
    const m = para.match(PAGE_RE);
    if (m) page = Number(m[1]);
    const pieces = para.length > maxChars ? splitLong(para, maxChars) : [para];
    for (const p of pieces) units.push({ text: p, page });
  }
  return units;
}

export function chunkText(text: string, opts: ChunkOptions = {}): Chunk[] {
  const maxChars = Math.floor((opts.maxTokens ?? 8000) * CHARS_PER_TOKEN);
  // Overlap is capped at 25% of a chunk so every chunk is guaranteed to make progress.
  const overlapChars = Math.min(Math.floor((opts.overlapTokens ?? 400) * CHARS_PER_TOKEN), Math.floor(maxChars / 4));
  const units = toUnits(text, maxChars);
  if (!units.length) return [];

  const chunks: Chunk[] = [];
  let cur: Unit[] = [];
  let curLen = 0;
  let carried = 0; // how many leading units of `cur` are overlap from the previous chunk

  const emit = () => {
    const pages = cur.map((u) => u.page).filter((p): p is number => p !== null);
    let body = cur.map((u) => u.text).join("\n\n");
    // A chunk that starts mid-page keeps its page context so citations stay correct.
    if (cur[0].page !== null && !PAGE_RE.test(cur[0].text)) body = `[Page ${cur[0].page} continued]\n${body}`;
    chunks.push({
      index: chunks.length,
      text: body,
      startPage: pages.length ? Math.min(...pages) : null,
      endPage: pages.length ? Math.max(...pages) : null,
      approxTokens: estimateTokens(body),
    });
  };

  for (const u of units) {
    const add = u.text.length + 2;
    if (curLen + add > maxChars && cur.length > carried) {
      emit();
      // Seed the next chunk with trailing paragraphs from this one.
      const tail: Unit[] = [];
      let len = 0;
      for (let i = cur.length - 1; i >= 0 && len + cur[i].text.length + 2 <= overlapChars; i--) {
        tail.unshift(cur[i]);
        len += cur[i].text.length + 2;
      }
      cur = tail;
      curLen = len;
      carried = tail.length;
    }
    cur.push(u);
    curLen += add;
  }
  if (cur.length > carried) emit();
  return chunks;
}
