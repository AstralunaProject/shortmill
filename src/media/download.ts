import fs from "node:fs";
import fsp from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export interface DownloadOptions {
  timeoutMs?: number;
  maxBytes?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  headers?: Record<string, string>;
}

/** Stream a URL to disk with a deadline and a size cap. Removes partial files. */
export async function downloadTo(url: string, file: string, options: DownloadOptions = {}): Promise<{ contentType: string | null; bytes: number }> {
  const { timeoutMs = 180_000, maxBytes = 1024 * 1024 * 1024 } = options;
  const signals = [AbortSignal.timeout(timeoutMs)];
  if (options.signal) signals.push(options.signal);
  const signal = AbortSignal.any(signals);
  const tmp = `${file}.part`;
  try {
    const res = await (options.fetchImpl ?? fetch)(url, { signal, redirect: "follow", headers: options.headers });
    if (!res.ok || !res.body) throw new Error(`download failed with HTTP ${res.status}`);
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > maxBytes) throw new Error(`file is larger than ${maxBytes} bytes`);
    let bytes = 0;
    const counter = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes > maxBytes) controller.error(new Error(`file is larger than ${maxBytes} bytes`));
        else controller.enqueue(chunk);
      },
    });
    await pipeline(Readable.fromWeb(res.body.pipeThrough(counter) as never), fs.createWriteStream(tmp), { signal });
    await fsp.rename(tmp, file);
    return { contentType: res.headers.get("content-type"), bytes };
  } catch (error) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    if (signal.aborted && !options.signal?.aborted) throw new Error(`download timed out after ${Math.round(timeoutMs / 1000)} s: ${url}`);
    throw error;
  }
}
