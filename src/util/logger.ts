/**
 * Tiny structured logger. One JSON object per line on stderr, so stdout stays
 * clean for anything that pipes the CLI.
 */
const LEVELS = ["trace", "debug", "info", "warn", "error", "fatal", "silent"] as const;
export type LogLevel = (typeof LEVELS)[number];

function levelIndex(level: string | undefined): number {
  const i = LEVELS.indexOf((level ?? "info").toLowerCase() as LogLevel);
  return i === -1 ? LEVELS.indexOf("info") : i;
}

export interface Logger {
  trace(msg: string, extra?: Record<string, unknown>): void;
  debug(msg: string, extra?: Record<string, unknown>): void;
  info(msg: string, extra?: Record<string, unknown>): void;
  warn(msg: string, extra?: Record<string, unknown>): void;
  error(msg: string, extra?: Record<string, unknown>): void;
  fatal(msg: string, extra?: Record<string, unknown>): void;
  child(bindings: Record<string, unknown>): Logger;
}

function serializeError(value: unknown): unknown {
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }
  return value;
}

export function createLogger(
  level: string | undefined = process.env.LOG_LEVEL,
  bindings: Record<string, unknown> = {},
): Logger {
  const min = levelIndex(level);
  const write = (lvl: LogLevel, msg: string, extra?: Record<string, unknown>) => {
    if (LEVELS.indexOf(lvl) < min) return;
    const record: Record<string, unknown> = {
      time: new Date().toISOString(),
      level: lvl,
      msg,
      ...bindings,
    };
    if (extra) {
      for (const [k, v] of Object.entries(extra)) record[k] = serializeError(v);
    }
    process.stderr.write(`${JSON.stringify(record)}\n`);
  };
  return {
    trace: (m, e) => write("trace", m, e),
    debug: (m, e) => write("debug", m, e),
    info: (m, e) => write("info", m, e),
    warn: (m, e) => write("warn", m, e),
    error: (m, e) => write("error", m, e),
    fatal: (m, e) => write("fatal", m, e),
    child: (b) => createLogger(level, { ...bindings, ...b }),
  };
}

export const silentLogger: Logger = createLogger("silent");
