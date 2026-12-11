import type { Logger } from "../util/logger.js";

export interface PexelsVideoFile {
  id: number;
  quality: string | null;
  file_type: string;
  width: number | null;
  height: number | null;
  link: string;
}

export interface PexelsVideo {
  id: number;
  width: number;
  height: number;
  duration: number;
  video_files: PexelsVideoFile[];
}

export interface FoundVideo {
  id: string;
  url: string;
  width: number;
  height: number;
  duration: number;
}

export const JOKER_TERMS = ["nature", "globe", "space", "ocean"];

export class PexelsError extends Error {}

export interface PexelsOptions {
  apiKey: string;
  logger: Logger;
  fetchImpl?: typeof fetch;
  random?: () => number;
  baseUrl?: string;
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

/**
 * Stock footage from the Pexels v1 API.
 * Differences from short-video-maker: no `size` filter (it made the API answer
 * 500, issue #57), any file at least as large as the frame is accepted and
 * cropped later, short clips are looped instead of rejected, and a failed
 * search with orientation is retried without it.
 */
export class PexelsClient {
  private readonly random: () => number;

  constructor(private readonly options: PexelsOptions) {
    this.random = options.random ?? Math.random;
  }

  private async search(query: string, orientation?: string): Promise<PexelsVideo[]> {
    const url = new URL(`${this.options.baseUrl ?? "https://api.pexels.com"}/v1/videos/search`);
    url.searchParams.set("query", query);
    url.searchParams.set("per_page", "80");
    if (orientation) url.searchParams.set("orientation", orientation);
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await (this.options.fetchImpl ?? fetch)(url, {
          headers: { Authorization: this.options.apiKey },
          signal: AbortSignal.timeout(20_000),
        });
        if (res.status === 401 || res.status === 403) throw new PexelsError("Pexels rejected the API key (PEXELS_API_KEY)");
        if (res.status === 429) throw new PexelsError("Pexels rate limit reached, try again later");
        if (!res.ok) throw new Error(`Pexels answered HTTP ${res.status}`);
        const body = (await res.json()) as { videos?: PexelsVideo[] };
        return body.videos ?? [];
      } catch (error) {
        if (error instanceof PexelsError) throw error;
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  private pick(videos: PexelsVideo[], minSeconds: number, exclude: Set<string>, width: number, height: number): FoundVideo | null {
    const wantPortrait = height > width;
    const candidates: { video: PexelsVideo; file: PexelsVideoFile; score: number }[] = [];
    for (const video of videos) {
      if (exclude.has(String(video.id))) continue;
      const files = video.video_files.filter((f) => f.file_type === "video/mp4" && f.width && f.height && f.link);
      if (files.length === 0) continue;
      // smallest file that still covers the frame, otherwise the largest one
      const covering = files
        .filter((f) => Math.max(f.width!, f.height!) >= Math.max(width, height) * 0.66)
        .sort((a, b) => a.width! * a.height! - b.width! * b.height!);
      const file = covering[0] ?? files.sort((a, b) => b.width! * b.height! - a.width! * a.height!)[0]!;
      const orientationMatches = file.height! > file.width! === wantPortrait;
      let score = 0;
      if (orientationMatches) score += 4;
      if (video.duration >= minSeconds) score += 2;
      if (covering.length > 0) score += 1;
      candidates.push({ video, file, score });
    }
    if (candidates.length === 0) return null;
    const best = Math.max(...candidates.map((c) => c.score));
    const top = candidates.filter((c) => c.score === best);
    const choice = top[Math.floor(this.random() * top.length)]!;
    return {
      id: String(choice.video.id),
      url: choice.file.link,
      width: choice.file.width!,
      height: choice.file.height!,
      duration: choice.video.duration,
    };
  }

  async findVideo(searchTerms: string[], minSeconds: number, exclude: Set<string>, orientation: "portrait" | "landscape"): Promise<FoundVideo> {
    const [width, height] = orientation === "portrait" ? [1080, 1920] : [1920, 1080];
    const terms = [...shuffle(searchTerms.map((t) => t.trim()).filter(Boolean), this.random), ...shuffle(JOKER_TERMS, this.random)];
    const errors: string[] = [];
    for (const term of terms) {
      for (const withOrientation of [true, false]) {
        try {
          const videos = await this.search(term, withOrientation ? orientation : undefined);
          const found = this.pick(videos, minSeconds, exclude, width, height);
          if (found) {
            this.options.logger.debug("pexels video found", { term, id: found.id });
            return found;
          }
        } catch (error) {
          if (error instanceof PexelsError) throw error;
          errors.push(`${term}: ${(error as Error).message}`);
        }
      }
    }
    throw new Error(`No stock video found for ${searchTerms.join(", ") || "(no search terms)"}${errors.length ? ` (${errors.slice(0, 3).join("; ")})` : ""}`);
  }
}
