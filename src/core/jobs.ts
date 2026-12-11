import fs from "node:fs";
import type { CreateShortInput, VideoStatus } from "../schema.js";
import { writeFileAtomic } from "../util/fs.js";
import type { Logger } from "../util/logger.js";

export interface Job {
  id: string;
  status: VideoStatus;
  createdAt: string;
  updatedAt: string;
  /** 0..1 */
  progress: number;
  stage?: string;
  error?: string;
  durationMs?: number;
  input: CreateShortInput;
}

/** Job records, kept in memory and mirrored to DATA_DIR/jobs.json. */
export class JobStore {
  private jobs = new Map<string, Job>();
  private saveTimer?: NodeJS.Timeout;
  private saving: Promise<void> = Promise.resolve();

  constructor(
    private readonly file: string,
    private readonly logger: Logger,
  ) {}

  load(): Job[] {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, "utf8")) as { jobs?: Job[] };
      for (const job of raw.jobs ?? []) this.jobs.set(job.id, job);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") this.logger.warn("could not read jobs file, starting empty", { error });
    }
    return [...this.jobs.values()];
  }

  get(id: string): Job | undefined {
    return this.jobs.get(id);
  }

  all(): Job[] {
    return [...this.jobs.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  upsert(job: Job): Job {
    job.updatedAt = new Date().toISOString();
    this.jobs.set(job.id, job);
    this.scheduleSave();
    return job;
  }

  update(id: string, patch: Partial<Job>, immediate = false): Job | undefined {
    const job = this.jobs.get(id);
    if (!job) return undefined;
    Object.assign(job, patch, { updatedAt: new Date().toISOString() });
    if (immediate) void this.flush();
    else this.scheduleSave();
    return job;
  }

  delete(id: string): boolean {
    const had = this.jobs.delete(id);
    if (had) this.scheduleSave();
    return had;
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      void this.flush();
    }, 250);
    this.saveTimer.unref?.();
  }

  flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
    }
    const snapshot = JSON.stringify({ version: 1, jobs: this.all() }, null, 1);
    this.saving = this.saving
      .then(() => writeFileAtomic(this.file, snapshot))
      .catch((error) => this.logger.error("could not save jobs file", { error }));
    return this.saving;
  }
}
