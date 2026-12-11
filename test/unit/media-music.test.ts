import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { JOKER_TERMS, PexelsClient, PexelsError } from "../../src/media/pexels.js";
import { MediaRefError, pickLocal, resolveLocalRef } from "../../src/media/sources.js";
import { findTrackByFile, listMusicTags, MusicLibrary, pickTrack } from "../../src/music/library.js";
import { TRACKS } from "../../src/music/tracks.js";
import { isValidId, newId } from "../../src/util/ids.js";
import { isSafeFileName, resolveInside } from "../../src/util/paths.js";
import { silentLogger } from "../../src/util/logger.js";
import { createShortInput } from "../../src/schema.js";
import { fakeFetch, tmpDir } from "../helpers.js";

const video = (id: number, w: number, h: number, duration = 20) => ({
  id,
  duration,
  width: w,
  height: h,
  url: `https://www.pexels.com/video/${id}/`,
  video_files: [
    { file_type: "video/mp4", width: w / 4, height: h / 4, link: `https://cdn.test/${id}-small.mp4` },
    { file_type: "video/mp4", width: w, height: h, link: `https://cdn.test/${id}-full.mp4` },
  ],
});

describe("pexels", () => {
  it("never sends the size filter and prefers the right orientation", async () => {
    const urls: string[] = [];
    const client = new PexelsClient({
      apiKey: "k",
      logger: silentLogger,
      random: () => 0,
      fetchImpl: fakeFetch((url) => {
        urls.push(url);
        return Response.json({ videos: [video(1, 1920, 1080), video(2, 1080, 1920)] });
      }),
    });
    const found = await client.findVideo(["city"], 5, new Set(), "portrait");
    expect(found.id).toBe("2");
    expect(found.url).toBe("https://cdn.test/2-full.mp4");
    expect(urls[0]).toContain("query=city");
    expect(urls[0]).toContain("orientation=portrait");
    expect(urls[0]).not.toContain("size=");
  });

  it("skips excluded clips and falls back to joker terms", async () => {
    const queries: string[] = [];
    const client = new PexelsClient({
      apiKey: "k",
      logger: silentLogger,
      random: () => 0.99,
      fetchImpl: fakeFetch((url) => {
        const q = new URL(url).searchParams.get("query")!;
        queries.push(q);
        return Response.json({ videos: q === "rare" ? [video(7, 1080, 1920)] : JOKER_TERMS.includes(q) ? [video(9, 1080, 1920)] : [] });
      }),
    });
    const found = await client.findVideo(["rare"], 5, new Set(["7"]), "portrait");
    expect(found.id).toBe("9");
    expect(queries.slice(0, 2)).toEqual(["rare", "rare"]);
  });

  it("stops on a rejected API key", async () => {
    const client = new PexelsClient({ apiKey: "bad", logger: silentLogger, fetchImpl: fakeFetch(() => new Response("no", { status: 401 })) });
    await expect(client.findVideo(["x"], 1, new Set(), "portrait")).rejects.toBeInstanceOf(PexelsError);
  });
});

describe("local media", () => {
  it("keeps local references inside LOCAL_VIDEOS_DIR", () => {
    const dir = tmpDir();
    expect(resolveLocalRef("clips/a.mp4", dir)).toBe(path.join(dir, "clips", "a.mp4"));
    expect(resolveLocalRef(path.join(dir, "b.mp4"), dir)).toBe(path.join(dir, "b.mp4"));
    expect(() => resolveLocalRef("../secret.mp4", dir)).toThrow(MediaRefError);
    expect(() => resolveLocalRef("/etc/passwd", dir)).toThrow(MediaRefError);
    expect(() => resolveLocalRef("a.mp4", undefined)).toThrow(MediaRefError);
  });

  it("picks clips whose names match the search terms, then unused ones", () => {
    const files = ["/lib/ocean/waves.mp4", "/lib/city.mp4", "/lib/forest.mp4"];
    expect(pickLocal(files, ["Ocean"], new Set())).toBe("/lib/ocean/waves.mp4");
    expect(pickLocal(files, ["ocean"], new Set(["/lib/ocean/waves.mp4"]), () => 0)).toBe("/lib/city.mp4");
    expect(pickLocal([], ["x"], new Set())).toBeNull();
  });
});

describe("music", () => {
  it("ships the same 31 tracks and moods as short-video-maker", () => {
    expect(TRACKS).toHaveLength(31);
    expect(listMusicTags()).toEqual(expect.arrayContaining(["sad", "happy", "chill", "dark", "euphoric/high", "funny/quirky"]));
    expect(pickTrack("chill", () => 0).mood).toBe("chill");
    expect(findTrackByFile(TRACKS[0]!.file)).toBe(TRACKS[0]);
  });

  it("refuses a download whose checksum does not match", async () => {
    const dir = tmpDir();
    const track = TRACKS[0]!;
    const lib = new MusicLibrary({ musicDir: dir, logger: silentLogger, fetchImpl: fakeFetch(() => new Response(Buffer.alloc(track.size))) });
    expect(await lib.ensure(track)).toBeNull();
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("does not download the same track twice at once", async () => {
    let calls = 0;
    const lib = new MusicLibrary({
      musicDir: tmpDir(),
      logger: silentLogger,
      fetchImpl: fakeFetch(() => {
        calls += 1;
        return new Response("x", { status: 500 });
      }),
    });
    await Promise.all([lib.ensure(TRACKS[1]!), lib.ensure(TRACKS[1]!)]);
    expect(calls).toBe(1);
  });
});

describe("ids, paths and input", () => {
  it("makes ids that are safe in paths", () => {
    const ids = new Set(Array.from({ length: 500 }, newId));
    expect(ids.size).toBe(500);
    for (const id of ids) expect(isValidId(id)).toBe(true);
    expect(isValidId("../etc")).toBe(false);
    expect(isValidId("a/b")).toBe(false);
  });

  it("refuses paths that leave their folder", () => {
    expect(resolveInside("/data", "../x")).toBeNull();
    expect(resolveInside("/data", "a/../../x")).toBeNull();
    expect(resolveInside("/data", "a/b.mp4")).toBe(path.resolve("/data", "a", "b.mp4"));
    expect(resolveInside("/data", "..clip.mp4")).toBe(path.resolve("/data", "..clip.mp4"));
    expect(isSafeFileName("song.mp3")).toBe(true);
    expect(isSafeFileName("../song.mp3")).toBe(false);
  });

  it("accepts short-video-maker's request body as is", () => {
    const parsed = createShortInput.parse({
      scenes: [{ text: "Hello world!", searchTerms: ["river"] }],
      config: { paddingBack: 1500, music: "chill", captionPosition: "bottom", captionBackgroundColor: "blue", voice: "af_heart", orientation: "portrait", musicVolume: "high" },
    });
    expect(parsed.scenes[0]!.searchTerms).toEqual(["river"]);
    expect(createShortInput.safeParse({ scenes: [], config: {} }).success).toBe(false);
    expect(createShortInput.safeParse({ scenes: [{ text: "x" }], config: { music: "metal" } }).success).toBe(false);
  });
});
