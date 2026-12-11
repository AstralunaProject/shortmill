import { distributeByWeight, type Span } from "../captions/align.js";
import type { WordTiming } from "../schema.js";
import { PUNCT_CHARS } from "./phonemize.js";

/** Kokoro predicts one duration per input token, in frames of 600 samples at 24 kHz. */
export const MS_PER_FRAME = 25;

export interface PhonemeChunk {
  text: string;
  startMs: number;
  endMs: number;
}

/**
 * Turn Kokoro's per-token durations into time spans for each space-separated
 * phoneme chunk. `countIds` says how many token ids a single character
 * produces (0 for characters the vocabulary drops). Returns null when the
 * token count does not line up, so callers can fall back safely.
 *
 * Timing follows kokoro's join_timestamps: the first token starts
 * min(3, d0) frames before the end of the BOS pad, and the result is scaled
 * to the real waveform length to absorb rounding drift.
 */
export function phonemeChunkSpans(
  phonemes: string,
  durations: ArrayLike<number>,
  countIds: (ch: string) => number,
  audioMs: number,
): PhonemeChunk[] | null {
  const L = durations.length;
  if (L < 3) return null;
  const prefix = new Float64Array(L + 1);
  for (let k = 0; k < L; k++) prefix[k + 1] = prefix[k]! + Math.max(0, Number(durations[k]));

  const chunks: { text: string; start: number; coreEnd: number; end: number; core: boolean }[] = [];
  let t = 1; // skip BOS
  let current: (typeof chunks)[number] | null = null;
  for (const ch of phonemes) {
    const n = countIds(ch);
    if (/\s/.test(ch)) {
      current = null;
      t += n;
      continue;
    }
    if (!current) {
      current = { text: "", start: t, coreEnd: t, end: t, core: false };
      chunks.push(current);
    }
    current.text += ch;
    t += n;
    current.end = t;
    if (!PUNCT_CHARS.has(ch)) {
      current.coreEnd = t;
      current.core = true;
    }
  }
  if (t !== L - 1) return null;

  const modelMs = prefix[L]! * MS_PER_FRAME;
  const scale = modelMs > 0 && audioMs > 0 && audioMs / modelMs > 0.5 && audioMs / modelMs < 2 ? audioMs / modelMs : 1;
  const msPerFrame = MS_PER_FRAME * scale;
  const shift = Math.min(3, Number(durations[0]));
  const toMs = (frames: number) => Math.max(0, (frames - shift) * msPerFrame);

  return chunks
    .filter((c) => c.core)
    .map((c) => ({ text: c.text, startMs: toMs(prefix[c.start]!), endMs: toMs(prefix[c.coreEnd]!) }));
}

/**
 * Map phoneme chunks back onto the words of the original text.
 * `chunksPerWord`, when known, says how many chunks each word produced
 * (numbers and abbreviations expand into several).
 */
export function wordsFromChunks(
  words: string[],
  chunks: Span[],
  audioMs: number,
  chunksPerWord?: number[],
): WordTiming[] {
  if (words.length === 0) return [];
  if (chunks.length === words.length) {
    return words.map((text, i) => ({ text, startMs: Math.round(chunks[i]!.startMs), endMs: Math.round(chunks[i]!.endMs) }));
  }
  if (chunksPerWord && chunksPerWord.length === words.length && chunksPerWord.reduce((a, b) => a + b, 0) === chunks.length) {
    const out: WordTiming[] = [];
    let k = 0;
    words.forEach((text, i) => {
      const n = chunksPerWord[i]!;
      if (n === 0) {
        const at = out.length ? out[out.length - 1]!.endMs : Math.round(chunks[k]?.startMs ?? 0);
        out.push({ text, startMs: at, endMs: at + 1 });
        return;
      }
      out.push({ text, startMs: Math.round(chunks[k]!.startMs), endMs: Math.round(chunks[k + n - 1]!.endMs) });
      k += n;
    });
    return out;
  }
  return distributeByWeight(words, chunks, audioMs);
}
