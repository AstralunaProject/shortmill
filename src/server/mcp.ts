import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { InputError, type ShortCreator } from "../core/creator.js";
import { renderConfig, sceneInput } from "../schema.js";
import type { Logger } from "../util/logger.js";
import { VERSION } from "../version.js";

/**
 * One McpServer per connection. short-video-maker shared a single server
 * between all SSE connections, so a second client (or a reconnect) broke the
 * first one.
 */
export function buildMcpServer(creator: ShortCreator): McpServer {
  const server = new McpServer({ name: "shortmill", version: VERSION });

  server.registerTool(
    "create-short-video",
    {
      description:
        "Create a short video from a list of scenes. Returns the video id right away; rendering runs in the background, poll get-video-status until it says ready.",
      inputSchema: {
        scenes: z.array(sceneInput).min(1).describe("Each scene to be created"),
        config: renderConfig.default({}).describe("Configuration for rendering the video"),
      },
    },
    async ({ scenes, config }) => {
      try {
        const id = await creator.enqueue({ scenes, config });
        return { content: [{ type: "text", text: id }] };
      } catch (error) {
        const message = error instanceof InputError ? error.message : `Could not queue the video: ${(error as Error).message}`;
        return { isError: true, content: [{ type: "text", text: message }] };
      }
    },
  );

  server.registerTool(
    "get-video-status",
    {
      description: "Get the status of a video (ready, processing, failed)",
      inputSchema: { videoId: z.string().describe("The ID of the video") },
    },
    async ({ videoId }) => {
      const video = creator.get(videoId);
      const status = video?.status ?? "failed";
      const content: { type: "text"; text: string }[] = [{ type: "text", text: status }];
      if (!video) content.push({ type: "text", text: "Video not found" });
      else if (video.status === "failed" && video.error) content.push({ type: "text", text: `Error: ${video.error}` });
      else if (video.status === "processing") content.push({ type: "text", text: `Progress: ${Math.round((video.progress ?? 0) * 100)}% (${video.stage ?? "queued"})` });
      return { content };
    },
  );

  server.registerTool(
    "list-voices",
    { description: "List the voices this server can speak with (use the id as config.voice)" },
    async () => {
      const voices = await creator.listVoices();
      return { content: [{ type: "text", text: JSON.stringify(voices) }] };
    },
  );

  server.registerTool(
    "list-music-tags",
    { description: "List the music moods available for config.music" },
    async () => ({ content: [{ type: "text", text: JSON.stringify(creator.listMusicTags()) }] }),
  );

  return server;
}

export function mcpRouter(creator: ShortCreator, logger: Logger): express.Router {
  const router = express.Router();
  const sseTransports = new Map<string, SSEServerTransport>();

  // Streamable HTTP (current MCP transport), stateless: one server per request.
  router.post("/", async (req, res) => {
    const server = buildMcpServer(creator);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      logger.error("MCP request failed", { error });
      if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null });
    }
  });
  const notAllowed: express.RequestHandler = (_req, res) => {
    res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null });
  };
  router.get("/", notAllowed);
  router.delete("/", notAllowed);

  // Legacy HTTP+SSE transport, same paths as short-video-maker.
  router.get("/sse", async (req, res) => {
    // keep ?key= on the message endpoint so clients that can't send headers still pass the API key check
    const key = typeof req.query.key === "string" ? `?key=${encodeURIComponent(req.query.key)}` : "";
    const transport = new SSEServerTransport(`${req.baseUrl}/messages${key}`, res);
    const server = buildMcpServer(creator);
    sseTransports.set(transport.sessionId, transport);
    res.on("close", () => {
      sseTransports.delete(transport.sessionId);
      void server.close();
    });
    logger.debug("MCP SSE client connected", { sessionId: transport.sessionId });
    await server.connect(transport);
  });

  router.post("/messages", async (req, res) => {
    const sessionId = String(req.query.sessionId ?? "");
    const transport = sseTransports.get(sessionId);
    if (!transport) {
      res.status(400).send("No transport found for sessionId");
      return;
    }
    await transport.handlePostMessage(req, res, req.body);
  });

  return router;
}
