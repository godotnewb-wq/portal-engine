import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { content, PACK_DIR } from './support'
import { readSession, type SessionLog } from '@platform/logs'
import { mockLlm, runBench } from '../../tools/bench/run'
import { loadScenarios, scenarioState } from '../../tools/bench/scenario'
import { sceneSetup } from '../../tools/logs/load'
import { toScenario } from '../../tools/logs/scenario'

// Milestone 6.5: a replay rebuilds the scene's setup, so a staged scene's prompts keep "The situation" as play's did.
const tram = loadScenarios(join(PACK_DIR, 'bench')).find((s) => s.id === 'tram-small-talk')!
let log: SessionLog

beforeAll(async () => {
  const out = mkdtempSync(join(tmpdir(), 'replay-setup-'))
  await runBench(content, [tram], mockLlm(), 'replay-setup', { all: 'mock' }, { out })
  log = readSession(join(out, 'tram-small-talk-1'))
})

describe('the scene setup in the logs and the replay', () => {
  it('is logged with the scene’s start', () => {
    const start = log.scenes.find((s) => s.type === 'start')
    expect(start).toMatchObject({
      setup: { premise: expect.stringMatching(/stalled on its rail/), held: { between: ['foundry-stop', 'market-stop'] } }
    })
  })

  it('comes back in a scenario made from a logged turn, with the premise and the car held still', () => {
    const scenario = toScenario(log, 2)
    expect(scenario.setup).toEqual(tram.setup)
    const state = scenarioState(content, scenario)
    expect(state.scene!.setup?.premise).toMatch(/stalled on its rail/)
    expect(state.scene!.setup?.held).toEqual({ between: ['foundry-stop', 'market-stop'] })
  })

  it('falls back to the scenario’s setup for a bench play logged before it was recorded, and to none for play', () => {
    const older: SessionLog = {
      ...log,
      scenes: log.scenes.map((s) => {
        if (s.type !== 'start') return s
        const { setup: _setup, ...rest } = s
        return rest
      })
    }
    expect(sceneSetup(older, 'tram-small-talk')).toEqual(tram.setup)
    expect(toScenario(older, 2).setup).toEqual(tram.setup)
    expect(sceneSetup(older, 'tram-small-talk-s2')).toBeUndefined()
    const { bench: _bench, ...session } = older.session
    expect(sceneSetup({ ...older, session }, 'tram-small-talk')).toBeUndefined()
  })
})

// 2026-12-07: without what was live, a secret live last turn read as fresh in a replay, and a follow-up kept it where
// play had dropped it.
describe('what was live in the turns before', () => {
  it('comes back in a scenario made from a logged turn, as the logged plan played it', () => {
    const secret = { who: 'kesh', kind: 'secret' as const, ref: 'kesh.bent-the-book', text: 'x', how: 'keyword' as const }
    const pressed: SessionLog = {
      ...log,
      turns: log.turns.map((t, i) =>
        i === 0 ? { ...t, director: { ...t.director, plan: { ...t.director.plan, pressures: [secret] } as typeof t.director.plan } } : t
      )
    }
    const state = scenarioState(content, toScenario(pressed, 2))
    expect(state.scene!.turns[0]!.live).toEqual([{ who: 'kesh', kind: 'secret', ref: 'kesh.bent-the-book' }])
  })
})
