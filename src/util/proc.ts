import { spawn } from "node:child_process";

export interface RunOptions {
  cwd?: string;
  input?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Called with each chunk of stderr (ffmpeg writes progress there). */
  onStderr?: (chunk: string) => void;
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export class ProcessError extends Error {
  constructor(
    message: string,
    readonly code: number | null,
    readonly stderr: string,
  ) {
    super(message);
    this.name = "ProcessError";
  }
}

function tail(text: string, lines = 15): string {
  return text.trim().split(/\r?\n/).slice(-lines).join("\n");
}

/** Run a binary without a shell. Rejects on non-zero exit with the stderr tail. */
export function run(command: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let timer: NodeJS.Timeout | undefined;
    let settled = false;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      fn();
    };
    const onAbort = () => {
      child.kill("SIGKILL");
      finish(() => reject(new ProcessError(`${command} was aborted`, null, stderr)));
    };

    if (options.timeoutMs) {
      timer = setTimeout(() => {
        child.kill("SIGKILL");
        finish(() => reject(new ProcessError(`${command} timed out after ${options.timeoutMs} ms`, null, stderr)));
      }, options.timeoutMs);
    }
    if (options.signal) {
      if (options.signal.aborted) return onAbort();
      options.signal.addEventListener("abort", onAbort, { once: true });
    }

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d: string) => (stdout += d));
    child.stderr.on("data", (d: string) => {
      stderr += d;
      if (stderr.length > 2_000_000) stderr = stderr.slice(-1_000_000);
      options.onStderr?.(d);
    });
    child.on("error", (err) => finish(() => reject(new ProcessError(`Could not start ${command}: ${err.message}`, null, ""))));
    child.on("close", (code) => {
      finish(() => {
        if (code === 0) resolve({ code, stdout, stderr });
        else reject(new ProcessError(`${command} exited with code ${code}:\n${tail(stderr)}`, code, stderr));
      });
    });
    child.stdin.on("error", () => {});
    if (options.input !== undefined) child.stdin.end(options.input);
    else child.stdin.end();
  });
}
