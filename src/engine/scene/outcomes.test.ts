import { describe, expect, it } from 'vitest'
import { EntrySchema, type Entry } from '@engine/knowledge'
import type { Pack } from '@engine/pack'
import type { CheckResult } from '@engine/rules'
import { applySummaries } from '@engine/relationships'
import {
  BookkeepingSchema,
  createInitialState,
  knowledgePool,
  personalKnowledge,
  SaveFileSchema,
  SAVE_VERSION,
  startScene,
  type GameState
} from '@engine/state'
import { fixture } from '@tests/fixture'
import { scenePlan, turnPlan } from '@tests/scenePlan'
import { parseReply } from './beats'
import { gatherScene } from './gather'
import { outcomeLines, outcomeLookup } from './outcomes'
import { buildSceneDirectorPrompt } from './sceneDirector'
import { buildSceneWriterPrompt } from './sceneWriter'
import { applyTurn, cutTurn } from './turn'
import { type Settlement, type TurnPlan } from './planShape'

// World facts for the director (knowledge pool design §5.3, §9; Milestone 6.6 task 5): what governs an outcome whether
// or not anyone present knows it, the rumors tied to it, and the director settling one an outcome rests on.

const place = fixture.manifest.start.location
const entry = (e: object): Entry => EntrySchema.parse({ version: 1, origin: 'authored', keywords: [], ...e })
const CHAIN = 'The yard gate is chained after dark.'
const BOARD = 'Dockhands say a cache is hidden under the loose board behind the shed.'
const pack: Pack = {
  ...fixture,
  knowledge: [
    ...(fixture.knowledge ?? []),
    entry({
      id: 'gate-chain',
      kind: 'fact',
      short: 'Gate chained at night',
      text: CHAIN,
      ties: { places: [place] },
      audience: { people: ['tobin'] },
      conditions: 'Tobin carries the only key.'
    }),
    entry({
      id: 'loose-board',
      kind: 'rumor',
      short: 'A cache under the board',
      text: BOARD,
      ties: { places: [place] },
      keywords: ['cache', 'board'],
      audience: { people: ['mara'] },
      hint: 'false: the cache was moved last spring'
    }),
    entry({
      id: 'ferry-strike',
      kind: 'fact',
      short: 'Ferry crews on strike',
      text: 'The ferry crews are on strike this week.',
      ties: { places: ['elsewhere'] },
      keywords: ['ferry'],
      audience: { common: true }
    }),
    entry({
      id: 'tolls',
      kind: 'fact',
      short: 'Tolls doubled',
      text: 'River tolls doubled this season.',
      ties: {},
      keywords: ['tolls'],
      audience: { common: true }
    })
  ]
}
const yard = (): GameState => startScene(pack, createInitialState(pack, 1), place, ['mara', 'tobin'], 'night')
const lookup = (state: GameState, input: string) => outcomeLookup(pack, state, input, new Set())
const LIFT = 'I pry up the loose board behind the shed.'
const focus = (...who: string[]) => ({
  player_action: { doing: 'pries up the board', uncertain: false },
  focus: who,
  moments: who.map((w) => ({ who: w, lands: 'watches', wants: '' }))
})
/** Plays a turn with this plan. */
const played = (
  state: GameState,
  plan: TurnPlan,
  input = LIFT,
  cut?: number,
  records = BookkeepingSchema.parse({ source: 'bookkeeper' })
) => {
  const written = {
    id: `t${state.scene!.turns.length + 1}`,
    input,
    plan,
    beats: [
      { kind: 'narration' as const, text: 'The board comes up.' },
      { kind: 'narration' as const, text: 'Dust, and nothing else.' }
    ],
    tags: parseReply('', []).tags,
    dice: 1,
    records
  }
  return applyTurn(pack, state, cut ? cutTurn(pack, written, cut) : written)
}
const settleBoard = (over: Partial<Settlement> = {}): Settlement => ({
  ref: 'rumor.loose-board',
  entry: 'loose-board',
  version: 1,
  text: BOARD,
  result: 'disproved',
  reason: 'the cache was moved last spring',
  ...over
})
const reload = (state: GameState): GameState =>
  SaveFileSchema.parse(JSON.parse(JSON.stringify({ version: SAVE_VERSION, pack: pack.manifest, savedAt: 'now', state }))).state

