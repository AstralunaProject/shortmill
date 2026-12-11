import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import fs from "node:fs";

export type TtsProviderName = "kokoro" | "openai" | "none";
export type KokoroPrecision = "fp32" | "fp16" | "q8" | "q4" | "q4f16";

export interface Config {
  port: number;
  host: string;
  logLevel: string;
  dataDir: string;
  videosDir: string;
  tempDir: string;
  modelsDir: string;
  musicDir: string;
  jobsFile: string;
  pexelsApiKey?: string;
  apiKey?: string;
  concurrency: number;
  ttsProvider: TtsProviderName;
  kokoroModel: string;
  kokoroPrecision: KokoroPrecision;
  /** transformers.js whisper model used to time captions for non-Kokoro audio. "none" disables it. */
  whisperModel: string;
  openai: { baseUrl: string; apiKey?: string; model: string; voices: string[] };
  localVideosDir?: string;
  ffmpegPath: string;
  espeakPath: string;
  runningInDocker: boolean;
  devMode: boolean;
  /** Where background clips may be downloaded from when a scene passes a URL. */
  allowRemoteMedia: boolean;
}

const KOKORO_PRECISIONS: KokoroPrecision[] = ["fp32", "fp16", "q8", "q4", "q4f16"];

/** short-video-maker used whisper.cpp names ("medium.en"); map them to ONNX timestamped models. */
export function resolveWhisperModel(name: string | undefined): string {
  const value = (name ?? "").trim();
  if (!value) return "onnx-community/whisper-base_timestamped";
  if (value === "none" || value === "off") return "none";
  if (value.includes("/")) return value;
  const map: Record<string, string> = {
    tiny: "onnx-community/whisper-tiny_timestamped",
    "tiny.en": "onnx-community/whisper-tiny.en_timestamped",
    base: "onnx-community/whisper-base_timestamped",
    "base.en": "onnx-community/whisper-base.en_timestamped",
    small: "onnx-community/whisper-small_timestamped",
    "small.en": "onnx-community/whisper-small.en_timestamped",
    medium: "onnx-community/whisper-medium_timestamped",
    "medium.en": "onnx-community/whisper-medium.en_timestamped",
  };
  return map[value] ?? "onnx-community/whisper-base_timestamped";
}

function findFfmpeg(env: NodeJS.ProcessEnv): string {
  if (env.FFMPEG_PATH) return env.FFMPEG_PATH;
  try {
    const require = createRequire(import.meta.url);
    const staticPath = require("ffmpeg-static") as string | null;
    if (staticPath && fs.existsSync(staticPath)) return staticPath;
  } catch {
    // optional dependency not installed
  }
  return "ffmpeg";
}

function int(value: string | undefined, fallback: number): number {
  const n = value === undefined ? NaN : Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const dataDir = path.resolve(env.DATA_DIR_PATH || path.join(os.homedir(), ".shortmill"));
  const provider = (env.TTS_PROVIDER || "kokoro").toLowerCase();
  const ttsProvider: TtsProviderName = provider === "openai" || provider === "none" ? provider : "kokoro";
  const precision = (env.KOKORO_MODEL_PRECISION || "q8") as KokoroPrecision;

  return {
    port: int(env.PORT, 3123),
    host: env.HOST || "0.0.0.0",
    logLevel: env.LOG_LEVEL || "info",
    dataDir,
    videosDir: path.join(dataDir, "videos"),
    tempDir: path.join(dataDir, "temp"),
    modelsDir: path.resolve(env.MODELS_DIR || path.join(dataDir, "models")),
    musicDir: path.resolve(env.MUSIC_DIR || path.join(dataDir, "music")),
    jobsFile: path.join(dataDir, "jobs.json"),
    pexelsApiKey: env.PEXELS_API_KEY || undefined,
    apiKey: env.API_KEY || undefined,
    concurrency: int(env.CONCURRENCY, 1),
    ttsProvider,
    kokoroModel: env.KOKORO_MODEL || "onnx-community/Kokoro-82M-v1.0-ONNX-timestamped",
    kokoroPrecision: KOKORO_PRECISIONS.includes(precision) ? precision : "q8",
    whisperModel: resolveWhisperModel(env.WHISPER_MODEL),
    openai: {
      baseUrl: (env.OPENAI_TTS_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, ""),
      apiKey: env.OPENAI_TTS_API_KEY || env.OPENAI_API_KEY || undefined,
      model: env.OPENAI_TTS_MODEL || "gpt-4o-mini-tts",
      voices: (env.OPENAI_TTS_VOICES || "alloy,ash,ballad,coral,echo,fable,nova,onyx,sage,shimmer,verse")
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean),
    },
    localVideosDir: env.LOCAL_VIDEOS_DIR ? path.resolve(env.LOCAL_VIDEOS_DIR) : undefined,
    ffmpegPath: findFfmpeg(env),
    espeakPath: env.ESPEAK_PATH || "espeak-ng",
    runningInDocker: env.DOCKER === "true",
    devMode: env.DEV === "true",
    allowRemoteMedia: env.ALLOW_REMOTE_MEDIA !== "false",
  };
}
