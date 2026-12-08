import { describe, expect, it } from 'vitest'
import type { CheckResult } from '@engine/rules'
import type { GameState, Turn } from '@engine/state'
import { fixture, yardScene } from '@tests/fixture'
import { scenePlan } from '@tests/scenePlan'
import { parseReply } from './beats'
import { settlePlan } from './plan'
import { recentlyUsed, repeatProblems, usageOf } from './repeats'
import { buildSceneWriterPrompt } from './sceneWriter'
import { applyTurn } from './turn'
import { sceneSpeakers } from './writerParts'

// Redesign step 2 (scene system redesign.md §5): what is live each turn, and how strongly. Which secrets and ties
// can press is the scene plan's (scenePlan.test.ts, gather.test.ts); these are the rules every plan shares.
const ASK = 'Mara, is there a second ledger?'
const rolled = (degree: CheckResult['degree']) => ({ degree, natural: 10, total: 10, dc: 10 }) as CheckResult
const withScene = (state: GameState, over: Partial<NonNullable<GameState['scene']>>): GameState => ({
  ...state,
  scene: { ...state.scene!, ...over }
})
/** Mara keeping her ledger live; `read`, Tobin's reading check on her, when given. */
const ledger = (state: GameState, read?: CheckResult['degree']) => {
  const { plan } = scenePlan(fixture, state, ASK, {
    player_action: { doing: 'asks Mara about a second ledger', uncertain: false },
    checks: read ? [{ id: 'read', who: 'tobin', skill: 'notice', target: 'mara', stakes: 'sees Mara is hiding something' }] : [],
    focus: ['mara'],
    moments: [{ who: 'mara', lands: 'the question she dreads', wants: 'to close it down' }],
    pressures: [{ who: 'mara', kind: 'secret', secret: 'mara.two-books', touched: 'second ledger', approach: 'lie' }]
  })
  return settlePlan(fixture, state, { ...plan, checks: plan.checks.map((c) => ({ ...c, result: rolled(read!) })) })
}

describe('a kept secret’s tell', () => {
  it('suppresses a deflection tell until the player touches the secret', () => {
    const state = yardScene()
    const original = ledger(state)
    const deflect = { ...original, pressures: original.pressures.map((p) => ({ ...p, approach: 'deflect' as const })) }
    expect(buildSceneWriterPrompt(fixture, state, deflect, 'When do we leave?').user).not.toContain('Show it;')
    expect(buildSceneWriterPrompt(fixture, state, deflect, ASK).user).toContain('Show it;')
  })

  it('shows the first time, then again only when someone else’s check succeeds', () => {
    const state = yardScene()
    const first = ledger(state)
    expect(first.speakers[0]).toMatchObject({ kept: ['mara.two-books'], tell: 'Gives exact numbers' })
    const after = applyTurn(fixture, state, {
      id: 't1',
      input: ASK,
      plan: first,
      beats: [],
      tags: parseReply('', []).tags,
      dice: state.dice
    })
    expect(after.scene!.tells).toEqual(['mara.two-books'])
    const again = ledger(after)
    expect(again.speakers[0]!.tell).toBeUndefined()
    expect(buildSceneWriterPrompt(fixture, after, again, ASK).user).toMatch(
      /Underneath, Mara is keeping something: [^\n]* It doesn't show\./
    )
    expect(ledger(after, 'success').speakers[0]!.tell).toBe('Gives exact numbers')
    expect(ledger(after, 'failure').speakers[0]!.tell).toBeUndefined()
  })

  // Milestone 6.5 task 4 (2026-12-07): a failed lie, turned around from the director's success, came out as the smooth
  // lie. Code says what it looks like: unconvincing, the tell plain, the secret still kept.
  it('always shows on a failed lie, and the writer is told the lie doesn’t hold', () => {
    const state = yardScene()
    const lie = (s: GameState, degree: CheckResult['degree']) => {
      const { plan } = scenePlan(fixture, s, ASK, {
        player_action: { doing: 'asks Mara about a second ledger', uncertain: false },
        checks: [
          { id: 'lie', who: 'mara', skill: 'bluff', difficulty: 'routine', stakes: 'Mara keeps the second ledger out of it, smoothly.' }
        ],
        focus: ['mara'],
        moments: [{ who: 'mara', lands: 'the question she dreads' }],
        pressures: [{ who: 'mara', kind: 'secret', secret: 'mara.two-books', touched: 'second ledger', approach: 'lie' }]
      })
      return settlePlan(fixture, s, { ...plan, checks: plan.checks.map((c) => ({ ...c, result: rolled(degree) })) })
    }
    // Shown once already: a successful lie keeps it hidden, a failed one shows it.
    const after = withScene(state, { tells: ['mara.two-books'] })
    expect(lie(after, 'success').speakers[0]!.tell).toBeUndefined()
    const failed = lie(after, 'failure')
    expect(failed.speakers[0]!.tell).toBe('Gives exact numbers')
    const user = buildSceneWriterPrompt(fixture, after, failed, ASK).user
    expect(user).toContain(
      "- Mara fails: the lie doesn't hold. It comes out unconvincing, and the tell shows plainly: gives exact numbers. Mara still never says the hidden part. Nobody remarks on it unless their check to read Mara succeeded."
    )
    expect(user).not.toContain('This does not happen: Mara keeps')
  })
})

