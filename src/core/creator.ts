import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { alignToReference, distributeByWeight, splitWords } from "../captions/align.js";
import { buildAss, defaultAssStyle, type CaptionPosition } from "../captions/ass.js";
import { createCaptionPages } from "../captions/pages.js";
import { buildSrt } from "../captions/srt.js";
import type { WhisperAligner } from "../captions/whisper.js";
import type { Config } from "../config.js";
import { downloadTo } from "../media/download.js";
import type { PexelsClient } from "../media/pexels.js";
import { isRemote, kindFromContentType, kindFromName, listLocalMedia, pickLocal, resolveLocalRef, type MediaKind } from "../media/sources.js";
import { listMusicTags, pickTrack, type MusicLibrary } from "../music/library.js";
import { composeVideo, framesFor, type Background, type SceneClip } from "../render/compose.js";
import type { Ffmpeg } from "../render/ffmpeg.js";
import { silentWav } from "../render/wav.js";
import type { CreateShortInput, VideoStatus, WordTiming } from "../schema.js";
import { languageOfVoice } from "../tts/phonemize.js";
import type { SilentTts } from "../tts/silent.js";
import { UnknownVoiceError, type TtsProvider, type VoiceInfo } from "../tts/types.js";
import { ensureDir, removeQuietly } from "../util/fs.js";
import { isValidId, newId } from "../util/ids.js";
import type { Logger } from "../util/logger.js";
import { fontsDir } from "../util/paths.js";
import { JobStore, type Job } from "./jobs.js";

export const FPS = 30;
const MUSIC_VOLUME: Record<string, number> = { muted: 0, low: 0.2, medium: 0.45, high: 0.7 };
const FALLBACK_BACKGROUND = "0x16181d";

export class InputError extends Error {
  constructor(
    message: string,
    readonly missingFields: Record<string, string> = {},
  ) {
    super(message);
    this.name = "InputError";
  }
}

export interface CreatorDeps {
  config: Config;
  logger: Logger;
  ffmpeg: Ffmpeg;
  tts: TtsProvider;
  silent: SilentTts;
  music: MusicLibrary;
  pexels?: PexelsClient;
  whisper?: WhisperAligner;
  random?: () => number;
  fetchImpl?: typeof fetch;
}

export interface VideoSummary {
  id: string;
  status: VideoStatus;
  progress?: number;
  stage?: string;
  error?: string;
  createdAt?: string;
  durationMs?: number;
}

export class ShortCreator {
  readonly jobs: JobStore;
  private queue: string[] = [];
  private running = new Map<string, AbortController>();
  private idleWaiters: (() => void)[] = [];
  private voicesCache?: Promise<VoiceInfo[]>;

  constructor(private readonly deps: CreatorDeps) {
    this.jobs = new JobStore(deps.config.jobsFile, deps.logger);
  }

  get config(): Config {
    return this.deps.config;
  }

  async init(): Promise<void> {
    const { config } = this.deps;
    await Promise.all([config.dataDir, config.videosDir, config.tempDir].map(ensureDir));
    for (const job of this.jobs.load()) {
      if (job.status === "processing") {
        this.deps.logger.info("resuming a render that was interrupted by a restart", { id: job.id });
        this.jobs.update(job.id, { progress: 0, stage: "queued" });
        this.queue.push(job.id);
      }
    }
    this.pump();
  }

  listVoices(): Promise<VoiceInfo[]> {
    this.voicesCache ??= this.deps.tts.listVoices().then((voices) =>
      this.deps.tts.name === "none" ? voices : [...voices, { id: "none", language: "any" }],
    );
    return this.voicesCache;
  }

  listMusicTags(): string[] {
    return listMusicTags();
  }

