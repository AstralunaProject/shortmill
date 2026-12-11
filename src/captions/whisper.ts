import fsp from "node:fs/promises";
import type { Ffmpeg } from "../render/ffmpeg.js";
import { parseWavHeader } from "../render/wav.js";
import type { WordTiming } from "../schema.js";
import type { Logger } from "../util/logger.js";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Word timestamps from a Whisper model running in transformers.js (ONNX, no
 * compiler needed). Only used for audio that did not come from Kokoro.
 */
export class WhisperAligner {
  private loading?: Promise<any>;

  constructor(
    private readonly model: string,
    private readonly cacheDir: string,
    private readonly ffmpeg: Ffmpeg,
    private readonly logger: Logger,
  ) {}

  private load(): Promise<any> {
    this.loading ??= (async () => {
      const transformers: any = await import("@huggingface/transformers");
      transformers.env.cacheDir = this.cacheDir;
      this.logger.info("loading whisper model (first run downloads it)", { model: this.model });
      return transformers.pipeline("automatic-speech-recognition", this.model, { dtype: "q8", device: "cpu" });
    })();
    this.loading.catch(() => (this.loading = undefined));
    return this.loading;
  }

  async transcribe(wavFile: string, language?: string): Promise<WordTiming[]> {
    const asr = await this.load();
    const pcm16k = `${wavFile}.16k.wav`;
    await this.ffmpeg.run(["-i", wavFile, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", pcm16k], { timeoutMs: 120_000 });
    const buf = await fsp.readFile(pcm16k);
    await fsp.rm(pcm16k, { force: true });
    const info = parseWavHeader(buf);
    const dataStart = buf.length - info.dataBytes;
    const samples = new Float32Array(info.dataBytes / 2);
    for (let i = 0; i < samples.length; i++) samples[i] = buf.readInt16LE(dataStart + i * 2) / 32768;
    const isEnglishOnly = /\.en(_|$)/.test(this.model);
    const output = await asr(samples, {
      return_timestamps: "word",
      chunk_length_s: 30,
      ...(language && !isEnglishOnly ? { language, task: "transcribe" } : {}),
    });
    const chunks: { text: string; timestamp: [number, number | null] }[] = output.chunks ?? [];
    return chunks
      .filter((c) => c.text.trim())
      .map((c) => {
        const start = c.timestamp[0] ?? 0;
        const end = c.timestamp[1] ?? start + 0.3;
        return { text: c.text.trim(), startMs: Math.round(start * 1000), endMs: Math.round(end * 1000) };
      });
  }
}
