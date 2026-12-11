import fsp from "node:fs/promises";
import { splitWords, distributeByWeight } from "../captions/align.js";
import { silentWav } from "../render/wav.js";
import type { SynthesisOptions, SynthesisResult, TtsProvider, VoiceInfo } from "./types.js";

/** Reading speed used to size scenes when there is no voice: ~160 words per minute. */
export function estimateSpeechMs(text: string, speed = 1): number {
  const words = splitWords(text).length;
  if (words === 0) return 0;
  return Math.round(((words * 60_000) / 160 + 300) / speed);
}

/**
 * No narration (short-video-maker issue #74). Captions still show, timed at a
 * normal reading pace; the scene's durationMs, if larger, wins.
 */
export class SilentTts implements TtsProvider {
  readonly name = "none";
  readonly defaultVoice = "none";

  async listVoices(): Promise<VoiceInfo[]> {
    return [{ id: "none", language: "any" }];
  }

  async synthesize(text: string, options: SynthesisOptions, outWav: string): Promise<SynthesisResult> {
    const durationMs = Math.max(estimateSpeechMs(text, options.speed), 1);
    await fsp.writeFile(outWav, silentWav(durationMs));
    const words = distributeByWeight(splitWords(text), [{ startMs: 150, endMs: Math.max(durationMs - 150, 200) }], durationMs);
    return { wavPath: outWav, durationMs, words };
  }
}
