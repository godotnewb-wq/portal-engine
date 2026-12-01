import { describe, expect, it } from 'vitest'
import { JobQueue } from './jobs'

// The settling flag as a small job queue (scene end calls §5.2; Milestone 6 task 9).
describe('the job queue', () => {
  it('is settling while a job due before the next scene runs, and settles when the last one finishes, failed or not', async () => {
    let t = 0
    const jobs = new JobQueue(() => ++t)
    let finish: () => void = () => {}
    let fail: (e: Error) => void = () => {}
    const one = jobs.add({
      id: 'a',
      kind: 'memory',
      deadline: 'before-next-scene',
      priority: 3,
      run: () => new Promise<void>((r) => (finish = r))
    })
    const two = jobs.add({
      id: 'b',
      kind: 'memory',
      deadline: 'before-next-scene',
      priority: 3,
      run: () => new Promise<void>((_, j) => (fail = j))
    })
    two.catch(() => {})
    expect(jobs.settling).toBe(true)
    let settled = false
    void jobs.settled().then(() => (settled = true))
    finish()
    await one
    expect(jobs.settling).toBe(true)
    fail(new Error('the endpoint is down'))
    await jobs.settled()
    expect(settled).toBe(true)
    expect(jobs.records.map((r) => [r.id, r.kind, r.failed])).toEqual([
      ['a', 'memory', undefined],
      ['b', 'memory', 'the endpoint is down']
    ])
    expect(jobs.records.every((r) => r.finished !== undefined)).toBe(true)
  })

  it('marks a job replaced by a re-run with its id', async () => {
    const jobs = new JobQueue()
    let first: () => void = () => {}
    const was = jobs.add({
      id: 'm',
      kind: 'memory',
      deadline: 'before-next-scene',
      priority: 3,
      run: () => new Promise<void>((r) => (first = r))
    })
    await jobs.add({ id: 'm', kind: 'memory-rerun', deadline: 'before-next-scene', priority: 3, run: async () => {} })
    first()
    await was
    expect(jobs.records.map((r) => [r.kind, r.replaced])).toEqual([
      ['memory', true],
      ['memory-rerun', undefined]
    ])
    expect(jobs.settling).toBe(false)
  })
})
