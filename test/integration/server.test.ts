import fs from "node:fs";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { buildRuntime, type Runtime } from "../../src/runtime.js";
import { createApp } from "../../src/server/app.js";
import { silentLogger } from "../../src/util/logger.js";
import { fakeFetch, makeClip, makeImage, testConfig, tmpDir, waitFor } from "../helpers.js";

let rt: Runtime;
let server: Server;
let base: string;
let remoteClip: Buffer;

const json = async (res: Response) => ({ status: res.status, body: (await res.json()) as any });

async function waitReady(id: string) {
  return waitFor(async () => {
    const { body } = await json(await fetch(`${base}/api/short-video/${id}/status`));
    return body.status === "processing" ? undefined : body;
  }, 120_000);
}

beforeAll(async () => {
  const data = tmpDir();
  const library = tmpDir("shortmill-lib-");
  const probe = testConfig(data);
  makeClip(probe.ffmpegPath, path.join(library, "ocean", "waves.mp4"));
  makeImage(probe.ffmpegPath, path.join(library, "still.png"));
  remoteClip = fs.readFileSync(makeClip(probe.ffmpegPath, path.join(tmpDir(), "remote.mp4"), { seconds: 1 }));
  const config = testConfig(data, { LOCAL_VIDEOS_DIR: library });
  rt = buildRuntime(config, silentLogger, {
    fetchImpl: fakeFetch((url) =>
      url === "http://media.test/clip.mp4" ? new Response(new Uint8Array(remoteClip), { headers: { "content-type": "video/mp4" } }) : undefined,
    ),
  });
  await rt.creator.init();
  server = createApp({ config, creator: rt.creator, music: rt.music, logger: silentLogger }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await rt?.creator.shutdown();
  await new Promise((r) => server?.close(r));
});

describe("REST API (short-video-maker compatible)", () => {
  it("answers /health", async () => {
    const { status, body } = await json(await fetch(`${base}/health`));
    expect(status).toBe(200);
    expect(body.status).toBe("ok");
  });

  it("rejects bad input with the same error shape", async () => {
    const { status, body } = await json(
      await fetch(`${base}/api/short-video`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ scenes: [] }) }),
    );
    expect(status).toBe(400);
    expect(body.error).toBe("Validation failed");
    expect(Object.keys(body.missingFields)).toContain("scenes");

    const bad = await fetch(`${base}/api/short-video`, { method: "POST", headers: { "content-type": "application/json" }, body: "{nope" });
    expect(bad.status).toBe(400);
  });

  it("refuses local files outside LOCAL_VIDEOS_DIR", async () => {
    const { status, body } = await json(
      await fetch(`${base}/api/short-video`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scenes: [{ text: "hi", video: "/etc/passwd" }] }),
      }),
    );
    expect(status).toBe(400);
    expect(body.message).toContain("outside LOCAL_VIDEOS_DIR");
  });

  it("renders a video end to end and serves it", async () => {
    const created = await json(
      await fetch(`${base}/api/short-video`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          scenes: [
            { text: "Shortmill renders this with ffmpeg.", searchTerms: ["ocean"] },
            { text: "From a remote clip.", video: "http://media.test/clip.mp4" },
            { text: "And from a still image.", image: "still.png" },
          ],
          config: { paddingBack: 500, music: "chill", captionPosition: "bottom", captionBackgroundColor: "#ff0080" },
        }),
      }),
    );
    expect(created.status).toBe(201);
    const id = created.body.videoId as string;
    expect(id).toMatch(/^[a-z0-9]+$/);

    const done = await waitReady(id);
    expect(done).toMatchObject({ status: "ready" });

    const head = await fetch(`${base}/api/short-video/${id}`, { headers: { range: "bytes=0-99" } });
    expect(head.status).toBe(206);
    expect((await head.arrayBuffer()).byteLength).toBe(100);

    const file = rt.creator.videoPath(id);
    const ms = await rt.ffmpeg.durationMs(file);
    expect(ms).toBeGreaterThan(3000);

    const srt = await fetch(`${base}/api/short-video/${id}/captions.srt`);
    expect(srt.status).toBe(200);
    expect(await srt.text()).toContain("-->");

    const list = await json(await fetch(`${base}/api/short-videos`));
    expect(list.body.videos.map((v: any) => v.id)).toContain(id);

    const del = await json(await fetch(`${base}/api/short-video/${id}`, { method: "DELETE" }));
    expect(del.body.success).toBe(true);
    expect(fs.existsSync(file)).toBe(false);
  });

  it("marks a job failed with the reason when a scene's media is missing", async () => {
    const created = await json(
      await fetch(`${base}/api/short-video`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scenes: [{ text: "broken", video: "http://media.test/missing.mp4" }] }),
      }),
    );
    const done = await waitReady(created.body.videoId);
    expect(done.status).toBe("failed");
    expect(done.error).toMatch(/404/);
  });

  it("returns 404 for unknown ids and 400 for malformed ones", async () => {
    const unknown = await json(await fetch(`${base}/api/short-video/cabcdef123456/status`));
    expect(unknown.status).toBe(404);
    expect(unknown.body.status).toBe("failed");
    const malformed = await fetch(`${base}/api/short-video/..%2F..%2Fetc/status`);
    expect([400, 404]).toContain(malformed.status);
    const music = await fetch(`${base}/api/music/..%2F..%2Fjobs.json`);
    expect([400, 404]).toContain(music.status);
  });

  it("lists voices and music moods", async () => {
    expect((await json(await fetch(`${base}/api/voices`))).body).toContain("none");
    expect((await json(await fetch(`${base}/api/music-tags`))).body).toContain("chill");
  });
});

describe("MCP", () => {
  const tools = ["create-short-video", "get-video-status", "list-voices", "list-music-tags"];

  it("works over Streamable HTTP at /mcp", async () => {
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
    const listed = await client.listTools();
    expect(listed.tools.map((t) => t.name).sort()).toEqual([...tools].sort());

    const created = await client.callTool({ name: "create-short-video", arguments: { scenes: [{ text: "Made over MCP.", searchTerms: ["ocean"] }] } });
    const id = (created.content as any)[0].text as string;
    expect(id).toMatch(/^c[a-z0-9]+$/);
    await waitReady(id);
    const status = await client.callTool({ name: "get-video-status", arguments: { videoId: id } });
    expect((status.content as any)[0].text).toBe("ready");
    await client.close();
  });

  it("still works over the legacy SSE transport at /mcp/sse", async () => {
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(new SSEClientTransport(new URL(`${base}/mcp/sse`)));
    const tags = await client.callTool({ name: "list-music-tags", arguments: {} });
    expect(JSON.parse((tags.content as any)[0].text)).toContain("chill");
    const unknown = await client.callTool({ name: "get-video-status", arguments: { videoId: "cnothere000" } });
    expect((unknown.content as any)[0].text).toBe("failed");
    await client.close();
  });
});
