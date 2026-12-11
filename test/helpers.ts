import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { loadConfig, type Config } from "../src/config.js";

export function tmpDir(prefix = "shortmill-test-"): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function testConfig(dataDir: string, env: Record<string, string> = {}): Config {
  return loadConfig({ DATA_DIR_PATH: dataDir, TTS_PROVIDER: "none", LOG_LEVEL: "silent", ...env } as NodeJS.ProcessEnv);
}

/** Small synthetic clip made by ffmpeg itself, so tests need no fixtures from the network. */
export function makeClip(ffmpeg: string, file: string, opts: { seconds?: number; size?: string } = {}): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  execFileSync(ffmpeg, [
    "-hide_banner", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", `testsrc2=s=${opts.size ?? "640x360"}:r=25`,
    "-t", String(opts.seconds ?? 1.5), "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "ultrafast", file,
  ]);
  return file;
}

export function makeImage(ffmpeg: string, file: string): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  execFileSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=800x600", "-frames:v", "1", file]);
  return file;
}

/** fetch that never reaches the network: 404 for everything unless a handler answers. */
export function fakeFetch(handler?: (url: string, init?: RequestInit) => Response | undefined): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    return handler?.(url, init) ?? new Response("not found", { status: 404 });
  }) as typeof fetch;
}

export async function waitFor<T>(fn: () => T | undefined | Promise<T | undefined>, timeoutMs = 60_000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (value !== undefined) return value;
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 100));
  }
}
