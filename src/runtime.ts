import type { Config } from "./config.js";
import { WhisperAligner } from "./captions/whisper.js";
import { ShortCreator } from "./core/creator.js";
import { PexelsClient } from "./media/pexels.js";
import { MusicLibrary } from "./music/library.js";
import { Ffmpeg } from "./render/ffmpeg.js";
import { EspeakCli } from "./tts/espeak.js";
import { KokoroTts } from "./tts/kokoro.js";
import { OpenAiTts } from "./tts/openai.js";
import { SilentTts } from "./tts/silent.js";
import type { TtsProvider } from "./tts/types.js";
import type { Logger } from "./util/logger.js";

export interface Runtime {
  config: Config;
  logger: Logger;
  ffmpeg: Ffmpeg;
  espeak: EspeakCli;
  tts: TtsProvider;
  music: MusicLibrary;
  creator: ShortCreator;
}

export function buildRuntime(config: Config, logger: Logger, overrides: { tts?: TtsProvider; fetchImpl?: typeof fetch } = {}): Runtime {
  const ffmpeg = new Ffmpeg(config.ffmpegPath);
  const espeak = new EspeakCli(config.espeakPath);
  const silent = new SilentTts();
  let tts: TtsProvider;
  if (overrides.tts) tts = overrides.tts;
  else if (config.ttsProvider === "none") tts = silent;
  else if (config.ttsProvider === "openai") {
    tts = new OpenAiTts({ ...config.openai, ffmpeg, fetchImpl: overrides.fetchImpl });
  } else {
    tts = new KokoroTts({ modelId: config.kokoroModel, dtype: config.kokoroPrecision, cacheDir: config.modelsDir, espeak, logger });
  }
  const music = new MusicLibrary({ musicDir: config.musicDir, logger, fetchImpl: overrides.fetchImpl });
  const pexels = config.pexelsApiKey ? new PexelsClient({ apiKey: config.pexelsApiKey, logger, fetchImpl: overrides.fetchImpl }) : undefined;
  const whisper =
    tts.name === "openai" && config.whisperModel !== "none" ? new WhisperAligner(config.whisperModel, config.modelsDir, ffmpeg, logger) : undefined;
  const creator = new ShortCreator({ config, logger, ffmpeg, tts, silent, music, pexels, whisper, fetchImpl: overrides.fetchImpl });
  return { config, logger, ffmpeg, espeak, tts, music, creator };
}
