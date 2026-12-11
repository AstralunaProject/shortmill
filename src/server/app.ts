import crypto from "node:crypto";
import express, { type ErrorRequestHandler, type RequestHandler } from "express";
import type { Config } from "../config.js";
import type { ShortCreator } from "../core/creator.js";
import type { MusicLibrary } from "../music/library.js";
import type { Logger } from "../util/logger.js";
import { publicDir } from "../util/paths.js";
import { VERSION } from "../version.js";
import { mcpRouter } from "./mcp.js";
import { restRouter } from "./rest.js";

function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/** Optional shared secret: Authorization: Bearer <API_KEY>, X-API-Key, or ?key= (for SSE clients). */
function apiKeyGuard(apiKey: string): RequestHandler {
  return (req, res, next) => {
    const header = req.get("authorization");
    const bearer = header?.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : undefined;
    const given = bearer ?? req.get("x-api-key") ?? (typeof req.query.key === "string" ? req.query.key : undefined);
    if (given && safeEqual(given, apiKey)) return next();
    res.status(401).json({ error: "Missing or wrong API key" });
  };
}

export interface AppDeps {
  config: Config;
  creator: ShortCreator;
  music: MusicLibrary;
  logger: Logger;
}

export function createApp({ config, creator, music, logger }: AppDeps): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", "loopback");

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", version: VERSION, tts: config.ttsProvider });
  });

  app.use(express.json({ limit: "5mb" }));
  if (config.apiKey) {
    app.use("/api", apiKeyGuard(config.apiKey));
    app.use("/mcp", apiKeyGuard(config.apiKey));
  }
  app.use("/api", restRouter(creator, music, logger));
  app.use("/mcp", mcpRouter(creator, logger));
  app.use(express.static(publicDir, { index: "index.html" }));

  const onError: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if ((error as { type?: string }).type === "entity.parse.failed") {
      res.status(400).json({ error: "Invalid input", message: "Request body is not valid JSON" });
      return;
    }
    if ((error as { type?: string }).type === "entity.too.large") {
      res.status(413).json({ error: "Request body is too large" });
      return;
    }
    logger.error("unhandled request error", { error });
    res.status(500).json({ error: "Internal error" });
  };
  app.use(onError);
  return app;
}
