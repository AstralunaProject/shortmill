import { describe, expect, it } from "vitest";
import { EspeakCli, espeakToKokoro } from "../../src/tts/espeak.js";
import { phonemize } from "../../src/tts/phonemize.js";
import { splitForKokoro } from "../../src/tts/kokoro.js";
import { estimateSpeechMs, SilentTts } from "../../src/tts/silent.js";
import { phonemeChunkSpans, wordsFromChunks } from "../../src/tts/timestamps.js";
import { readWavInfo } from "../../src/render/wav.js";
import path from "node:path";
import { tmpDir } from "../helpers.js";

const oneIdPerChar = (ch: string) => (ch === "ˈ" ? 1 : 1);

describe("kokoro timestamps", () => {
  it("turns per-token durations into word spans", () => {
    // BOS, h i , space w o ! , EOS
    const phonemes = "hi, wo!";
    const durations = [5, 4, 4, 2, 3, 4, 4, 6, 2];
    const chunks = phonemeChunkSpans(phonemes, durations, oneIdPerChar, 0)!;
    expect(chunks.map((c) => c.text)).toEqual(["hi,", "wo!"]);
    // first word starts 3 frames before BOS ends: (5-3) * 25 ms
    expect(chunks[0]!.startMs).toBe(50);
    // trailing punctuation is not part of the word
    expect(chunks[0]!.endMs).toBe((5 + 4 + 4 - 3) * 25);
    expect(chunks[1]!.startMs).toBe((5 + 4 + 4 + 2 + 3 - 3) * 25);
  });

  it("scales to the real waveform length", () => {
    const chunks = phonemeChunkSpans("ab", [4, 8, 8, 4], oneIdPerChar, 24 * 25 * 1.1)!;
    expect(chunks[0]!.endMs).toBeCloseTo((20 - 3) * 25 * 1.1, 5);
  });

  it("refuses token counts that do not line up", () => {
    expect(phonemeChunkSpans("abc", [1, 2, 3], oneIdPerChar, 0)).toBeNull();
  });

  it("groups chunks when a word expands to several", () => {
    const chunks = [
      { startMs: 0, endMs: 100 },
      { startMs: 110, endMs: 300 },
      { startMs: 320, endMs: 500 },
    ];
    const out = wordsFromChunks(["in", "2025"], chunks, 600, [1, 2]);
    expect(out).toEqual([
      { text: "in", startMs: 0, endMs: 100 },
      { text: "2025", startMs: 110, endMs: 500 },
    ]);
  });

  it("falls back to proportional timing when counts are unknown", () => {
    const out = wordsFromChunks(["a", "b"], [{ startMs: 0, endMs: 100 }, { startMs: 100, endMs: 200 }, { startMs: 200, endMs: 300 }], 300);
    expect(out).toHaveLength(2);
    expect(out[1]!.endMs).toBe(300);
  });
});

describe("phonemizer", () => {
  it("keeps punctuation and word boundaries in English", async () => {
    const ps = await phonemize("Hello, world!", "a");
    expect(ps).toMatch(/^\S+, \S+!$/);
  });

  it("maps espeak tie bars to Kokoro symbols", () => {
    expect(espeakToKokoro("t^ʃˈa^ɪ d^ʒo^ʊ (en)fˈe^ɪs(pt)")).toBe("ʧˈI ʤO fˈAs");
  });

  it("phonemizes Brazilian Portuguese with espeak-ng when it is installed", async (ctx) => {
    const espeak = new EspeakCli(process.env.ESPEAK_PATH || "espeak-ng");
    if (!(await espeak.available())) return ctx.skip();
    const ps = await phonemize("Olá, mundo! Isto é um teste.", "p", espeak);
    expect(ps.split(" ")).toHaveLength(6);
    expect(ps).toContain(",");
    expect(ps).toContain("!");
    expect(ps).not.toContain("^");
  });

  it("splits long text into passes Kokoro can take", () => {
    const long = `${Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ")}.`;
    const parts = splitForKokoro(`First sentence. ${long}`);
    expect(parts[0]).toBe("First sentence.");
    expect(parts.length).toBeGreaterThanOrEqual(3);
    expect(parts.slice(1).join(" ")).toBe(long);
  });
});

describe("silent voice", () => {
  it("writes a silent wav sized to a reading pace", async () => {
    const out = path.join(tmpDir(), "s.wav");
    const res = await new SilentTts().synthesize("one two three four five six seven eight", { voice: "none", speed: 1 }, out);
    expect(res.durationMs).toBe(estimateSpeechMs("one two three four five six seven eight"));
    expect((await readWavInfo(out)).durationMs).toBeCloseTo(res.durationMs, -1);
    expect(res.words).toHaveLength(8);
  });
});
