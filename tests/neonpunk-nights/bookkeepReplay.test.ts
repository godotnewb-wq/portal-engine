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
  it('sends the turn as written and keeps what the current checks keep, terms included', async () => {
    const prompts: string[] = []
    const spoken = log.turns[1]!.beats.findIndex((b) => b.beat.kind === 'dialogue') + 1
    const words = 'A radio call to dispatch, for the fare.'
    const sample = structuredClone(log)
    sample.turns[1]!.beats[spoken - 1]!.beat.text = words
    const reply = JSON.stringify({
      terms: [
        { kind: 'offer', what: 'a radio call to dispatch, for the fare', at: spoken, words },
        { kind: 'accept', term: 'term.9', at: spoken, words }
      ],
      changed: 'Kesh has offered to radio dispatch.'
    })
    const replay = await replayBookkeeper(
      content,
      sample,
      2,
      async (prompt) => {
        prompts.push(prompt.user)
        return { text: reply } as never
      },
      2
    )
    expect(prompts).toHaveLength(2)
    expect(prompts[0]).toContain('Terms on the table:')
    const records = replay.samples[0]!.records!
    expect(records.terms.map((t) => [t.kind, t.term, t.what])).toEqual([['offer', 'term.1', 'a radio call to dispatch, for the fare']])
    expect(records.refused.join(' | ')).toMatch(/"term\.9" isn't an open term/)
    expect(records.changed).toBe('Kesh has offered to radio dispatch.')
    const text = renderBookkeeperReplays(content, [replay], { label: 'test', model: 'mock' })
    expect(text).toContain('# Bookkeeper replay: test')
    expect(text).toMatch(/- Term offer \[term\.1\] by .+: a radio call to dispatch, for the fare/)
    expect(text).toContain('- Changed: Kesh has offered to radio dispatch.')
  })
})
