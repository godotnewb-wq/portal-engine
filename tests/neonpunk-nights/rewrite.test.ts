import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { content, PACK_DIR } from './support'
import { LogSession, promptOf, readSession, type SessionLog } from '@platform/logs'
import type { Prompt } from '@engine/core'
import { mockLlm, runBench, writeRun } from '../../tools/bench/run'
import { loadScenarios, scenarioState } from '../../tools/bench/scenario'
import { toScenario } from '../../tools/logs/scenario'
import { echoesOf, flaggedTurns, promptDrift, renderReplays, replayTurn, sampleTurns, type Write } from '../../tools/logs/rewrite'
import { asLogged } from '@engine/scene'

const scenarios = loadScenarios(join(PACK_DIR, 'bench'))
let played: SessionLog
let situation: SessionLog

beforeAll(async () => {
  const out = mkdtempSync(join(tmpdir(), 'rewrite-'))
  const scenario = scenarios.find((s) => s.id === 'deception-caught')!
  writeRun(out, await runBench(content, [scenario], mockLlm(), 'scene', { all: 'mock' }, { out }))
  const dir = join(out, 'deception-caught-1')
  const log = LogSession.resume(dir)
  log.flag({
    session: log.id,
    turnSession: log.id,
    turnId: 'deception-caught-2',
    beat: 1,
    text: 'x',
    flag: { rating: 'bad', reasons: [], note: 'stock opener' },
    at: '2026-11-24T20:00:00Z'
  })
  played = readSession(dir)
  // A session from before task 9, made by the situation pipeline: its turns have no scene plan and name no pipeline.
  situation = {
    ...played,
    session: { ...played.session, id: 'situation' },
    turns: played.turns.map((t) => {
      const { scene: _scene, ...plan } = asLogged(t.director.plan)
      const { pipeline: _pipeline, ...director } = t.director
      return { ...t, director: { ...director, plan } }
    })
  }
})

/** A writer that answers with the same two lines, and keeps the prompts it was sent. */
const writer =
  (seen: Prompt[]): Write =>
  async (prompt) => {
    seen.push(prompt)
    return {
      text: 'Vex: She\'s by the door with a coin walking her knuckles. "Who\'s the client?"\nNARRATION: The conduit buzzes overhead.',
      meta: { profile: 'writer', model: 'mock' }
    }
  }

describe('writer replay (Milestone 5 task 8)', () => {
  it('rebuilds a later turn’s writer prompt exactly as it was logged, and calls only the writer', async () => {
    const seen: Prompt[] = []
    const r = await replayTurn(content, played, 2, writer(seen), 3)
    expect(r.skipped).toBeUndefined()
    expect(r.drift).toEqual({ changed: [], gone: [] })
    expect(seen).toHaveLength(3)
    expect(r.samples[0]!.beats[0]).toEqual({ kind: 'narration', text: 'Vex is by the door with a coin walking her knuckles.' })
    expect(r.flags.get(1)).toEqual(['bad: stock opener'])
  })

  it('sends the logged prompt itself with --as-logged', async () => {
    const seen: Prompt[] = []
    const r = await replayTurn(content, played, 2, writer(seen), 1, played.flags, true)
    const call = played.calls.get(played.turns[1]!.writer.callId)!
    expect(seen[0]).toEqual(promptOf(played, call))
    expect(renderReplays(content, [r], { model: 'mock' })).toContain('Prompt: sent as logged.')
  })

  it('carries an earlier turn’s records, so a later turn knows what the player had heard', () => {
    const offer = { kind: 'offer' as const, term: 'term.1', what: 'forty a head, half up front', by: 'vex', at: 1, words: '' }
    const records = { ...played.bookkeeping[0]!.records, terms: [offer] }
    const log = { ...played, bookkeeping: [{ ...played.bookkeeping[0]!, turnId: played.turns[0]!.turnId, records }] }
    const scenario = toScenario(log, 2)
    expect(scenario.history[0]!.records?.terms).toEqual([offer])
    expect(scenarioState(content, scenario).scene!.terms.map((t) => t.what)).toEqual(['forty a head, half up front'])
  })

  it('samples scene turns across sessions, one each first, the same for the same seed, and none from another pipeline', () => {
    const other = { ...played, session: { ...played.session, id: 'other' } }
    const picks = sampleTurns([played, situation, other], 3, 7)
    expect(
      picks
        .map((p) => p.log.session.id)
        .slice(0, 2)
        .sort()
    ).toEqual([played.session.id, 'other'].sort())
    expect(picks.every((p) => p.log !== situation)).toBe(true)
    expect(sampleTurns([played, situation, other], 3, 7).map((p) => [p.log.session.id, p.turn])).toEqual(
      picks.map((p) => [p.log.session.id, p.turn])
    )
    expect(new Set(picks.map((p) => `${p.log.session.id}:${p.turn}`)).size).toBe(3)
  })

  it('finds the flagged turns, and leaves a turn from another pipeline out with the reason', async () => {
    expect(flaggedTurns(played)).toEqual([2])
    const r = await replayTurn(content, situation, 1, writer([]), 1)
    expect(r.skipped).toMatch(/situation/)
    expect(renderReplays(content, [r], { model: 'mock' })).toContain('Not replayed')
  })

  it('names the prompt sections the current code changed', () => {
    const was: Prompt = { system: 'Style.\n\n## Ada\nWalks a coin across her knuckles.', user: '# The player says or does\nHi.' }
    const now: Prompt = { system: 'Style.\n\n## Ada\nPlain.', user: '# The player says or does\nHi.' }
    expect(promptDrift(now, was)).toEqual({ changed: ['## Ada'], gone: ['## Ada'] })
  })

  it('marks a beat that carries three words of one prompt line, but not the player’s own words', () => {
    const prompt: Prompt = {
      system: '## Ada\nShe walks a coin across her knuckles while she listens.',
      user: '# The player says or does\nI ask about the brass washer in his pocket.'
    }
    const beats = [
      { kind: 'narration' as const, text: 'Ada has a coin walking her knuckles.' },
      { kind: 'narration' as const, text: 'Ben turns a brass washer in his pocket.' }
    ]
    expect(echoesOf(beats, prompt, [])).toEqual([
      { beat: 1, section: '## Ada', shared: ['coin', 'walking', 'knuckles'].map((w) => expect.stringContaining(w.slice(0, 4))) }
    ])
  })
})

