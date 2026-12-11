import fsp from "node:fs/promises";
import type { Ffmpeg } from "../render/ffmpeg.js";
import { readWavInfo } from "../render/wav.js";
import type { SynthesisOptions, SynthesisResult, TtsProvider, VoiceInfo } from "./types.js";

export interface OpenAiTtsOptions {
  baseUrl: string;
  apiKey?: string;
  model: string;
  voices: string[];
  ffmpeg: Ffmpeg;
  fetchImpl?: typeof fetch;
}

/**
 * Any server that speaks OpenAI's POST /audio/speech: OpenAI itself, Kokoro-FastAPI,
 * openedai-speech, LocalAI, Groq... Word timings come from the aligner afterwards.
 */
export class OpenAiTts implements TtsProvider {
  readonly name = "openai";
  readonly defaultVoice: string;

  constructor(private readonly options: OpenAiTtsOptions) {
    this.defaultVoice = options.voices[0] ?? "alloy";
  }

  async listVoices(): Promise<VoiceInfo[]> {
    return this.options.voices.map((id) => ({ id, language: "auto" }));
  }

  async synthesize(text: string, options: SynthesisOptions, outWav: string): Promise<SynthesisResult> {
    const res = await (this.options.fetchImpl ?? fetch)(`${this.options.baseUrl}/audio/speech`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(this.options.apiKey ? { authorization: `Bearer ${this.options.apiKey}` } : {}),
      },
      body: JSON.stringify({ model: this.options.model, input: text, voice: options.voice, speed: options.speed, response_format: "wav" }),
      signal: AbortSignal.timeout(180_000),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 300);
      throw new Error(`TTS server answered ${res.status}: ${detail}`);
    }
    const raw = `${outWav}.src`;
    await fsp.writeFile(raw, Buffer.from(await res.arrayBuffer()));
    // normalize whatever came back (wav, mp3, streamed wav with bogus sizes) to a clean WAV
    await this.options.ffmpeg.toWav(raw, outWav);
    await fsp.rm(raw, { force: true });
    const info = await readWavInfo(outWav);
    return { wavPath: outWav, durationMs: info.durationMs, words: [] };
  }
}
