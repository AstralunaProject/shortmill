import fs from "node:fs";
import express, { type Request, type Response } from "express";
import { InputError, type ShortCreator } from "../core/creator.js";
import { findTrackByFile, type MusicLibrary } from "../music/library.js";
import { createShortInput, formatZodError } from "../schema.js";
import { isValidId } from "../util/ids.js";
import type { Logger } from "../util/logger.js";

/**
 * REST API. Paths, verbs and response shapes match short-video-maker
 * (POST /api/short-video -> 201 { videoId }, GET .../status -> { status }),
 * with extra fields added where it helps (progress, error).
 */
export function restRouter(creator: ShortCreator, music: MusicLibrary, logger: Logger): express.Router {
  const router = express.Router();

  const videoId = (req: Request, res: Response): string | null => {
    const id = req.params.videoId;
    if (!isValidId(id)) {
      res.status(400).json({ error: "Invalid videoId" });
      return null;
    }
    return id;
  };

  router.post("/short-video", async (req, res) => {
    const parsed = createShortInput.safeParse(req.body ?? {});
    if (!parsed.success) {
      const { message, missingFields } = formatZodError(parsed.error);
      res.status(400).json({ error: "Validation failed", message, missingFields });
      return;
    }
    try {
      const id = await creator.enqueue(parsed.data);
      logger.info("video queued", { videoId: id, scenes: parsed.data.scenes.length });
      res.status(201).json({ videoId: id });
    } catch (error) {
      if (error instanceof InputError) {
        res.status(400).json({ error: "Validation failed", message: error.message, missingFields: error.missingFields });
        return;
      }
      logger.error("could not queue video", { error });
      res.status(500).json({ error: "Could not queue the video", message: (error as Error).message });
    }
  });

  router.get("/short-video/:videoId/status", (req, res) => {
    const id = videoId(req, res);
    if (!id) return;
    const video = creator.get(id);
    if (!video) {
      res.status(404).json({ status: "failed", error: "Video not found" });
      return;
    }
    const { id: _ignored, ...rest } = video;
    res.json(rest);
  });

  router.get("/short-video/:videoId/captions.srt", (req, res) => {
    const id = videoId(req, res);
    if (!id) return;
    const file = creator.srtPath(id);
    if (!fs.existsSync(file)) {
      res.status(404).json({ error: "Captions not found" });
      return;
    }
    res.type("application/x-subrip").setHeader("Content-Disposition", `inline; filename=${id}.srt`);
    res.sendFile(file);
  });

  router.get("/short-video/:videoId", (req, res) => {
    const id = videoId(req, res);
    if (!id) return;
    const video = creator.get(id);
    const file = creator.videoPath(id);
    if (!video || video.status !== "ready" || !fs.existsSync(file)) {
      res.status(404).json({ error: "Video not found", status: video?.status ?? "failed" });
      return;
    }
    res.setHeader("Content-Type", "video/mp4");
    res.setHeader("Content-Disposition", `inline; filename=${id}.mp4`);
    // sendFile streams from disk and answers Range requests (seeking, resumable downloads)
    res.sendFile(file, { acceptRanges: true, cacheControl: false }, (error) => {
      if (error && !res.headersSent) res.status(500).json({ error: "Could not read the video" });
    });
  });

  router.get("/short-videos", (_req, res) => {
    res.json({ videos: creator.list() });
  });

  router.delete("/short-video/:videoId", async (req, res) => {
    const id = videoId(req, res);
    if (!id) return;
    const deleted = await creator.delete(id);
    res.json({ success: true, deleted });
  });

  router.get("/voices", async (_req, res) => {
    const voices = await creator.listVoices();
    res.json(voices.map((v) => v.id));
  });

  router.get("/voices/details", async (_req, res) => {
    res.json(await creator.listVoices());
  });

  router.get("/music-tags", (_req, res) => {
    res.json(creator.listMusicTags());
  });

  router.get("/music/:fileName", async (req, res) => {
    // only files from the catalogue; the name is never used as a path on its own
    const track = findTrackByFile(req.params.fileName ?? "");
    if (!track) {
      res.status(404).json({ error: "music file not found" });
      return;
    }
    const file = await music.ensure(track);
    if (!file) {
      res.status(503).json({ error: "music file is not available right now" });
      return;
    }
    res.type("audio/mpeg").sendFile(file);
  });

  return router;
}
