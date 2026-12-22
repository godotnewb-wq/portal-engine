import { describe, expect, it } from 'vitest'
import { applyRecords, applyTurn, buildSceneDirectorPrompt, planBookkeeping, parseReply } from '@engine/scene'
import { applySummaries, buildMemoryPrompt, readAudit } from '@engine/relationships'
import {
  BookkeepingSchema,
  createInitialState,
  personalKnowledge,
  SAVE_VERSION,
  SaveFileSchema,
  startScene,
  type GameState
} from '@engine/state'
import type { Pack } from '@engine/pack'
import { turnPlan } from '../scenePlan'
import { barScene, content } from './support'

// 9b.5. Expected recipients and meanings are written independently of the bench evaluator.
// The model can link several phrases. Only the engine can determine who received them.
const reload = (state: GameState) =>
  SaveFileSchema.parse(
    JSON.parse(
      JSON.stringify({
        version: SAVE_VERSION,
        pack: content.manifest,
        savedAt: 'now',
        state
      })
    )
  ).state
const say = (speaker: string, text: string) => ({ kind: 'dialogue' as const, speaker, text })
const offer = 'A Grid agent wants to buy my filter plans.'
const answer = "I haven't turned them down."
const tell = (extra: object = {}) =>
  reload(
    applyRecords(
      applyTurn(content, barScene(), {
        id: 't1',
        input: 'Tell me about the offer.',
        plan: turnPlan(),
        tags: parseReply('', []).tags,
        dice: 1,
        beats: [say('brask', offer), say('vex', 'Another round?'), say('brask', answer)]
      }),
      BookkeepingSchema.parse({
        source: 'bookkeeper',
        private: [{ at: 1, to: ['player'], words: offer }],
        out: [{ secret: 'brask.landlord-offer', at: 1, words: offer, by: 'brask', how: 'confirmed', to: [] }],
        ...extra
      })
    )
  )
const close = (s: GameState, reply: object) => {
  const result = readAudit(content, s, JSON.stringify(reply))
  return { state: reload(applySummaries(content, s, [], result.outcome!).state), problems: result.problems }
}
const account = (s: GameState, id: string) => personalKnowledge(content, s, id).find((k) => k.entry.id === 'offer')?.account
const combined = { marks: [{ id: 'm1', at: ['t1.1', 't1.3'], degree: 'said' }] }

it('9d · a recovered secret needs an unambiguous answer and the question audience survives reload', () => {
  const state = reload(
    applyTurn(content, barScene(), {
      id: 'answer',
      input: 'Has the Grid made you an offer for the filter?',
      beats: [say('brask', 'They did.'), say('brask', answer)],
      plan: turnPlan(),
      records: BookkeepingSchema.parse({ source: 'bookkeeper', private: [{ at: 'player', to: ['brask'] }] }),
      tags: parseReply('', []).tags,
      dice: 1
    })
  )
  const missed = { entry: 'offer', context: ['t1.p'], at: ['t1.1', 't1.2'], degree: 'said' }
  expect(close(state, {}).problems.join(' ')).toContain('related entry offer')
  for (const possible of [true, undefined]) {
    const rejected = close(state, { missed: [{ ...missed, alternative_possible: possible }] })
    expect(account(rejected.state, 'player')).toBeUndefined()
    expect(rejected.problems.join(' ')).toContain('alternative_possible')
  }
  const ok = close(state, { missed: [{ ...missed, alternative_possible: false }] })
  expect(account(ok.state, 'player')).toMatchObject({ source: 'brask', degree: 'said', basis: 'report' })
  for (const id of ['vex', 'oria-senn']) expect(account(ok.state, id)).toBeUndefined()
})

