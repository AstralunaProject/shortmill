#!/usr/bin/env node
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadConfig } from "./config.js";
import { buildRuntime, type Runtime } from "./runtime.js";
import { createShortInput, formatZodError } from "./schema.js";
import { createApp } from "./server/app.js";
import { TRACKS } from "./music/tracks.js";
import { createLogger } from "./util/logger.js";
import { VERSION } from "./version.js";

const HELP = `shortmill ${VERSION} - text in, captioned short video out

Usage:
  shortmill [serve]                 start the REST + MCP server (port 3123)
  shortmill render <input.json> [-o out.mp4]
                                    render one video without a server
  shortmill doctor                  check ffmpeg, espeak-ng, keys and folders
  shortmill fetch-music             download the background music catalogue
  shortmill warmup                  download and load the voice model now
  shortmill --version | --help

Configuration is read from environment variables; see the README.`;

async function serve(rt: Runtime): Promise<void> {
  const { config, logger, creator, music, ffmpeg } = rt;
  try {
    const version = await ffmpeg.version();
    if (!(await ffmpeg.hasFilter("ass"))) logger.warn("this ffmpeg has no libass (ass filter); captions will fail", { ffmpeg: config.ffmpegPath });
    logger.info("ffmpeg found", { version });
  } catch {
    logger.error("ffmpeg not found; set FFMPEG_PATH or install ffmpeg", { ffmpeg: config.ffmpegPath });
  }
  if (!config.pexelsApiKey) {
    logger.warn(
      config.localVideosDir
        ? "PEXELS_API_KEY is not set; scenes without their own video use clips from LOCAL_VIDEOS_DIR"
        : "PEXELS_API_KEY is not set; scenes without their own video get a plain background",
    );
  }
  await creator.init();
  const app = createApp({ config, creator, music, logger });
  const server = app.listen(config.port, config.host, () => {
    logger.info(`shortmill ${VERSION} listening`, { url: `http://localhost:${config.port}`, mcp: `/mcp (streamable HTTP), /mcp/sse (SSE)` });
  });
  const stop = async (signal: string) => {
    logger.info("shutting down", { signal });
    server.close();
    await creator.shutdown();
    process.exit(0);
  };
  process.on("SIGINT", () => void stop("SIGINT"));
  process.on("SIGTERM", () => void stop("SIGTERM"));
}

async function render(rt: Runtime, file: string | undefined, output: string | undefined): Promise<number> {
  if (!file) {
    console.error("usage: shortmill render <input.json> [-o out.mp4]");
    return 2;
  }
  const raw = JSON.parse(await fsp.readFile(file, "utf8"));
  const parsed = createShortInput.safeParse(raw);
  if (!parsed.success) {
    const { message, missingFields } = formatZodError(parsed.error);
    console.error(message);
    for (const [k, v] of Object.entries(missingFields)) console.error(`  ${k}: ${v}`);
    return 2;
  }
  const { creator } = rt;
  await creator.init();
  const id = await creator.enqueue(parsed.data);
  let last = "";
  const timer = setInterval(() => {
    const v = creator.get(id);
    const line = `${v?.stage ?? ""} ${Math.round((v?.progress ?? 0) * 100)}%`;
    if (line !== last && process.stderr.isTTY) process.stderr.write(`\r${line.padEnd(40)}`);
    last = line;
  }, 300);
  await creator.idle();
  clearInterval(timer);
  if (process.stderr.isTTY) process.stderr.write("\n");
  const result = creator.get(id);
  if (result?.status !== "ready") {
    console.error(`render failed: ${result?.error ?? "unknown error"}`);
    return 1;
  }
  const target = path.resolve(output ?? `${path.basename(file, path.extname(file))}.mp4`);
  await fsp.copyFile(creator.videoPath(id), target);
  if (fs.existsSync(creator.srtPath(id))) await fsp.copyFile(creator.srtPath(id), target.replace(/\.mp4$/i, "") + ".srt");
  await creator.delete(id);
  console.log(target);
  return 0;
}

async function doctor(rt: Runtime): Promise<number> {
  const { config, ffmpeg, espeak, tts, music } = rt;
  let failures = 0;
  const line = (ok: boolean | null, label: string, detail = "") => {
    const mark = ok === null ? "-" : ok ? "ok" : "FAIL";
    if (ok === false) failures++;
    console.log(`${mark.padEnd(5)}${label}${detail ? `: ${detail}` : ""}`);
  };
  const [major] = process.versions.node.split(".").map(Number);
  line((major ?? 0) >= 20, "node", process.versions.node);
  try {
    line(true, "ffmpeg", `${await ffmpeg.version()} (${config.ffmpegPath})`);
    line(await ffmpeg.hasFilter("ass"), "ffmpeg libass (captions)");
  } catch {
    line(false, "ffmpeg", `not found at ${config.ffmpegPath}; install it or set FFMPEG_PATH`);
  }
  const hasEspeak = await espeak.available();
  line(hasEspeak ? true : null, "espeak-ng (non-English Kokoro voices)", hasEspeak ? config.espeakPath : "not installed, English voices only");
  line(true, "tts provider", tts.name);
  const voices = await tts.listVoices();
  line(voices.length > 0, "voices", `${voices.length} (${voices.slice(0, 6).map((v) => v.id).join(", ")}${voices.length > 6 ? ", ..." : ""})`);
  line(config.pexelsApiKey ? true : null, "PEXELS_API_KEY", config.pexelsApiKey ? "set" : "not set (plain or local backgrounds)");
  line(config.localVideosDir ? fs.existsSync(config.localVideosDir) : null, "LOCAL_VIDEOS_DIR", config.localVideosDir ?? "not set");
  try {
    await fsp.mkdir(config.dataDir, { recursive: true });
    await fsp.access(config.dataDir, fs.constants.W_OK);
    line(true, "data dir", config.dataDir);
  } catch {
    line(false, "data dir", `${config.dataDir} is not writable`);
  }
  let present = 0;
  for (const t of TRACKS) if (await music.isAvailable(t)) present++;
  line(present > 0 ? true : null, "music", `${present}/${TRACKS.length} tracks downloaded (missing ones download on first use)`);
  return failures > 0 ? 1 : 0;
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      output: { type: "string", short: "o" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
  if (values.help) {
    console.log(HELP);
    return 0;
  }
  if (values.version) {
    console.log(VERSION);
    return 0;
  }
  const command = positionals[0] ?? "serve";
  const config = loadConfig();
  const logger = createLogger(command === "serve" ? config.logLevel : (process.env.LOG_LEVEL ?? "warn"));
  const rt = buildRuntime(config, logger);
  switch (command) {
    case "serve":
      await serve(rt);
      return -1;
    case "render":
      return render(rt, positionals[1], values.output);
    case "doctor":
      return doctor(rt);
    case "fetch-music": {
      const result = await rt.music.fetchAll((done, total, file) => console.log(`[${done}/${total}] ${file}`));
      console.log(`${result.ok} tracks in ${config.musicDir}${result.failed.length ? `, ${result.failed.length} failed` : ""}`);
      return result.failed.length ? 1 : 0;
    }
    case "warmup": {
      const kokoro = rt.tts as { load?: () => Promise<unknown> };
      if (kokoro.load) await kokoro.load();
      console.log(`${rt.tts.name} ready`);
      return 0;
    }
    default:
      console.error(`unknown command "${command}"\n\n${HELP}`);
      return 2;
  }
}

main().then(
  (code) => {
    if (code >= 0) process.exit(code);
  },
  (error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