  /** Checks that need the server's state (zod already checked the shape). */
  async validate(input: CreateShortInput): Promise<void> {
    const voice = input.config.voice;
    if (voice && voice !== "none" && this.deps.tts.name !== "none") {
      const voices = await this.listVoices();
      if (!voices.some((v) => v.id === voice)) {
        throw new InputError(new UnknownVoiceError(voice, voices.map((v) => v.id)).message, { "config.voice": `Unknown voice "${voice}"` });
      }
    }
    input.scenes.forEach((scene, i) => {
      if (!scene.text.trim() && !scene.durationMs) {
        throw new InputError(`Scene ${i} has no text; give it a durationMs`, { [`scenes.${i}.durationMs`]: "Required when text is empty" });
      }
      for (const ref of [scene.video, scene.image]) {
        if (!ref) continue;
        if (isRemote(ref)) {
          if (!this.config.allowRemoteMedia) throw new InputError(`Scene ${i}: remote media is disabled on this server`);
        } else {
          try {
            resolveLocalRef(ref, this.config.localVideosDir);
          } catch (error) {
            throw new InputError(`Scene ${i}: ${(error as Error).message}`, { [`scenes.${i}`]: (error as Error).message });
          }
        }
      }
    });
  }

  async enqueue(input: CreateShortInput): Promise<string> {
    await this.validate(input);
    const id = newId();
    const now = new Date().toISOString();
    this.jobs.upsert({ id, status: "processing", createdAt: now, updatedAt: now, progress: 0, stage: "queued", input });
    await this.jobs.flush();
    this.queue.push(id);
    this.pump();
    return id;
  }

  videoPath(id: string): string {
    return path.join(this.config.videosDir, `${id}.mp4`);
  }

  srtPath(id: string): string {
    return path.join(this.config.videosDir, `${id}.srt`);
  }

  /** Status of a job, or of an mp4 left by an earlier install in the same data dir. */
  get(id: string): VideoSummary | undefined {
    if (!isValidId(id)) return undefined;
    const job = this.jobs.get(id);
    if (job) return this.summary(job);
    if (fs.existsSync(this.videoPath(id))) return { id, status: "ready" };
    return undefined;
  }

  list(): VideoSummary[] {
    const out = this.jobs.all().map((j) => this.summary(j));
    const known = new Set(out.map((v) => v.id));
    try {
      for (const file of fs.readdirSync(this.config.videosDir)) {
        const id = file.endsWith(".mp4") ? file.slice(0, -4) : "";
        if (isValidId(id) && !known.has(id)) out.push({ id, status: "ready" });
      }
    } catch {
      // videos dir missing
    }
    return out;
  }

  async delete(id: string): Promise<boolean> {
    if (!isValidId(id)) return false;
    const controller = this.running.get(id);
    if (controller) controller.abort();
    this.queue = this.queue.filter((q) => q !== id);
    const existed = this.jobs.delete(id) || fs.existsSync(this.videoPath(id));
    await Promise.all([fsp.rm(this.videoPath(id), { force: true }), fsp.rm(this.srtPath(id), { force: true })]);
    return existed;
  }

