import fs from "node:fs";
import path from "node:path";
import { packageRoot } from "./util/paths.js";

function readVersion(): string {
  try {
    return (JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8")) as { version: string }).version;
  } catch {
    return "0.0.0";
  }
}

export const VERSION = readVersion();
