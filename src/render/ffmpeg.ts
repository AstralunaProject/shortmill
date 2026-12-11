import { run, type RunOptions } from "../util/proc.js";
import type { Span } from "../captions/align.js";

export interface FfmpegRunOptions extends Pick<RunOptions, "cwd" | "signal" | "timeoutMs"> {
  /** total expected output duration, used to turn time= into a 0..1 fraction */
  expectedMs?: number;
  onProgress?: (fraction: number) => void;
}

const TIME_RE = /time=\s*(\d+):(\d+):(\d+(?:\.\d+)?)/g;
const DURATION_RE = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/;

function hmsToMs(h: string, m: string, s: string): number {
  return (Number(h) * 3600 + Number(m) * 60 + Number(s)) * 1000;
}

export class Ffmpeg {
  constructor(readonly binary: string) {}

  async run(args: string[], options: FfmpegRunOptions = {}): Promise<string> {
    const { expectedMs, onProgress } = options;
    const result = await run(this.binary, ["-hide_banner", "-nostdin", "-y", ...args], {
      cwd: options.cwd,
      signal: options.signal,
      timeoutMs: options.timeoutMs,
      onStderr:
        expectedMs && onProgress
          ? (chunk) => {
              let last: RegExpExecArray | null = null;
              for (const m of chunk.matchAll(TIME_RE)) last = m as RegExpExecArray;
              if (last) onProgress(Math.min(1, hmsToMs(last[1]!, last[2]!, last[3]!) / expectedMs));
            }
          : undefined,
    });
    return result.stderr;
  }

  async version(): Promise<string> {
    const { stdout } = await run(this.binary, ["-hide_banner", "-version"], { timeoutMs: 20_000 });
    return stdout.split("\n")[0] ?? "";
  }

  async hasFilter(name: string): Promise<boolean> {
    const { stdout } = await run(this.binary, ["-hide_banner", "-filters"], { timeoutMs: 20_000 });
    return new RegExp(`\\s${name}\\s`).test(stdout);
  }

  /** Media duration in ms, read from ffmpeg's own banner (no ffprobe needed). */
  async durationMs(file: string, cwd?: string): Promise<number | null> {
    try {
      await run(this.binary, ["-hide_banner", "-nostdin", "-i", file], { cwd, timeoutMs: 30_000 });
    } catch (error) {
      const stderr = (error as { stderr?: string }).stderr ?? "";
      const m = DURATION_RE.exec(stderr);
      if (m) return hmsToMs(m[1]!, m[2]!, m[3]!);
    }
    return null;
  }

  /** Convert any audio to 24 kHz mono 16-bit WAV. */
  async toWav(input: string, output: string, cwd?: string): Promise<void> {
    await this.run(["-i", input, "-vn", "-ac", "1", "-ar", "24000", "-c:a", "pcm_s16le", output], { cwd, timeoutMs: 120_000 });
  }

  /** Spans of speech (the complement of silencedetect's silences). */
  async speechSpans(file: string, totalMs: number, cwd?: string): Promise<Span[]> {
    const stderr = await this.run(["-i", file, "-af", "silencedetect=noise=-35dB:d=0.18", "-f", "null", "-"], { cwd, timeoutMs: 120_000 });
    const silences: Span[] = [];
    let start: number | null = null;
    for (const line of stderr.split("\n")) {
      const s = /silence_start:\s*(-?[\d.]+)/.exec(line);
      if (s) start = Math.max(0, Number(s[1]) * 1000);
      const e = /silence_end:\s*([\d.]+)/.exec(line);
      if (e && start !== null) {
        silences.push({ startMs: start, endMs: Number(e[1]) * 1000 });
        start = null;
      }
    }
    if (start !== null) silences.push({ startMs: start, endMs: totalMs });
    const spans: Span[] = [];
    let cursor = 0;
    for (const sil of silences) {
      if (sil.startMs > cursor) spans.push({ startMs: cursor, endMs: sil.startMs });
      cursor = Math.max(cursor, sil.endMs);
    }
    if (cursor < totalMs) spans.push({ startMs: cursor, endMs: totalMs });
    return spans;
  }
}