describe("the director's outcome lookup", () => {
  it("gives this place's facts whether or not anyone present knows them, with their conditions, and its rumors marked unsettled", () => {
    const items = lookup(yard(), 'I look around.')
    const lines = outcomeLines(items)
    expect(lines.facts).toContain(`- [fact.gate-chain] ${CHAIN} Conditions: Tobin carries the only key.`)
    expect(lines.rumors).toEqual([`- [rumor.loose-board] ${BOARD} Unsettled. Author's note: false: the cache was moved last spring`])
    // No secret, nothing tied elsewhere that nobody asked about.
    expect(items.map((i) => i.ref)).not.toContain('fact.ferry-strike')
    expect(JSON.stringify(items)).not.toContain('let someone into the yard')
  })

  it('brings in what the player asks about when it is tied to the moment or to nothing, never elsewhere alone', () => {
    const refs = lookup(yard(), 'Are the ferry crews still out, and what about the tolls?').map((i) => i.ref)
    expect(refs).toContain('fact.tolls')
    expect(refs).not.toContain('fact.ferry-strike')
  })

  it('takes at most the ruleset’s count beyond this place’s own', () => {
    const tight = { ...pack, ruleset: { ...pack.ruleset, scene: { ...pack.ruleset.scene, outcomeFacts: 0 } } }
    const refs = outcomeLookup(tight, yard(), 'And the tolls?', new Set()).map((i) => i.ref)
    expect(refs).toContain('fact.gate-chain')
    expect(refs).not.toContain('fact.tolls')
  })

  it("reaches the director only: never a character's sheet, the writer or the briefs", () => {
    const state = yard()
    const director = buildSceneDirectorPrompt(pack, state, LIFT)
    expect(director.user).toContain('# Rumors tied to this')
    expect(director.user).toContain('the cache was moved last spring')
    expect(director.system).not.toContain('the cache was moved last spring')
    const writer = buildSceneWriterPrompt(pack, state, turnPlan(), LIFT)
    expect(JSON.stringify(writer)).not.toContain('the cache was moved')
    expect(JSON.stringify(writer)).not.toContain('Tobin carries the only key')
  })
})

describe('settling a rumor an outcome rests on', () => {
  it('takes an unsettled rumor from the lookup, true or false with a reason, and links only a check of this turn', () => {
    const { plan, corrections } = scenePlan(pack, yard(), LIFT, {
      ...focus('mara'),
      settle: [
        { rumor: 'rumor.loose-board', true: 'false', reason: 'the cache was moved last spring', check: 'c9' },
        { rumor: 'fact.gate-chain', true: true, reason: 'x' },
        { rumor: 'rumor.nothing', true: true, reason: 'x' },
        { rumor: 'loose-board', reason: 'no answer' }
      ]
    })
    expect(plan.settle).toEqual([settleBoard()])
    expect(corrections).toEqual(
      expect.arrayContaining([
        `settling "rumor.loose-board": "c9" isn't one of this turn's checks; not linked`,
        'settling "fact.gate-chain": a fact, not a rumor',
        'settling "rumor.nothing": not one of the rumors tied to this turn',
        'settling "loose-board": no true or false given'
      ])
    )
  })

  it('gives a rumor first heard in this scene a scene reference, when its words were said here', () => {
    const state = played(yard(), turnPlan(), 'Tobin, is it true the night watchman sleeps in the shed?')
    const { plan, corrections } = scenePlan(pack, state, 'I sneak past the shed.', {
      ...focus('mara'),
      settle: [
        { rumor: 'new', true: true, reason: 'his snoring carries', says: 'the night watchman sleeps in the shed' },
        { rumor: 'new', true: true, reason: 'x', says: 'the river spirits guard the docks' }
      ]
    })
    expect(plan.settle).toEqual([
      { ref: 'said.2.1', text: 'the night watchman sleeps in the shed', result: 'confirmed', reason: 'his snoring carries' }
    ])
    expect(corrections).toContain(`settling "new": "the river spirits guard the docks" wasn't said in this scene`)
  })

  it('keeps the note on its turn through a reload, so later turns keep to it and cannot settle it again', () => {
    const state = reload(played(yard(), turnPlan({ settle: [settleBoard()] })))
    expect(state.scene!.turns[0]!.settled).toEqual([settleBoard()])
    const items = gatherScene(pack, state, 'Check under the board again.').outcomes
    expect(outcomeLines(items).rumors).toEqual([
      `- [rumor.loose-board] ${BOARD} Settled this scene: false (the cache was moved last spring). Keep to it.`
    ])
    const again = scenePlan(pack, state, 'Again.', { ...focus('mara'), settle: [{ rumor: 'rumor.loose-board', true: true, reason: 'x' }] })
    expect(again.plan.settle).toBeUndefined()
    expect(again.corrections).toContain('settling "rumor.loose-board": settled already; it stays as it was')
  })

  it('drops a settlement on a cut turn unless it rests on a check whose result still shows', () => {
    const rolled = { degree: 'success', natural: 15, total: 15, dc: 10 } as CheckResult
    const check = {
      id: 'c1',
      who: 'player',
      skill: 'notice',
      difficulty: 'routine',
      stakes: 'Kit finds the cache.',
      result: rolled,
      line: 'notice'
    }
    const plan = turnPlan({
      checks: [check] as never,
      settle: [settleBoard({ check: 'c1' }), settleBoard({ ref: 'said.1.1', entry: undefined, version: undefined })]
    })
    const shows = BookkeepingSchema.parse({ source: 'bookkeeper', checks: [{ id: 'c1', shown: 'happens' }] })
    expect(played(yard(), plan, LIFT, 1, shows).scene!.turns[0]!.settled).toEqual([settleBoard({ check: 'c1' })])
    expect(played(yard(), plan, LIFT, 1).scene!.turns[0]!.settled).toBeUndefined()
    expect(played(yard(), plan).scene!.turns[0]!.settled).toHaveLength(2)
  })
})

