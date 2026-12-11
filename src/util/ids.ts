import { randomBytes } from "node:crypto";

/**
 * Video ids look like cuids (lowercase letters and digits, starting with "c"),
 * so ids minted by short-video-maker keep working in URLs and clients.
 * Every id that comes from the outside is checked with isValidId before it
 * touches the filesystem.
 */
const ID_PATTERN = /^[a-z0-9]{6,64}$/;

let counter = Math.floor(Math.random() * 36 ** 4);

export function newId(): string {
  const time = Date.now().toString(36);
  counter = (counter + 1) % 36 ** 4;
  const count = counter.toString(36).padStart(4, "0");
  const random = BigInt(`0x${randomBytes(8).toString("hex")}`).toString(36).padStart(12, "0").slice(0, 12);
  return `c${time}${count}${random}`;
}

export function isValidId(value: unknown): value is string {
  return typeof value === "string" && ID_PATTERN.test(value);
}
