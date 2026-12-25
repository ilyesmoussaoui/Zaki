import type { ApiModule, ScheduledJob } from '../kernel/index.js';
import type { Log } from '../outbox/index.js';

/** Runs every job at start, then again after its interval. A job never overlaps itself. */
export class JobRunner {
  readonly #jobs: readonly ScheduledJob[];
  readonly #timers = new Map<string, NodeJS.Timeout>();
  readonly #running = new Set<Promise<void>>();
  #stopped = true;

  constructor(
    modules: readonly ApiModule[],
    private readonly log: Log,
    private readonly clock: () => Date = () => new Date(),
  ) {
    this.#jobs = modules.flatMap((m) => m.jobs ?? []);
    const names = this.#jobs.map((j) => j.name);
    const twice = names.find((name, i) => names.indexOf(name) !== i);
    if (twice) throw new Error(`Two jobs are named ${twice}`);
  }

  start(): void {
    this.#stopped = false;
    for (const job of this.#jobs) this.#launch(job);
  }

  #launch(job: ScheduledJob): void {
    const run = (async () => {
      try {
        await job.run(this.clock());
      } catch (error) {
        this.log.error({ err: error, job: job.name }, 'Scheduled job failed');
      }
    })().finally(() => {
      this.#running.delete(run);
      if (this.#stopped) return;
      this.#timers.set(
        job.name,
        setTimeout(() => this.#launch(job), job.everySeconds * 1000),
      );
    });
    this.#running.add(run);
  }

  /** Waits for the jobs in progress. */
  async stop(): Promise<void> {
    this.#stopped = true;
    for (const timer of this.#timers.values()) clearTimeout(timer);
    await Promise.all(this.#running);
  }
}
