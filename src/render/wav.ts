import fsp from "node:fs/promises";

export interface WavInfo {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  dataBytes: number;
  durationMs: number;
}

/** Read the header of a PCM/float WAV file. */
export function parseWavHeader(buf: Buffer): WavInfo {
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("not a WAV file");
  }
  let offset = 12;
  let sampleRate = 0;
  let channels = 0;
  let bitsPerSample = 0;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === "fmt ") {
      channels = buf.readUInt16LE(offset + 10);
      sampleRate = buf.readUInt32LE(offset + 12);
      bitsPerSample = buf.readUInt16LE(offset + 22);
    } else if (id === "data") {
      const available = buf.length - (offset + 8);
      const dataBytes = size === 0xffffffff || size > available ? available : size;
      const frameBytes = (channels * bitsPerSample) / 8;
      if (!sampleRate || !frameBytes) throw new Error("WAV without fmt chunk");
      return { sampleRate, channels, bitsPerSample, dataBytes, durationMs: (dataBytes / frameBytes / sampleRate) * 1000 };
    }
    offset += 8 + size + (size % 2);
  }
  throw new Error("WAV without data chunk");
}

export async function readWavInfo(file: string): Promise<WavInfo> {
  return parseWavHeader(await fsp.readFile(file));
}

/** 16-bit PCM mono WAV from float samples in [-1, 1]. */
export function encodeWav(samples: Float32Array, sampleRate: number): Buffer {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    data.writeInt16LE(Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

export function silentWav(durationMs: number, sampleRate = 24000): Buffer {
  return encodeWav(new Float32Array(Math.max(1, Math.round((durationMs / 1000) * sampleRate))), sampleRate);
}
