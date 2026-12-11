import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { ensureDir } from "../util/fs.js";
import type { Logger } from "../util/logger.js";
import { MUSIC_SOURCE_BASE, TRACKS, type Track } from "./tracks.js";

export function listMusicTags(): string[] {
  return [...new Set(TRACKS.map((t) => t.mood))];
}

/**
 * Pick a track for a mood. Unknown or empty moods fall back to the whole
 * catalogue instead of crashing on an undefined track.
 */
export function pickTrack(mood: string | undefined, random: () => number = Math.random): Track {
  const matching = mood ? TRACKS.filter((t) => t.mood === mood) : [];
  const pool = matching.length > 0 ? matching : TRACKS;
  return pool[Math.floor(random() * pool.length) % pool.length]!;
}

export function findTrackByFile(file: string): Track | undefined {
  return TRACKS.find((t) => t.file === file);
}

async function sha256File(file: string): Promise<string> {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

async function isValidCopy(file: string, track: Track): Promise<boolean> {
  try {
    const stat = await fsp.stat(file);
    return stat.size === track.size;
  } catch {
    return false;
  }
}

export interface MusicLibraryOptions {
  musicDir: string;
  logger: Logger;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class MusicLibrary {
  private inflight = new Map<string, Promise<string | null>>();

  constructor(private readonly options: MusicLibraryOptions) {}

  get dir(): string {
    return this.options.musicDir;
  }

  localPath(track: Track): string {
    return path.join(this.options.musicDir, track.file);
  }

  async isAvailable(track: Track): Promise<boolean> {
    return isValidCopy(this.localPath(track), track);
  }

  /**
   * Make sure a track is on disk. Returns its path, or null when it could not
   * be downloaded; the caller renders without music rather than failing.
   */
  ensure(track: Track): Promise<string | null> {
    const existing = this.inflight.get(track.file);
    if (existing) return existing;
    const job = this.download(track).finally(() => this.inflight.delete(track.file));
    this.inflight.set(track.file, job);
    return job;
  }

  private async download(track: Track): Promise<string | null> {
    const target = this.localPath(track);
    if (await isValidCopy(target, track)) return target;
    const { logger } = this.options;
    const url = `${this.options.baseUrl ?? MUSIC_SOURCE_BASE}${encodeURIComponent(track.file)}`;
    const tmp = `${target}.${process.pid}.download`;
    try {
      await ensureDir(this.options.musicDir);
      const res = await (this.options.fetchImpl ?? fetch)(url, {
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 90_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = Buffer.from(await res.arrayBuffer());
      await fsp.writeFile(tmp, body);
      const digest = await sha256File(tmp);
      if (digest !== track.sha256) throw new Error(`checksum mismatch for ${track.file}`);
      await fsp.rename(tmp, target);
      logger.info("music track downloaded", { file: track.file });
      return target;
    } catch (error) {
      await fsp.rm(tmp, { force: true }).catch(() => {});
      logger.warn("could not download music track, rendering without music", { file: track.file, error });
      return null;
    }
  }

  async fetchAll(onProgress?: (done: number, total: number, file: string) => void): Promise<{ ok: number; failed: string[] }> {
    let ok = 0;
    const failed: string[] = [];
    let done = 0;
    for (const track of TRACKS) {
      const result = await this.ensure(track);
      done += 1;
      if (result) ok += 1;
      else failed.push(track.file);
      onProgress?.(done, TRACKS.length, track.file);
    }
    return { ok, failed };
  }
}
