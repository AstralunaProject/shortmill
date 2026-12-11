import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { splitWords } from "../captions/align.js";
import type { WordTiming } from "../schema.js";
import type { Logger } from "../util/logger.js";
import { encodeWav } from "../render/wav.js";
import type { EspeakCli } from "./espeak.js";
import { isSupportedLanguage, languageOfVoice, needsEspeakCli, phonemize } from "./phonemize.js";
import { phonemeChunkSpans, wordsFromChunks } from "./timestamps.js";
import { UnknownVoiceError, type SynthesisOptions, type SynthesisResult, type TtsProvider, type VoiceInfo } from "./types.js";

const SAMPLE_RATE = 24_000;
/** Kokoro's context is 512 ids including the two pads; leave headroom. */
const MAX_PHONEMES = 480;

const LANGUAGE_NAMES: Record<string, string> = {
  a: "en-us",
  b: "en-gb",
  p: "pt-br",
  e: "es",
  f: "fr",
  i: "it",
  h: "hi",
};

/* eslint-disable @typescript-eslint/no-explicit-any */
interface Loaded {
  model: any;
  tokenizer: any;
  Tensor: any;
}

function voicesDir(): string {
  const require = createRequire(import.meta.url);
  return path.join(path.dirname(require.resolve("kokoro-js")), "..", "voices");
}

/** Every voice file kokoro-js ships whose language we can phonemize. */
export function bundledVoices(): string[] {
  try {
    return fs
      .readdirSync(voicesDir())
      .filter((f) => f.endsWith(".bin"))
      .map((f) => f.slice(0, -4))
      .filter((v) => /^[a-z]{2}_[a-z]+$/.test(v) && isSupportedLanguage(languageOfVoice(v)))
      .sort((a, b) => (a.startsWith("a") === b.startsWith("a") ? a.localeCompare(b) : a.startsWith("a") ? -1 : 1));
  } catch {
    return [];
  }
}

/** Split text into sentences that each fit in one Kokoro pass. */
export function splitForKokoro(text: string): string[] {
  const sentences = text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?…。！？])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out: string[] = [];
  const pushChunk = (s: string) => {
    const words = s.split(" ");
    // ~ 8 phonemes per word on average; split long sentences at a comma near the middle
    if (words.length <= 45) {
      out.push(s);
      return;
    }
    const mid = Math.floor(words.length / 2);
    let cut = -1;
    for (let d = 0; d < mid; d++) {
      if (/[,;:—]$/.test(words[mid + d] ?? "")) {
        cut = mid + d + 1;
        break;
      }
      if (/[,;:—]$/.test(words[mid - d] ?? "")) {
        cut = mid - d + 1;
        break;
      }
    }
    if (cut <= 0 || cut >= words.length) cut = mid;
    pushChunk(words.slice(0, cut).join(" "));
    pushChunk(words.slice(cut).join(" "));
  };
  sentences.forEach(pushChunk);
  return out;
}

export interface KokoroOptions {
  modelId: string;
  dtype: string;
  cacheDir: string;
  espeak: EspeakCli;
  logger: Logger;
}

/**
 * Kokoro-82M through transformers.js. Uses the "timestamped" ONNX export,
 * which also returns per-phoneme durations, so captions are timed from the
 * model itself and show the original text (no speech recognition pass).
 */
export class KokoroTts implements TtsProvider {
  readonly name = "kokoro";
  readonly defaultVoice = "af_heart";
  private loading?: Promise<Loaded>;
  private voiceCache = new Map<string, Float32Array>();
  private queue: Promise<unknown> = Promise.resolve();
  /** how many sentences got word timings from the model's duration output vs. a proportional guess */
  readonly stats = { modelTimed: 0, proportional: 0 };

  constructor(private readonly options: KokoroOptions) {}

  async listVoices(): Promise<VoiceInfo[]> {
    const hasEspeak = await this.options.espeak.available();
    return bundledVoices()
      .filter((v) => hasEspeak || !needsEspeakCli(languageOfVoice(v)))
      .map((id) => ({ id, language: LANGUAGE_NAMES[languageOfVoice(id)] ?? "unknown", gender: id.charAt(1) === "f" ? "female" : "male" }));
  }

  load(): Promise<Loaded> {
    this.loading ??= (async () => {
      const transformers: any = await import("@huggingface/transformers");
      transformers.env.cacheDir = this.options.cacheDir;
      const { KokoroTTS } = await import("kokoro-js");
      this.options.logger.info("loading Kokoro model (first run downloads it)", { model: this.options.modelId, dtype: this.options.dtype });
      const tts: any = await KokoroTTS.from_pretrained(this.options.modelId, { dtype: this.options.dtype as any, device: "cpu" as any });
      return { model: tts.model, tokenizer: tts.tokenizer, Tensor: transformers.Tensor };
    })();
    this.loading.catch(() => (this.loading = undefined));
    return this.loading;
  }