describe('9b.5 · hearing a disclosure, saving and retelling it', () => {
  it('requires all the evidence and keeps the original account through a later authorized retelling', () => {
    const spoken = tell()
    const director = buildSceneDirectorPrompt(content, spoken, 'Vex, what do you think?').user
    expect(director).toContain('Turn 1: 1 heard only by player, brask')
    expect(director).not.toContain('1 heard only by player, brask, vex')
    expect(buildMemoryPrompt(content, spoken, 'vex').user).not.toContain(offer)
    const first = close(spoken, combined)
    expect(first.problems).toEqual([])
    expect(account(first.state, 'player')).toMatchObject({
      version: 1,
      source: 'brask',
      basis: 'report',
      degree: 'said',
      meaning: 'A Grid agent has offered to buy Brask’s filter design. Brask has not said no.'
    })
    for (const id of ['vex', 'oria-senn']) expect(account(first.state, id)).toBeUndefined()
    const next = startScene(content, first.state, 'sump-lantern', ['vex'], 'retelling')
    const input = 'Brask told me the Grid offered to buy his filter design and he has yet to refuse.'
    const told = applyRecords(
      applyTurn(content, next, {
        id: 't2',
        input,
        beats: [say('vex', 'I see.')],
        plan: turnPlan(),
        tags: parseReply('', []).tags,
        dice: 1
      }),
      BookkeepingSchema.parse({
        source: 'bookkeeper',
        out: [{ secret: 'brask.landlord-offer', at: 'player', words: input, by: 'player', how: 'confirmed', to: ['vex'] }]
      })
    )
    const second = close(told, { marks: [{ id: 'm1', degree: 'said' }] })
    expect(second.problems).toEqual([])
    expect(account(second.state, 'player')).toEqual(account(first.state, 'player'))
    expect(account(second.state, 'vex')).toMatchObject({ source: 'player', version: 1, basis: 'report', degree: 'said' })
    expect(account(second.state, 'oria-senn')).toBeUndefined()
    expect(second.state.knowledge.changes).toEqual([])
  })

  it('cannot silently turn two partial judgments into full knowledge', () => {
    const result = close(tell(), {
      marks: [{ id: 'm1', degree: 'part', words: offer }],
      missed: [{ entry: 'offer', degree: 'part', words: answer, at: 't1.3' }]
    })
    expect(account(result.state, 'player')).toBeUndefined()
  })

  it('rejects a second speaker, reordered, missing or unrelated passages and speculative support', () => {
    for (const at of [['t1.1', 't1.2'], ['t1.3', 't1.1'], ['t1.1', 't1.4'], ['t1.3'], []]) {
      const result = close(tell(), { marks: [{ id: 'm1', degree: 'said', at }] })
      expect(result.problems.length).toBeGreaterThan(0)
      expect(account(result.state, 'player')).toBeUndefined()
    }
    const guess = tell({ theories: [{ at: 3, by: 'brask', words: answer }] })
    expect(account(close(guess, combined).state, 'player')).toBeUndefined()
  })
})

it('9b.5 · an empty bookkeeper cannot broadcast the answer to a private question', () => {
  const state = barScene()
  const answer = 'The Saints stopped Sef on a tip.'
  const publicLine = 'The card game is starting.'
  const turn = {
    id: 't1',
    input: 'I whisper to Vex, "What happened with Sef?"',
    plan: turnPlan({ private: [{ who: 'player', to: ['vex'], what: 'asks about Sef' }] }),
    tags: parseReply('', []).tags,
    dice: 1,
    beats: [say('vex', answer), say('brask', publicLine)]
  }
  const played = reload(applyTurn(content, state, { ...turn, records: planBookkeeping(content, state, turn) }))
  for (const id of ['brask', 'oria-senn']) {
    const prompt = buildMemoryPrompt(content, played, id).user
    expect(prompt).not.toContain(answer)
    expect(prompt).toContain(publicLine)
  }
  const { state: saved } = close(played, { missed: [{ entry: 'sef-tip', at: 't1.1', degree: 'said' }] })
  expect(saved.knowledge.accounts.filter((a) => a.entry === 'sef-tip').map((a) => a.person)).toEqual(['player'])
})

it('9b.5 · false advice from a speaker outside the tide audience cannot change the crossing', () => {
  // The shipped tide is common knowledge. Narrow only this test's audience and keep the actual conditions.
  const pack: Pack = {
    ...content,
    knowledge: content.knowledge!.map((e) => (e.id === 'tide' ? { ...e, audience: { ...e.audience, common: false } } : e))
  }
  const state = startScene(pack, createInitialState(pack, 31), 'sump-lantern', ['vex', 'dunmar'], 'advice')
  expect(personalKnowledge(pack, state, 'vex').some((k) => k.entry.id === 'tide')).toBe(false)
  const text = 'The lower level of Pump Station Nine stays dry until dawn. Cross at three.'
  const spoken = applyRecords(
    applyTurn(pack, state, {
      id: 't1',
      input: 'When do we cross?',
      beats: [say('vex', text)],
      plan: turnPlan(),
      tags: parseReply('', []).tags,
      dice: 1
    }),
    BookkeepingSchema.parse({ source: 'bookkeeper' })
  )
  const saved = reload(
    applySummaries(pack, spoken, [], {
      marks: [{ entry: 'tide', passage: 't1.1', degree: 'said', from: 'missed' }],
      settled: [],
      problems: [],
      admissions: [
        {
          text,
          short: 'Dry until dawn',
          how: 'firsthand',
          support: ['experience'],
          passage: 't1.1',
          compared: ['tide'],
          conflicts: ['tide'],
          ties: { people: [], places: ['pump-station-nine'], groups: [] },
          keywords: ['dry']
        }
      ]
    }).state
  )
  expect(saved.knowledge.changes).toEqual([])
  expect(saved.knowledge.accounts).toEqual([])
  const next = startScene(pack, saved, 'pump-station-nine', ['vex'], 'stairs')
  expect(buildSceneDirectorPrompt(pack, next, 'We cross the lower level at three.').user).toContain('including 03:00')
})