  /** Resolves when nothing is queued or rendering (used by tests and shutdown). */
  idle(): Promise<void> {
    if (this.queue.length === 0 && this.running.size === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  async shutdown(): Promise<void> {
    for (const c of this.running.values()) c.abort();
    await this.jobs.flush();
  }

  private summary(job: Job): VideoSummary {
    return {
      id: job.id,
      status: job.status,
      progress: Math.round(job.progress * 100) / 100,
      stage: job.stage,
      error: job.error,
      createdAt: job.createdAt,
      durationMs: job.durationMs,
    };
  }

  private pump(): void {
    while (this.running.size < this.config.concurrency && this.queue.length > 0) {
      const id = this.queue.shift()!;
      const job = this.jobs.get(id);
      if (!job) continue;
      const controller = new AbortController();
      this.running.set(id, controller);
      void this.process(job, controller.signal).finally(() => {
        this.running.delete(id);
        this.pump();
        if (this.queue.length === 0 && this.running.size === 0) {
          const waiters = this.idleWaiters.splice(0);
          waiters.forEach((w) => w());
        }
      });
    }
  }

  private async process(job: Job, signal: AbortSignal): Promise<void> {
    const { logger } = this.deps;
    const workDir = path.join(this.config.tempDir, job.id);
    const log = logger.child({ videoId: job.id });
    try {
      await removeQuietly(workDir);
      await ensureDir(workDir);
      const durationMs = await this.render(job, workDir, signal);
      if (!this.jobs.get(job.id)) return; // deleted while rendering
      this.jobs.update(job.id, { status: "ready", progress: 1, stage: "done", durationMs, error: undefined }, true);
      log.info("video ready", { durationMs });
    } catch (error) {
      if (!this.jobs.get(job.id)) return;
      const message = signal.aborted ? "Render was cancelled" : (error as Error).message;
      log.error("render failed", { error });
      this.jobs.update(job.id, { status: "failed", stage: "failed", error: message }, true);
    } finally {
      if (!this.config.devMode) await removeQuietly(workDir);
    }
  }

  private setStage(id: string, stage: string, progress: number): void {
    this.jobs.update(id, { stage, progress: Math.max(0, Math.min(0.99, progress)) });
  }

  private async timeWords(text: string, wavFile: string, durationMs: number, language: string | undefined, workDir: string): Promise<WordTiming[]> {
    const words = splitWords(text);
    if (this.deps.whisper) {
      try {
        const recognized = await this.deps.whisper.transcribe(wavFile, language);
        if (recognized.length > 0) return alignToReference(words, recognized, durationMs);
      } catch (error) {
        this.deps.logger.warn("whisper timing failed, falling back to silence detection", { error });
      }
    }
    const spans = await this.deps.ffmpeg.speechSpans(path.basename(wavFile), durationMs, workDir).catch(() => []);
    return distributeByWeight(words, spans, durationMs);
  }

  private async render(job: Job, workDir: string, signal: AbortSignal): Promise<number> {
    const { config, scenes } = job.input;
    const { deps } = this;
    const portrait = config.orientation !== "landscape";
    const dims = portrait ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
    const silentRequested = config.voice === "none" || deps.tts.name === "none";
    const provider = silentRequested ? deps.silent : deps.tts;
    const voice = silentRequested ? "none" : (config.voice ?? deps.tts.defaultVoice);
    const speed = config.speed ?? 1;
    const language = deps.tts.name === "kokoro" && !silentRequested ? kokoroLanguage(voice) : undefined;

    // 1. narration and word timings
    const clips: SceneClip[] = [];
    const allWords: WordTiming[] = [];
    let cursorMs = 0;
    for (let i = 0; i < scenes.length; i++) {
      if (signal.aborted) throw new Error("cancelled");
      const scene = scenes[i]!;
      this.setStage(job.id, `speech ${i + 1}/${scenes.length}`, 0.02 + (0.38 * i) / scenes.length);
      const text = scene.text.trim();
      const narration = `narration_${i}.wav`;
      const wavPath = path.join(workDir, narration);
      let speechMs = 0;
      let words: WordTiming[] = [];
      if (text) {
        const result = await provider.synthesize(text, { voice, speed }, wavPath);
        speechMs = result.durationMs;
        words = result.words.length > 0 ? result.words : await this.timeWords(text, wavPath, speechMs, language, workDir);
      } else {
        await fsp.writeFile(wavPath, silentWav(scene.durationMs ?? 1000));
      }
      let sceneMs = Math.max(speechMs, scene.durationMs ?? 0);
      if (i === scenes.length - 1 && config.paddingBack) sceneMs += config.paddingBack;
      sceneMs = (framesFor(Math.max(sceneMs, 200), FPS) * 1000) / FPS;
      for (const w of words) allWords.push({ text: w.text, startMs: w.startMs + cursorMs, endMs: w.endMs + cursorMs });
      clips.push({ background: { kind: "color", color: FALLBACK_BACKGROUND }, durationMs: sceneMs, narration });
      cursorMs += sceneMs;
    }

    // 2. backgrounds
    const used = new Set<string>();
    let localFiles: string[] | undefined;
    const localLibrary = async () => (localFiles ??= this.config.localVideosDir ? await listLocalMedia(this.config.localVideosDir) : []);
    for (let i = 0; i < scenes.length; i++) {
      if (signal.aborted) throw new Error("cancelled");
      const scene = scenes[i]!;
      this.setStage(job.id, `footage ${i + 1}/${scenes.length}`, 0.4 + (0.1 * i) / scenes.length);
      clips[i]!.background = await this.resolveBackground(i, scene, clips[i]!.durationMs, portrait ? "portrait" : "landscape", used, localLibrary, workDir, signal);
    }

    // 3. music
    let music: { file: string; startSec: number; endSec: number; volume: number } | undefined;
    const volume = MUSIC_VOLUME[config.musicVolume ?? "high"] ?? 0.7;
    if (volume > 0) {
      this.setStage(job.id, "music", 0.5);
      const track = pickTrack(config.music, deps.random);
      const file = await deps.music.ensure(track);
      if (file) music = { file, startSec: track.start, endSec: track.end, volume };
    }

    // 4. captions
    let ass: string | undefined;
    if (config.captions !== false && allWords.length > 0) {
      const pages = createCaptionPages(allWords, { lineMaxLength: portrait ? 20 : 30, lineCount: 1, maxDistanceMs: 1000 });
      const style = {
        ...defaultAssStyle(dims.width, dims.height, (config.captionPosition ?? "center") as CaptionPosition),
        highlightColor: config.captionBackgroundColor,
        textColor: config.captionTextColor,
      };
      await fsp.writeFile(path.join(workDir, "captions.ass"), buildAss(pages, style));
      await fsp.writeFile(path.join(workDir, "captions.srt"), buildSrt(pages));
      await fsp.cp(fontsDir, path.join(workDir, "fonts"), { recursive: true });
      ass = "captions.ass";
    }

    // 5. compose
    this.setStage(job.id, "rendering", 0.5);
    const output = await composeVideo(
      deps.ffmpeg,
      { workDir, dims, fps: FPS, scenes: clips, music, ass, fontsDir: ass ? "fonts" : undefined, output: "final.mp4" },
      { signal, onProgress: (f) => this.setStage(job.id, "rendering", 0.5 + 0.49 * f) },
    );
    if (signal.aborted) throw new Error("cancelled");
    await moveFile(output, this.videoPath(job.id));
    if (ass) await moveFile(path.join(workDir, "captions.srt"), this.srtPath(job.id));
    return Math.round(cursorMs);
  }

  private async resolveBackground(
    index: number,
    scene: CreateShortInput["scenes"][number],
    durationMs: number,
    orientation: "portrait" | "landscape",
    used: Set<string>,
    localLibrary: () => Promise<string[]>,
    workDir: string,
    signal: AbortSignal,
  ): Promise<Background> {
    const ref = scene.image ?? scene.video;
    if (ref) {
      let kind: MediaKind = scene.image ? "image" : (kindFromName(ref) ?? "video");
      if (isRemote(ref)) {
        const ext = path.extname(new URL(ref).pathname).toLowerCase().slice(0, 6) || (kind === "image" ? ".img" : ".mp4");
        const file = `background_${index}${ext}`;
        const { contentType } = await downloadTo(ref, path.join(workDir, file), { signal, fetchImpl: this.deps.fetchImpl });
        kind = kindFromContentType(contentType) ?? kind;
        return { kind, file };
      }
      return { kind, file: resolveLocalRef(ref, this.config.localVideosDir) };
    }

    const { pexels } = this.deps;
    let pexelsError: Error | undefined;
    if (pexels) {
      try {
        const found = await pexels.findVideo(scene.searchTerms, durationMs / 1000, used, orientation);
        used.add(found.id);
        const file = `background_${index}.mp4`;
        await downloadTo(found.url, path.join(workDir, file), { signal, fetchImpl: this.deps.fetchImpl });
        return { kind: "video", file };
      } catch (error) {
        pexelsError = error as Error;
        this.deps.logger.warn("stock video search failed", { error: pexelsError.message });
      }
    }
    const local = pickLocal(await localLibrary(), scene.searchTerms, used, this.deps.random);
    if (local) {
      used.add(local);
      return { kind: "video", file: local };
    }
    if (pexelsError) throw pexelsError;
    return { kind: "color", color: FALLBACK_BACKGROUND };
  }
}

function kokoroLanguage(voice: string): string | undefined {
  const map: Record<string, string> = { a: "en", b: "en", p: "pt", e: "es", f: "fr", i: "it", h: "hi" };
  return map[languageOfVoice(voice)];
}

async function moveFile(from: string, to: string): Promise<void> {
  await ensureDir(path.dirname(to));
  try {
    await fsp.rename(from, to);
  } catch {
    await fsp.copyFile(from, to);
    await fsp.rm(from, { force: true });
  }
}
