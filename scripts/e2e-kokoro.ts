/**
 * End-to-end check with the real Kokoro model (downloads ~90 MB on first run).
 * Runs in CI, where Hugging Face is reachable. Writes everything to ./out:
 * timings, rendered videos in English and Brazilian Portuguese, and the README demo GIF.
 *
 *   npm run e2e:kokoro
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "../src/config.js";
import { splitWords } from "../src/captions/align.js";
import { WhisperAligner } from "../src/captions/whisper.js";
import { buildRuntime } from "../src/runtime.js";
import { KokoroTts } from "../src/tts/kokoro.js";
import { createShortInput, type WordTiming } from "../src/schema.js";
import { createLogger } from "../src/util/logger.js";

const out = path.resolve(process.argv[2] ?? "out");
const lib = path.join(out, "lib");
fs.mkdirSync(lib, { recursive: true });

const failures: string[] = [];
const check = (ok: boolean, message: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures.push(message);
};

const config = loadConfig({
  ...process.env,
  DATA_DIR_PATH: process.env.DATA_DIR_PATH ?? path.join(out, "data"),
  TTS_PROVIDER: "kokoro",
  LOCAL_VIDEOS_DIR: lib,
  LOG_LEVEL: process.env.LOG_LEVEL ?? "info",
});
const logger = createLogger(config.logLevel, { e2e: true });
const rt = buildRuntime(config, logger);
const kokoro = rt.tts as KokoroTts;

// Moving gradient clips stand in for stock footage when there is no PEXELS_API_KEY.
const palettes: Record<string, string[]> = {
  aurora: ["0x0b1d3a", "0x1f8a70", "0x6a2c91"],
  sunset: ["0xff6b35", "0xd7263d", "0x2e1760"],
  ocean: ["0x003049", "0x0077b6", "0x48cae4"],
  neon: ["0x10002b", "0xc77dff", "0x00f5d4"],
};
for (const [name, colors] of Object.entries(palettes)) {
  const file = path.join(lib, `${name}.mp4`);
  if (fs.existsSync(file)) continue;
  execFileSync(config.ffmpegPath, [
    "-hide_banner", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", `gradients=s=1080x1920:r=30:speed=0.012:n=3:c0=${colors[0]}:c1=${colors[1]}:c2=${colors[2]}`,
    "-t", "8", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", file,
  ]);
}

function sane(label: string, text: string, words: WordTiming[], durationMs: number) {
  const expected = splitWords(text).length;
  check(words.length === expected, `${label}: ${words.length} timed words for ${expected} written words`);
  check(words.every((w, i) => w.startMs <= w.endMs && (i === 0 || w.startMs >= words[i - 1]!.startMs)), `${label}: timings only move forward`);
  check((words[0]?.startMs ?? 1e9) < 800, `${label}: first word starts within 800 ms (${words[0]?.startMs})`);
  const last = words.at(-1)?.endMs ?? 0;
  check(last <= durationMs + 50 && last > durationMs * 0.6, `${label}: last word ends near the audio end (${last} of ${Math.round(durationMs)} ms)`);
  // proportional timing gives equal-ish durations per character; real timing does not
  const rates = words.map((w) => (w.endMs - w.startMs) / Math.max(1, w.text.length));
  const spread = Math.max(...rates) / Math.max(1, Math.min(...rates));
  check(spread > 1.5, `${label}: word timings vary like speech (spread ${spread.toFixed(2)})`);
}

const samples = [
  { label: "en", voice: "af_heart", language: "en", text: "Shortmill turns a few lines of text into a captioned short. It runs on your own machine, for free." },
  { label: "pt-BR", voice: "pf_dora", language: "pt", text: "O Shortmill transforma texto em vídeo curto com legenda. Funciona em português, no seu próprio computador." },
];

const timings: Record<string, unknown> = {};
for (const s of samples) {
  const wav = path.join(out, `tts-${s.label}.wav`);
  const t0 = Date.now();
  const res = await kokoro.synthesize(s.text, { voice: s.voice, speed: 1 }, wav);
  console.log(`${s.label}: ${Math.round(res.durationMs)} ms of audio in ${Date.now() - t0} ms`);
  timings[s.label] = res.words;
  sane(s.label, s.text, res.words, res.durationMs);
}
check(kokoro.stats.proportional === 0 && kokoro.stats.modelTimed > 0, `kokoro word timings came from the model (${JSON.stringify(kokoro.stats)})`);
fs.writeFileSync(path.join(out, "timings.json"), JSON.stringify(timings, null, 2));

if (process.env.SKIP_WHISPER !== "1") {
  const whisper = new WhisperAligner("onnx-community/whisper-base_timestamped", config.modelsDir, rt.ffmpeg, logger);
  const recognized = await whisper.transcribe(path.join(out, "tts-en.wav"), "en");
  console.log(`whisper heard: ${recognized.map((w) => w.text).join(" ")}`);
  check(recognized.length >= 12, `whisper word timestamps (${recognized.length} words)`);
}

await rt.creator.init();
const videos: { name: string; input: unknown }[] = [
  {
    name: "demo-en",
    input: {
      scenes: [
        { text: "This short was made from three lines of text.", searchTerms: ["aurora"] },
        { text: "The voice, the captions and the music are all local and free.", searchTerms: ["sunset"] },
        { text: "Send it the same request as short-video-maker. Nothing else changes.", searchTerms: ["neon"] },
      ],
      config: { voice: "af_heart", music: "chill", musicVolume: "medium", paddingBack: 1200, captionPosition: "center", captionBackgroundColor: "#7c3aed" },
    },
  },
  {
    name: "demo-pt-br",
    input: {
      scenes: [
        { text: "Este vídeo foi feito a partir de duas frases.", searchTerms: ["ocean"] },
        { text: "Voz em português, legenda palavra por palavra e trilha sonora.", searchTerms: ["aurora"] },
      ],
      config: { voice: "pf_dora", music: "hopeful", paddingBack: 1000, captionPosition: "bottom", captionBackgroundColor: "#e11d48" },
    },
  },
];

for (const v of videos) {
  const t0 = Date.now();
  const id = await rt.creator.enqueue(createShortInput.parse(v.input));
  let job = rt.creator.get(id);
  while (job?.status === "processing") {
    await new Promise((r) => setTimeout(r, 500));
    job = rt.creator.get(id);
  }
  check(job?.status === "ready", `${v.name}: rendered in ${((Date.now() - t0) / 1000).toFixed(1)} s${job?.error ? ` (${job.error})` : ""}`);
  if (job?.status !== "ready") continue;
  fs.copyFileSync(rt.creator.videoPath(id), path.join(out, `${v.name}.mp4`));
  if (fs.existsSync(rt.creator.srtPath(id))) fs.copyFileSync(rt.creator.srtPath(id), path.join(out, `${v.name}.srt`));
}

const demo = path.join(out, "demo-en.mp4");
if (fs.existsSync(demo)) {
  execFileSync(config.ffmpegPath, [
    "-hide_banner", "-loglevel", "error", "-y", "-i", demo, "-t", "9",
    "-vf", "fps=12,scale=320:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff:max_colors=128[p];[b][p]paletteuse=dither=bayer:bayer_scale=4",
    path.join(out, "demo.gif"),
  ]);
  execFileSync(config.ffmpegPath, ["-hide_banner", "-loglevel", "error", "-y", "-ss", "2.2", "-i", demo, "-frames:v", "1", "-vf", "scale=540:-1", path.join(out, "poster.png")]);
  check(fs.statSync(path.join(out, "demo.gif")).size > 10_000, "demo.gif written");
}

await rt.creator.shutdown();
if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log("\nall Kokoro checks passed");
