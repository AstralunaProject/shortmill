import { run } from "../util/proc.js";

/** espeak-ng voice for each Kokoro language prefix that needs the CLI. */
export const ESPEAK_LANGUAGE: Record<string, string> = {
  p: "pt-br",
  e: "es",
  f: "fr-fr",
  i: "it",
  h: "hi",
};

/**
 * Thin wrapper over the espeak-ng command line, used for every Kokoro
 * language except English (English uses the bundled WASM espeak).
 */
export class EspeakCli {
  private availability?: Promise<boolean>;

  constructor(readonly binary: string) {}

  available(): Promise<boolean> {
    this.availability ??= run(this.binary, ["--version"], { timeoutMs: 10_000 })
      .then(() => true)
      .catch(() => false);
    return this.availability;
  }

  private async raw(lines: string[], language: string): Promise<string[]> {
    const { stdout } = await run(this.binary, ["-q", "--ipa", "--tie=^", "-v", language, "-l", "100000"], {
      input: `${lines.join("\n")}\n`,
      timeoutMs: 60_000,
    });
    return stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l, i, all) => l.length > 0 || i < all.length - 1)
      .filter((l) => l.length > 0);
  }

  /**
   * Phonemize several pieces of text in one process. espeak-ng prints one
   * line per input line; if the count ever disagrees we fall back to one call
   * per piece so pieces never get shifted.
   */
  async phonemizeLines(pieces: string[], language: string): Promise<string[]> {
    const cleaned = pieces.map((p) => p.replace(/\s+/g, " ").trim());
    const indices = cleaned.map((p, i) => (p ? i : -1)).filter((i) => i >= 0);
    const result = cleaned.map(() => "");
    if (indices.length === 0) return result;
    const batch = await this.raw(indices.map((i) => cleaned[i]!), language);
    if (batch.length === indices.length) {
      indices.forEach((idx, k) => (result[idx] = batch[k]!));
      return result;
    }
    for (const idx of indices) {
      result[idx] = (await this.raw([cleaned[idx]!], language)).join(" ");
    }
    return result;
  }
}

/* misaki's EspeakG2P post-processing (Apache-2.0, hexgrad): espeak IPA -> Kokoro phonemes. */
const E2M: [string, string][] = [
  ["a^ɪ", "I"],
  ["a^ʊ", "W"],
  ["d^z", "ʣ"],
  ["d^ʒ", "ʤ"],
  ["e^ɪ", "A"],
  ["o^ʊ", "O"],
  ["ə^ʊ", "Q"],
  ["s^s", "S"],
  ["t^s", "ʦ"],
  ["t^ʃ", "ʧ"],
  ["ɔ^ɪ", "Y"],
];

export function espeakToKokoro(ipa: string): string {
  let ps = ipa.replace(/\([a-z]{2,3}(?:-[a-z0-9]+)?\)/gi, "");
  for (const [from, to] of E2M) ps = ps.split(from).join(to);
  return ps.replace(/\^/g, "").replace(/-/g, "").replace(/\s+/g, " ").trim();
}
