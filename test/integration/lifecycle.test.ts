import fs from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { buildRuntime } from "../../src/runtime.js";
import { createApp } from "../../src/server/app.js";
import { silentLogger } from "../../src/util/logger.js";
import { fakeFetch, testConfig, tmpDir, waitFor } from "../helpers.js";

describe("restarts", () => {
  it("picks up a render that was interrupted", async () => {
    const data = tmpDir();
    const config = testConfig(data);
    const now = new Date().toISOString();
    fs.mkdirSync(data, { recursive: true });
    fs.writeFileSync(
      config.jobsFile,
      JSON.stringify({
        jobs: [{ id: "cinterrupted1", status: "processing", createdAt: now, updatedAt: now, progress: 0.4, stage: "rendering", input: { scenes: [{ text: "Back again.", searchTerms: [] }], config: {} } }],
      }),
    );
    const rt = buildRuntime(config, silentLogger, { fetchImpl: fakeFetch() });
    await rt.creator.init();
    const job = await waitFor(() => {
      const j = rt.creator.get("cinterrupted1");
      return j && j.status !== "processing" ? j : undefined;
    }, 60_000);
    expect(job.status).toBe("ready");
    expect(fs.existsSync(rt.creator.videoPath("cinterrupted1"))).toBe(true);
    await rt.creator.shutdown();
    const saved = JSON.parse(fs.readFileSync(config.jobsFile, "utf8"));
    expect(saved.jobs[0].status).toBe("ready");
  });

  it("reports videos left by an earlier install in the same data folder as ready", async () => {
    const data = tmpDir();
    const config = testConfig(data);
    fs.mkdirSync(config.videosDir, { recursive: true });
    fs.writeFileSync(path.join(config.videosDir, "cm9legacyvideo1.mp4"), "x");
    const rt = buildRuntime(config, silentLogger, { fetchImpl: fakeFetch() });
    await rt.creator.init();
    expect(rt.creator.get("cm9legacyvideo1")?.status).toBe("ready");
    expect(rt.creator.list().map((v) => v.id)).toContain("cm9legacyvideo1");
    await rt.creator.shutdown();
  });
});

describe("API key", () => {
  it("guards /api and /mcp but not /health", async () => {
    const config = testConfig(tmpDir(), { API_KEY: "s3cret" });
    const rt = buildRuntime(config, silentLogger, { fetchImpl: fakeFetch() });
    await rt.creator.init();
    const server = createApp({ config, creator: rt.creator, music: rt.music, logger: silentLogger }).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      expect((await fetch(`${base}/health`)).status).toBe(200);
      expect((await fetch(`${base}/api/voices`)).status).toBe(401);
      expect((await fetch(`${base}/api/voices`, { headers: { authorization: "Bearer wrong" } })).status).toBe(401);
      expect((await fetch(`${base}/api/voices`, { headers: { authorization: "Bearer s3cret" } })).status).toBe(200);
      expect((await fetch(`${base}/api/voices`, { headers: { "x-api-key": "s3cret" } })).status).toBe(200);
      expect((await fetch(`${base}/mcp`, { method: "POST" })).status).toBe(401);

      // SSE clients that can only put the key in the URL
      const client = new Client({ name: "test", version: "1.0.0" });
      await client.connect(new SSEClientTransport(new URL(`${base}/mcp/sse?key=s3cret`)));
      expect((await client.listTools()).tools.length).toBe(4);
      await client.close();
    } finally {
      await rt.creator.shutdown();
      await new Promise((r) => server.close(r));
    }
  });
});
