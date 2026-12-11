import type { WordTiming } from "../schema.js";

export interface SynthesisOptions {
  voice: string;
  speed: number;
}

export interface SynthesisResult {
  /** 24 kHz (or any rate) WAV written to the requested path */
  wavPath: string;
  durationMs: number;
  /**
   * Per-word timings for the original text, when the provider knows them.
   * Empty means the caller has to work them out (whisper or proportional).
   */
  words: WordTiming[];
}

export interface VoiceInfo {
  id: string;
  language: string;
  gender?: string;
}

export interface TtsProvider {
  readonly name: string;
  /** default voice for this provider */
  readonly defaultVoice: string;
  listVoices(): Promise<VoiceInfo[]>;
  synthesize(text: string, options: SynthesisOptions, outWav: string): Promise<SynthesisResult>;
}

export class UnknownVoiceError extends Error {
  constructor(voice: string, available: string[]) {
    super(`Unknown voice "${voice}". Available voices: ${available.join(", ")}`);
    this.name = "UnknownVoiceError";
  }
}
