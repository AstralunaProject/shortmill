import path from "node:path";
import { fileURLToPath } from "node:url";

/** Root of the installed package (works from src/ with tsx and from dist/). */
export const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export const assetsDir = path.join(packageRoot, "assets");
export const fontsDir = path.join(assetsDir, "fonts");
export const publicDir = path.join(packageRoot, "public");

/**
 * Resolve `candidate` against `baseDir` and return the absolute path only if
 * it stays inside `baseDir`. Returns null for anything that escapes it
 * (../, absolute paths elsewhere, other drives on Windows).
 */
export function resolveInside(baseDir: string, candidate: string): string | null {
  if (candidate.includes("\0")) return null;
  const base = path.resolve(baseDir);
  const resolved = path.resolve(base, candidate);
  const rel = path.relative(base, resolved);
  if (rel === "" || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return null;
  return resolved;
}

/** A single path segment with no separators or traversal. */
export function isSafeFileName(name: unknown): name is string {
  return (
    typeof name === "string" &&
    name.length > 0 &&
    name.length <= 255 &&
    !name.includes("/") &&
    !name.includes("\\") &&
    !name.includes("\0") &&
    name !== "." &&
    name !== ".."
  );
}