describe("a settlement at the scene's close", () => {
  it('changes the world once, while those who heard the rumor keep their report', () => {
    const disproved = applySummaries(pack, played(yard(), turnPlan({ settle: [settleBoard()] })), []).state
    const board = knowledgePool(pack, disproved).current.get('loose-board')!
    expect(board).toMatchObject({ version: 2, kind: 'rumor', settlement: { result: 'disproved', scope: place } })
    expect(personalKnowledge(pack, disproved, 'mara')).toContainEqual(
      // Disproved, it stays talk with its audience (task 7): Mara still repeats it.
      expect.objectContaining({ say: BOARD, account: expect.objectContaining({ basis: 'report' }) })
    )
    const next = startScene(pack, disproved, place, ['mara', 'tobin'], 'later')
    expect(outcomeLines(outcomeLookup(pack, next, LIFT, new Set())).rumors).toEqual([
      `- [rumor.loose-board] ${BOARD} Settled before: false (the cache was moved last spring). Keep to it.`
    ])

    const confirmed = applySummaries(pack, played(yard(), turnPlan({ settle: [settleBoard({ result: 'confirmed' })] })), []).state
    expect(knowledgePool(pack, confirmed).current.get('loose-board')).toMatchObject({ version: 2, kind: 'fact' })
    expect(personalKnowledge(pack, confirmed, 'mara').find((k) => k.entry.id === 'loose-board')?.account.version).toBe(1)
    expect(personalKnowledge(pack, confirmed, 'player').find((k) => k.entry.id === 'loose-board')).toBeUndefined()
  })

  it('keeps a stable record of a rumor first heard here, a fact when true and a disproved rumor when false, that no one knows yet', () => {
    const heard = (result: Settlement['result']) =>
      turnPlan({ settle: [{ ref: 'said.1.1', text: 'The night watchman sleeps in the shed.', result, reason: 'snoring' }] })
    const yes = applySummaries(pack, played(yard(), heard('confirmed')), []).state
    expect(yes.knowledge.changes).toEqual([
      expect.objectContaining({
        id: 'night-said-1-1',
        kind: 'fact',
        text: 'The night watchman sleeps in the shed.',
        ties: expect.objectContaining({ places: [place] })
      })
    ])
    expect(personalKnowledge(pack, yes, 'mara').map((k) => k.entry.id)).not.toContain('night-said-1-1')
    // Settled false, it keeps a record too (§5.3, task 9a): the claim can't reopen, and proof of it has a target.
    const no = applySummaries(pack, played(yard(), heard('disproved')), []).state
    expect(no.knowledge.changes).toEqual([
      expect.objectContaining({ id: 'night-said-1-1', kind: 'rumor', settlement: expect.objectContaining({ result: 'disproved' }) })
    ])
    expect(personalKnowledge(pack, no, 'mara').map((k) => k.entry.id)).not.toContain('night-said-1-1')
  })
})
