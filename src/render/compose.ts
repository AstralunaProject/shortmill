import fsp from "node:fs/promises";
import path from "node:path";
import type { Ffmpeg } from "./ffmpeg.js";

export interface Dimensions {
  width: number;
  height: number;
}

export type Background =
  | { kind: "video"; file: string }
  | { kind: "image"; file: string }
  | { kind: "color"; color: string };

export interface SceneClip {
  background: Background;
  durationMs: number;
  /** narration WAV, relative to workDir */
  narration: string;
}

export interface MusicInput {
  /** absolute or workDir-relative path */
  file: string;
  startSec: number;
  endSec: number;
  volume: number;
}

export interface ComposeInput {
  workDir: string;
  dims: Dimensions;
  fps: number;
  scenes: SceneClip[];
  music?: MusicInput;
  /** ASS file name inside workDir, or undefined for no captions */
  ass?: string;
  /** fonts directory name inside workDir */
  fontsDir?: string;
  /** output file name inside workDir */
  output: string;
  preset?: string;
  crf?: number;
}

export interface ComposeOptions {
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

export function framesFor(durationMs: number, fps: number): number {
  return Math.max(1, Math.ceil((durationMs * fps) / 1000 - 1e-6));
}

const sec = (frames: number, fps: number) => (frames / fps).toFixed(6);

export function sceneArgs(scene: SceneClip, index: number, dims: Dimensions, fps: number, preset: string, crf: number): string[] {
  const { width: W, height: H } = dims;
  const frames = framesFor(scene.durationMs, fps);
  const out = `scene_${index}.mp4`;
  const encode = ["-an", "-c:v", "libx264", "-preset", preset, "-crf", String(crf), "-pix_fmt", "yuv420p", "-r", String(fps), "-frames:v", String(frames), out];
  const bg = scene.background;
  if (bg.kind === "video") {
    return [
      "-stream_loop", "-1", "-i", bg.file,
      "-vf", `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${fps},setsar=1,format=yuv420p`,
      ...encode,
    ];
  }
  if (bg.kind === "image") {
    const W2 = W * 2;
    const H2 = H * 2;
    const zoom = `min(1+0.12*on/${frames},1.12)`;
    return [
      "-loop", "1", "-framerate", String(fps), "-i", bg.file,
      "-vf",
      `scale=${W2}:${H2}:force_original_aspect_ratio=increase,crop=${W2}:${H2},zoompan=z='${zoom}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${W}x${H}:fps=${fps},setsar=1,format=yuv420p`,
      ...encode,
    ];
  }
  return ["-f", "lavfi", "-i", `color=c=${bg.color}:s=${W}x${H}:r=${fps}`, "-vf", "setsar=1,format=yuv420p", ...encode];
}

export function finalArgs(input: ComposeInput): { args: string[]; totalMs: number } {
  const { fps, scenes, music } = input;
  const frames = scenes.map((s) => framesFor(s.durationMs, fps));
  const totalFrames = frames.reduce((a, b) => a + b, 0);
  const totalSec = totalFrames / fps;
  const args: string[] = ["-f", "concat", "-safe", "0", "-i", "scenes.txt"];
  for (const s of scenes) args.push("-i", s.narration);
  const musicIndex = scenes.length + 1;
  if (music) args.push("-i", music.file);

  const fmt = "aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo";
  const filters: string[] = [];
  scenes.forEach((_, i) => {
    filters.push(`[${i + 1}:a]${fmt},apad,atrim=0:${sec(frames[i]!, fps)},asetpts=PTS-STARTPTS[n${i}]`);
  });
  filters.push(`${scenes.map((_, i) => `[n${i}]`).join("")}concat=n=${scenes.length}:v=0:a=1[narr]`);

  if (music) {
    const segment = Math.max(0.5, music.endSec - music.startSec);
    const chain = [`[${musicIndex}:a]${fmt}`, `atrim=start=${music.startSec}:end=${music.startSec + segment}`, "asetpts=PTS-STARTPTS"];
    if (segment < totalSec) chain.push(`aloop=loop=-1:size=${Math.ceil(segment * 48000)}`);
    const fade = Math.min(1.5, totalSec / 3);
    chain.push(`atrim=0:${totalSec.toFixed(6)}`, "asetpts=PTS-STARTPTS", `volume=${music.volume}`, `afade=t=out:st=${(totalSec - fade).toFixed(3)}:d=${fade.toFixed(3)}`);
    filters.push(`${chain.join(",")}[mus]`);
    filters.push(`[narr][mus]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]`);
  } else {
    filters.push(`[narr]anull[a]`);
  }

  if (input.ass) {
    const fonts = input.fontsDir ? `:fontsdir=${input.fontsDir}` : "";
    filters.push(`[0:v]ass=${input.ass}${fonts},format=yuv420p[v]`);
  }

  args.push("-filter_complex", filters.join(";"));
  args.push("-map", input.ass ? "[v]" : "0:v", "-map", "[a]");
  if (input.ass) {
    args.push("-c:v", "libx264", "-preset", input.preset ?? "veryfast", "-crf", String(input.crf ?? 21), "-pix_fmt", "yuv420p", "-r", String(fps));
  } else {
    args.push("-c:v", "copy");
  }
  args.push("-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-t", totalSec.toFixed(6), "-movflags", "+faststart", input.output);
  return { args, totalMs: totalSec * 1000 };
}

/**
 * Two passes: every scene is rendered to a clip of exactly the right number of
 * frames, then the clips are joined, narration and music mixed, and captions
 * burned in. ffmpeg runs inside workDir so no path ever needs escaping in a
 * filter graph (which is what breaks on Windows drive letters).
 */
export async function composeVideo(ffmpeg: Ffmpeg, input: ComposeInput, options: ComposeOptions = {}): Promise<string> {
  const preset = input.preset ?? "veryfast";
  const crf = input.crf ?? 20;
  const report = options.onProgress ?? (() => {});
  const totalScenes = input.scenes.length;

  for (let i = 0; i < totalScenes; i++) {
    const scene = input.scenes[i]!;
    await ffmpeg.run(sceneArgs(scene, i, input.dims, input.fps, preset, crf), {
      cwd: input.workDir,
      signal: options.signal,
      timeoutMs: 30 * 60_000,
      expectedMs: scene.durationMs,
      onProgress: (f) => report((0.5 * (i + f)) / totalScenes),
    });
    report((0.5 * (i + 1)) / totalScenes);
  }

  const list = input.scenes.map((_, i) => `file 'scene_${i}.mp4'`).join("\n");
  await fsp.writeFile(path.join(input.workDir, "scenes.txt"), `${list}\n`);
  const { args, totalMs } = finalArgs(input);
  await ffmpeg.run(args, {
    cwd: input.workDir,
    signal: options.signal,
    timeoutMs: 60 * 60_000,
    expectedMs: totalMs,
    onProgress: (f) => report(0.5 + 0.5 * f),
  });
  report(1);
  return path.join(input.workDir, input.output);
}
