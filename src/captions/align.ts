import type { WordTiming } from "../schema.js";

/**
 * Split caption text into display words. Punctuation stays attached, and
 * tokens with no letter or digit (a lone dash, an ellipsis) are glued to the
 * previous word so they never get a slot of their own.
 */
export function splitWords(text: string): string[] {
  const out: string[] = [];
  for (const token of text.split(/\s+/)) {
    if (!token) continue;
    if (!/[\p{L}\p{N}]/u.test(token) && out.length > 0) out[out.length - 1] = `${out[out.length - 1]} ${token}`;
    else out.push(token);
  }
  if (out.length > 1 && !/[\p{L}\p{N}]/u.test(out[0]!)) {
    const first = out.shift()!;
    out[0] = `${first} ${out[0]}`;
  }
  return out;
}

/** Lowercase, strip accents and anything that isn't a letter or digit. */
export function normalizeToken(word: string): string {
  return word
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

function weight(word: string): number {
  return Math.max(1, normalizeToken(word).length);
}

export interface Span {
  startMs: number;
  endMs: number;
}

/**
 * Spread words over speech spans proportionally to their length. Silences
 * between spans get no words. Used when nothing better is known about timing.
 */
export function distributeByWeight(words: string[], spans: Span[], totalMs: number): WordTiming[] {
  if (words.length === 0) return [];
  const usable = spans.filter((s) => s.endMs - s.startMs > 20);
  const timeline = usable.length > 0 ? usable : [{ startMs: 0, endMs: Math.max(totalMs, 1) }];
  const speech = timeline.reduce((acc, s) => acc + (s.endMs - s.startMs), 0);
  const weights = words.map(weight);
  const total = weights.reduce((a, b) => a + b, 0);

  // map a position on the concatenated speech timeline back to real time
  const toReal = (pos: number): number => {
    let acc = 0;
    for (const span of timeline) {
      const len = span.endMs - span.startMs;
      if (pos <= acc + len) return span.startMs + (pos - acc);
      acc += len;
    }
    return timeline[timeline.length - 1]!.endMs;
  };

  let cursor = 0;
  return words.map((text, i) => {
    const len = (weights[i]! / total) * speech;
    const start = toReal(cursor + 0.001);
    cursor += len;
    const end = toReal(cursor);
    return { text, startMs: Math.round(start), endMs: Math.round(Math.max(end, start + 1)) };
  });
}

function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  // normalized Levenshtein
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i]![j] = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return 1 - dp[a.length]![b.length]! / Math.max(a.length, b.length);
}

/**
 * Give each word of the original text the timing of the recognized word it
 * lines up with (Needleman-Wunsch style), then fill unmatched words from their
 * neighbours. This keeps the caption text exactly as written while using the
 * recognizer only for timing.
 */
export function alignToReference(words: string[], recognized: WordTiming[], totalMs: number): WordTiming[] {
  if (words.length === 0) return [];
  if (recognized.length === 0) return distributeByWeight(words, [], totalMs);
  const ref = words.map(normalizeToken);
  const hyp = recognized.map((r) => normalizeToken(r.text));
  const n = ref.length;
  const m = hyp.length;
  const GAP = -0.4;
  const score: number[][] = Array.from({ length: n + 1 }, () => Array<number>(m + 1).fill(0));
  const move: number[][] = Array.from({ length: n + 1 }, () => Array<number>(m + 1).fill(0));
  for (let i = 1; i <= n; i++) {
    score[i]![0] = i * GAP;
    move[i]![0] = 1;
  }
  for (let j = 1; j <= m; j++) {
    score[0]![j] = j * GAP;
    move[0]![j] = 2;
  }
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const sim = similarity(ref[i - 1]!, hyp[j - 1]!);
      const diag = score[i - 1]![j - 1]! + (sim > 0.5 ? sim : sim - 1);
      const up = score[i - 1]![j]! + GAP;
      const left = score[i]![j - 1]! + GAP;
      if (diag >= up && diag >= left) {
        score[i]![j] = diag;
        move[i]![j] = 0;
      } else if (up >= left) {
        score[i]![j] = up;
        move[i]![j] = 1;
      } else {
        score[i]![j] = left;
        move[i]![j] = 2;
      }
    }
  }

  const matched: (WordTiming | null)[] = Array(n).fill(null);
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const mv = i > 0 && j > 0 ? move[i]![j]! : i > 0 ? 1 : 2;
    if (mv === 0) {
      const r = recognized[j - 1]!;
      const prev = matched[i - 1];
      matched[i - 1] = prev ? { ...prev, startMs: Math.min(prev.startMs, r.startMs) } : { text: words[i - 1]!, startMs: r.startMs, endMs: r.endMs };
      i -= 1;
      j -= 1;
    } else if (mv === 1) {
      i -= 1;
    } else {
      // extra recognized word: merge its span into the next matched reference word if any
      j -= 1;
    }
  }

  // fill gaps between matched anchors proportionally
  const out: WordTiming[] = [];
  let k = 0;
  while (k < n) {
    if (matched[k]) {
      out.push(matched[k]!);
      k += 1;
      continue;
    }
    let e = k;
    while (e < n && !matched[e]) e += 1;
    const from = k > 0 ? out[k - 1]!.endMs : 0;
    const to = e < n ? matched[e]!.startMs : Math.max(totalMs, from + 1);
    const filled = distributeByWeight(words.slice(k, e), [{ startMs: from, endMs: Math.max(to, from + (e - k) * 80) }], to - from);
    out.push(...filled);
    k = e;
  }
  // monotonic, non-overlapping
  for (let x = 1; x < out.length; x++) {
    const prev = out[x - 1]!;
    const cur = out[x]!;
    if (cur.startMs < prev.startMs) cur.startMs = prev.startMs;
    if (prev.endMs > cur.startMs) prev.endMs = Math.max(prev.startMs + 1, cur.startMs);
    if (cur.endMs <= cur.startMs) cur.endMs = cur.startMs + 1;
  }
  return out;
}
