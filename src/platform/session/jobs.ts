/**
 * The session's job queue (scene end calls §5.2; Milestone 6 task 9): work that runs outside a turn, each job with a
 * kind, a deadline and a priority. In Milestone 6 every job is an end-of-scene call due **before the next scene**, and
 * the settling flag is up while any such job is unfinished. Milestone 7 task 2a adds the *by the daily upkeep*
 * deadline, saved jobs, priority in the call gate and break-time mode on this same queue.
 */

/** When a job must be done: before the next scene starts (the settling flag), or by the daily upkeep (Milestone 7). */
export type Deadline = 'before-next-scene' | 'by-upkeep'

export interface Job<T> {
  /** Unique while it runs; a job added with the id of one still running replaces it, whose result is then ignored. */
  id: string
  /** What it does, for the logs: `relationship`, `memory`, `memory-rerun`. */
  kind: string
  deadline: Deadline
  /** Lower runs first when calls are scarce (Milestone 7 task 2a); recorded only, for now. */
  priority: number
  run: () => Promise<T>
}

/** A job as the logs see it: when it started and finished (task 10's timings). */
export interface JobRecord {
  id: string
  kind: string
  deadline: Deadline
  priority: number
  started: number
  finished?: number
  failed?: string
  /** Replaced by a re-run before it finished; its result was dropped. */
  replaced?: boolean
}

export class JobQueue {
  private open = new Map<string, { record: JobRecord; done: Promise<unknown> }>()
  private waiters: (() => void)[] = []
  readonly records: JobRecord[] = []

  constructor(private readonly now: () => number = Date.now) {}

  /**
   * Starts a job now (the call gate limits how many calls run at once) and returns its result. A job that throws is
   * recorded and its promise rejects; the flag still comes down once nothing due before the next scene is open.
   */
  add<T>(job: Job<T>): Promise<T> {
    const was = this.open.get(job.id)
    if (was) was.record.replaced = true
    const record: JobRecord = { id: job.id, kind: job.kind, deadline: job.deadline, priority: job.priority, started: this.now() }
    this.records.push(record)
    const done = job.run()
    const entry = { record, done }
    this.open.set(job.id, entry)
    const finish = (failed?: string) => {
      record.finished = this.now()
      if (failed !== undefined) record.failed = failed
      if (this.open.get(job.id) === entry) this.open.delete(job.id)
      this.wake()
    }
    done.then(
      () => finish(),
      (error: unknown) => finish(error instanceof Error ? error.message : String(error))
    )
    return done
  }

  /** The settling flag: some job due before the next scene isn't finished. */
  get settling(): boolean {
    return [...this.open.values()].some((e) => e.record.deadline === 'before-next-scene')
  }

  /** Resolves once nothing due before the next scene is open (at once if nothing is). */
  settled(): Promise<void> {
    if (!this.settling) return Promise.resolve()
    return new Promise((resolve) => this.waiters.push(resolve))
  }

  private wake(): void {
    if (this.settling) return
    const waiting = this.waiters.splice(0)
    for (const w of waiting) w()
  }
}