describe('the repetition tracker', () => {
  const turn = (beats: Turn['beats']): Turn => ({ id: 'old', player: 'Hm.', beats, checks: [], speakers: [] })
  const lately = withScene(yardScene(), {
    turns: [
      turn([
        { kind: 'dialogue', speaker: 'mara', text: 'We do this by the book.' },
        { kind: 'narration', text: 'Tobin polishes his plates with a rag.' }
      ])
    ]
  })

  it('lists what each character used in the last turns, and gives it to the writer', () => {
    expect(recentlyUsed(fixture, lately.scene!)).toEqual({
      mara: { slang: ['by the book'], gestures: [] },
      tobin: { slang: [], gestures: ['polishes his plates with a rag'] }
    })
    const { plan } = scenePlan(fixture, lately, 'Tobin, who came by?', {
      focus: ['tobin', 'mara'],
      moments: [
        { who: 'tobin', lands: 'a question', wants: 'to get it dropped' },
        { who: 'mara', lands: 'a dodge', wants: 'to catch him out' }
      ]
    })
    expect(buildSceneWriterPrompt(fixture, lately, plan, 'Tobin, who came by?').user).toMatch(
      /# Used already: [^\n]*\n- Mara: "by the book"\n- Tobin: polishes his plates with a rag/
    )
  })

  it('lets one repeat through and sends two or more back', () => {
    const speakers = sceneSpeakers(fixture, lately)
    const recent = recentlyUsed(fixture, lately.scene!)
    const once = parseReply('Mara: "By the book, then."\nNARRATION: The lamp hisses.', speakers)
    expect(repeatProblems(fixture, once, recent)).toEqual([])
    const twice = parseReply('Mara: "By the book, then."\nNARRATION: Tobin polishes his plates again.', speakers)
    expect(repeatProblems(fixture, twice, recent).map((p) => [p.kind, p.beat, p.text])).toEqual([
      ['repeated', 1, 'by the book'],
      ['repeated', 2, 'Tobin polishes his plates again']
    ])
  })

  it('counts slang and gestures for the metrics', () => {
    const usage = usageOf(fixture, [
      { kind: 'dialogue', speaker: 'mara', text: 'By the book. Who keeps skimming the tallies?' },
      { kind: 'dialogue', speaker: 'tobin', text: 'I could not say, miss.' },
      { kind: 'narration', text: 'Tobin polishes his plates.' }
    ])
    expect(usage).toEqual({
      slang: [{ beat: 1, speaker: 'mara', terms: ['by the book'] }],
      gestures: [{ beat: 3, who: 'tobin', gesture: 'polishes his plates' }]
    })
  })
})
