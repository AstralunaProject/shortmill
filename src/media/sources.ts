import fsp from "node:fs/promises";
import path from "node:path";
import { resolveInside } from "../util/paths.js";

export const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".webm", ".mkv", ".m4v", ".avi"]);
export const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif"]);

export type MediaKind = "video" | "image";

export function kindFromName(name: string): MediaKind | null {
  const ext = path.extname(name.split("?")[0] ?? "").toLowerCase();
  if (VIDEO_EXTENSIONS.has(ext)) return "video";
  if (IMAGE_EXTENSIONS.has(ext)) return "image";
  return null;
}

export function kindFromContentType(type: string | null): MediaKind | null {
  if (!type) return null;
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("image/")) return "image";
  return null;
}

export function isRemote(ref: string): boolean {
  return /^https?:\/\//i.test(ref);
}

export class MediaRefError extends Error {}

/**
 * A scene's own `video`/`image` that is not a URL must live inside
 * LOCAL_VIDEOS_DIR; anything else is refused so a request can't read
 * arbitrary files from the server.
 */
export function resolveLocalRef(ref: string, localDir: string | undefined): string {
  if (!localDir) throw new MediaRefError(`"${ref}" is not a URL and LOCAL_VIDEOS_DIR is not set`);
  const cleaned = ref.replace(/^file:\/\//i, "");
  const inside = path.isAbsolute(cleaned) ? resolveInside(localDir, path.relative(localDir, cleaned)) : resolveInside(localDir, cleaned);
  if (!inside) throw new MediaRefError(`"${ref}" is outside LOCAL_VIDEOS_DIR`);
  return inside;
}

/** All media files in the local library, recursively (bounded). */
export async function listLocalMedia(dir: string, limit = 5000): Promise<string[]> {
  const out: string[] = [];
  const walk = async (d: string, depth: number) => {
    if (depth > 4 || out.length >= limit) return;
    let entries;
    try {
      entries = await fsp.readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) await walk(full, depth + 1);
      else if (kindFromName(e.name) === "video") out.push(full);
      if (out.length >= limit) return;
    }
  };
  await walk(dir, 0);
  return out;
}

/**
 * Pick a clip from the local library: files whose name or folder contains a
 * search term win, otherwise any clip. Already used clips are avoided while
 * there are others.
 */
export function pickLocal(files: string[], searchTerms: string[], used: Set<string>, random: () => number = Math.random): string | null {
  if (files.length === 0) return null;
  const terms = searchTerms.map((t) => t.toLowerCase().trim()).filter(Boolean);
  const scored = files.map((f) => {
    const name = f.toLowerCase();
    return { f, score: terms.filter((t) => name.includes(t)).length - (used.has(f) ? 10 : 0) };
  });
  const best = Math.max(...scored.map((s) => s.score));
  const top = scored.filter((s) => s.score === best);
  return top[Math.floor(random() * top.length)]!.f;
}