  private async voiceData(voice: string): Promise<Float32Array> {
    const cached = this.voiceCache.get(voice);
    if (cached) return cached;
    const buf = await fsp.readFile(path.join(voicesDir(), `${voice}.bin`));
    const data = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    this.voiceCache.set(voice, data);
    return data;
  }

  async synthesize(text: string, options: SynthesisOptions, outWav: string): Promise<SynthesisResult> {
    // onnxruntime sessions are not re-entrant; serialize synthesis calls
    const job = this.queue.then(() => this.synthesizeNow(text, options, outWav));
    this.queue = job.catch(() => {});
    return job;
  }

  private async synthesizeNow(text: string, { voice, speed }: SynthesisOptions, outWav: string): Promise<SynthesisResult> {
    const available = bundledVoices();
    const lang = languageOfVoice(voice);
    if (!available.includes(voice)) throw new UnknownVoiceError(voice, available);
    if (needsEspeakCli(lang) && !(await this.options.espeak.available())) {
      throw new Error(`Voice "${voice}" needs espeak-ng installed (apt install espeak-ng / brew install espeak-ng), or use the Docker image.`);
    }
    const { model, tokenizer, Tensor } = await this.load();
    const style = await this.voiceData(voice);
    const idCount = new Map<string, number>();
    const countIds = (ch: string) => {
      let n = idCount.get(ch);
      if (n === undefined) {
        n = (tokenizer.encode(ch, { add_special_tokens: false }) as number[]).length;
        idCount.set(ch, n);
      }
      return n;
    };

    const pieces: Float32Array[] = [];
    const words: WordTiming[] = [];
    let offsetMs = 0;
    for (const sentence of splitForKokoro(text)) {
      const phonemes = await phonemize(sentence, lang, this.options.espeak);
      if (phonemes.length > MAX_PHONEMES) {
        this.options.logger.warn("sentence is too long for one Kokoro pass and will be truncated", { length: phonemes.length });
      }
      const { input_ids } = tokenizer(phonemes, { truncation: true });
      const L: number = input_ids.dims.at(-1);
      const offset = 256 * Math.min(Math.max(L - 2, 0), 509);
      const outputs = await model({
        input_ids,
        style: new Tensor("float32", style.slice(offset, offset + 256), [1, 256]),
        speed: new Tensor("float32", [speed], [1]),
      });
      const waveform: Float32Array = outputs.waveform.data;
      const audioMs = (waveform.length / SAMPLE_RATE) * 1000;
      const durationsKey = Object.keys(outputs).find((k) => k !== "waveform" && outputs[k]?.dims?.at(-1) === L);
      const sentenceWords = splitWords(sentence);
      let timings: WordTiming[] | null = null;
      if (durationsKey) {
        const chunks = phonemeChunkSpans(phonemes, Array.from(outputs[durationsKey].data as ArrayLike<number | bigint>, Number), countIds, audioMs);
        if (chunks) {
          let perWord: number[] | undefined;
          if (chunks.length !== sentenceWords.length) {
            perWord = [];
            for (const w of sentenceWords) {
              const ps = await phonemize(w, lang, this.options.espeak);
              perWord.push(ps.split(/\s+/).filter((c) => [...c].some((ch) => !/[;:,.!?¡¿—…"«»“”(){}[\]]/.test(ch))).length);
            }
          }
          timings = wordsFromChunks(sentenceWords, chunks, audioMs, perWord);
          this.stats.modelTimed += 1;
        }
      }
      if (!timings) {
        this.options.logger.debug("no duration output from the model, timing captions proportionally");
        timings = wordsFromChunks(sentenceWords, [{ startMs: 0, endMs: audioMs }], audioMs);
        this.stats.proportional += 1;
      }
      for (const w of timings) words.push({ text: w.text, startMs: Math.round(w.startMs + offsetMs), endMs: Math.round(w.endMs + offsetMs) });
      pieces.push(waveform);
      offsetMs += audioMs;
    }

    const total = new Float32Array(pieces.reduce((a, p) => a + p.length, 0));
    let at = 0;
    for (const p of pieces) {
      total.set(p, at);
      at += p.length;
    }
    await fsp.writeFile(outWav, encodeWav(total, SAMPLE_RATE));
    return { wavPath: outWav, durationMs: (total.length / SAMPLE_RATE) * 1000, words };
  }
}
