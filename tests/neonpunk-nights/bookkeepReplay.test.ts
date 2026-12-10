import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { content, PACK_DIR } from './support'
import { readSession, type SessionLog } from '@platform/logs'
import { mockLlm, runBench } from '../../tools/bench/run'
import { loadScenarios } from '../../tools/bench/scenario'
import { renderBookkeeperReplays, replayBookkeeper } from '../../tools/logs/bookkeep'

// Milestone 6.5 task 6 (decided 2026-12-09, user): a logged turn's bookkeeper again, on the current prompt and checks.
const tram = loadScenarios(join(PACK_DIR, 'bench')).find((s) => s.id === 'tram-small-talk')!
let log: SessionLog

beforeAll(async () => {
  const out = mkdtempSync(join(tmpdir(), 'bookkeep-replay-'))
  await runBench(content, [tram], mockLlm(), 'bookkeep-replay', { all: 'mock' }, { out })
  log = readSession(join(out, 'tram-small-talk-1'))
})

describe('the bookkeeper replay', () => {
  it('sends the turn as written and keeps what the current checks keep, conflicts included', async () => {
    const prompts: string[] = []
    const reply = JSON.stringify({
      new: [
        { text: 'the car runs every twenty minutes', at: 1, conflicts: 'kesh.k1' },
        { text: 'nobody rides after midnight', at: 1, conflicts: 'lore.nowhere' }
      ],
      changed: 'Kesh has offered to radio dispatch.'
    })
    const replay = await replayBookkeeper(
      content,
      log,
      2,
      async (prompt) => {
        prompts.push(prompt.user)
        return { text: reply } as never
      },
      2
    )
    expect(prompts).toHaveLength(2)
    expect(prompts[0]).toContain('What people here know, and what has been said (for conflicts):')
    const records = replay.samples[0]!.records!
    expect(records.new.find((d) => d.text === 'the car runs every twenty minutes')?.conflicts).toBe('kesh.k1')
    expect(records.new.find((d) => d.text === 'nobody rides after midnight')?.conflicts).toBeUndefined()
    expect(records.changed).toBe('Kesh has offered to radio dispatch.')
    const text = renderBookkeeperReplays(content, [replay], { label: 'test', model: 'mock' })
    expect(text).toContain('# Bookkeeper replay: test')
    expect(text).toMatch(/\*\*conflicts\*\* with \[kesh\.k1\]/)
    expect(text).toContain('- Changed: Kesh has offered to radio dispatch.')
  })
})