// Milestone 6.5 revision 1C: the same draft through play's rewrite path, with and without the recitation check.
describe('writer replay, recitation compared', () => {
  const RECITED = 'Vex: "We met hauling his tool cart up the lower stairs six years ago."'
  /** Recites Vex's note about Brask in the draft; asked to rewrite, says it another way. */
  const reciting =
    (seen: Prompt[], draft = RECITED): Write =>
    async (prompt) => {
      seen.push(prompt)
      const rewrite = prompt.user.includes("says it in the brief's words")
      return { text: rewrite ? 'Vex: "Six years. I carried his cart up the stairs."' : draft, meta: { profile: 'writer', model: 'mock' } }
    }

  it('shows the rewrite with the check and the draft without it, from one draft and one rewrite call', async () => {
    const seen: Prompt[] = []
    const r = await replayTurn(content, played, 2, reciting(seen), 1, played.flags, false, false, {}, { recitation: true })
    const c = r.samples[0]!.recitation!
    expect(seen).toHaveLength(2)
    expect(c.with.rewritten).toBe(true)
    expect(c.with.problems[0]).toMatch(/says it in the brief's words/)
    expect(c.with.beats.map((b) => b.text)).toEqual(['Six years. I carried his cart up the stairs.'])
    expect(c.without).toEqual({ problems: [], beats: r.samples[0]!.beats, remaining: [], rewritten: false })
    const text = renderReplays(content, [r], { model: 'mock' })
    expect(text).toContain('| 1 | 1 | 1 | 0 | 1 |')
    expect(text).toContain('#### Shown with the recitation check (rewritten)')
    expect(text).toContain('#### Shown without the recitation check (the draft)')
  })

  it('makes no second call when the check finds nothing, and says the text is the same either way', async () => {
    const seen: Prompt[] = []
    const r = await replayTurn(
      content,
      played,
      2,
      reciting(seen, 'Vex: "Evening."'),
      1,
      played.flags,
      false,
      false,
      {},
      {
        recitation: true
      }
    )
    expect(seen).toHaveLength(1)
    expect(renderReplays(content, [r], { model: 'mock' })).toContain('Shown either way: the draft.')
  })

  it('hides which version is which when blind, and keys them at the end', async () => {
    const r = await replayTurn(content, played, 2, reciting([]), 1, played.flags, false, false, {}, { recitation: true })
    const text = renderReplays(content, [r], { model: 'mock', blind: true, seed: 3 })
    const body = text.split('## Key')[0]!
    expect(body).toContain('#### Version X')
    expect(body).toContain('#### Version Y')
    expect(body).not.toMatch(/recitation check \(|Sent back|Would be sent back|\(rewritten\)|\(the draft\)/)
    // The draft, word for word one of the versions, isn't printed above them.
    expect(body.match(/We met hauling his tool cart/g)).toHaveLength(1)
    expect(body).toContain('The draft is left out while reading blind')
    expect(text.split('## Key')[1]).toMatch(/Version X: with(out)? the recitation check/)
  })
})
