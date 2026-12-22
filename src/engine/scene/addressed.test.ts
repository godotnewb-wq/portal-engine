import { describe, expect, it } from 'vitest'
import type { GameState, Turn } from '@engine/state'
import { fixture, yardScene } from '@tests/fixture'
import { addressedIn, answersAsked, askedAbout, hasOwnTopic, toEveryone } from './addressed'
import { gatherScene } from './gather'
import { RawScenePlanSchema, sceneView, validateScenePlan } from './scenePlan'
import { buildSceneWriterPrompt } from './sceneWriter'

// Milestone 6.5 task 4 (turn walkthrough W5, W15): the turn starts from what the player did. Whoever the player
// addressed answers first, and a fact handed over answers something the player asked about.

const addressed = (input: string) => addressedIn(fixture, yardScene(), input)

const lastTurn = (state: GameState, beats: Turn['beats']): GameState => ({
  ...state,
  scene: {
    ...state.scene!,
    turns: [{ id: 't1', player: 'Evening.', beats, speakers: ['mara'], meters: {}, comfort: {}, at: 0 } as unknown as Turn]
  }
})

describe('who the player addresses', () => {
  it('is someone named at the start of a sentence or after a comma at its end, or turned to', () => {
    expect(addressed('Mara, is there a second ledger?')).toEqual(['mara'])
    expect(addressed('"Is there a second ledger, Mara?"')).toEqual(['mara'])
    expect(addressed('I turn to Tobin. "Long night?"')).toEqual(['tobin'])
    expect(addressed('I look at Mara and ask Tobin what he saw.')).toEqual(['mara', 'tobin'])
    expect(addressed('"Mara, Tobin: a word."')).toEqual(['mara', 'tobin'])
  })

  it('is no one when a name is only the subject or a possessive', () => {
    expect(addressed('Mara says the yard closes at ten.')).toEqual([])
    expect(addressed("I walk over to Mara's desk.")).toEqual([])
    expect(addressed('Evening, both. Busy night?')).toEqual([])
    expect(addressed('')).toEqual([])
  })
})

describe('what the turn asks about', () => {
  it('is the player’s words, without the names they called someone by or words with no topic', () => {
    const asked = askedAbout(fixture, yardScene(), 'I raise an eyebrow at Mara. "Who keeps the tallies?"', ['mara'])
    expect([...asked].sort()).toEqual(['keep', 'tally'])
    expect(answersAsked('The tallies are rounded in the Guild’s favor.', asked)).toBe(true)
    expect(answersAsked('Tobin was in the yard after closing', asked)).toBe(false)
  })

  it('takes in a question asked on screen last turn, and the people it named when the player says "she"', () => {
    const state = lastTurn(yardScene(), [
      { kind: 'dialogue', speaker: 'tobin', text: 'Who closed the gate tonight?' },
      { kind: 'narration', text: 'Tobin nods toward Mara at the desk.' }
    ])
    const asked = askedAbout(fixture, state, 'Do you think she knows?', [])
    expect(asked.has('gate')).toBe(true)
    expect(asked.has('mara')).toBe(true)
  })

  it('counts a fact about the time as answering a question about when', () => {
    expect(
      answersAsked('The lower level floods with the tide around midnight', askedAbout(fixture, yardScene(), 'When do we go?', []))
    ).toBe(true)
  })

  it('is nothing for a turn with no words that carry a topic, so nothing is filtered', () => {
    expect(askedAbout(fixture, yardScene(), 'Mara?', ['mara']).size).toBe(0)
  })

  it('finds no topic in a follow-up like "Then at least tell me why you won\u2019t" (2026-12-07: read as "least", "wo")', () => {
    expect(askedAbout(fixture, yardScene(), "Fine. Then at least tell me why you won't.", []).size).toBe(0)
    expect(hasOwnTopic(fixture, yardScene(), "Fine. Then at least tell me why you won't, Mara.")).toBe(false)
    expect(hasOwnTopic(fixture, yardScene(), 'Then tell me about the ledger.')).toBe(true)
  })
})

describe('the plan from the player’s action', () => {
  const check = (input: string, over: Record<string, unknown>, state: GameState = yardScene()) => {
    const raw = RawScenePlanSchema.parse(over)
    return validateScenePlan(fixture, state, raw, gatherScene(fixture, state, input), input)
  }

  it('puts whoever the player addressed in focus, first, answering the player', () => {
    const { plan, corrections } = check('Tobin, were you here after closing?', {
      focus: ['mara'],
      moments: [{ who: 'mara', lands: 'Tobin is asked, not her' }]
    })
    expect(plan.focus).toEqual(['tobin', 'mara'])
    expect(plan.addressed).toEqual(['tobin'])
    expect(plan.moments.map((m) => m.who)).toEqual(['tobin', 'mara'])
    expect(corrections).toContain('added tobin to focus: the player addressed them')
  })

  it('lets a moment leave out what someone wants', () => {
    const { plan } = check('Evening, Mara.', { focus: ['mara'], moments: [{ who: 'mara', lands: 'a friendly greeting' }] })
    expect(plan.moments).toEqual([{ who: 'mara', lands: 'a friendly greeting', wants: '' }])
  })

  // A fact in Mara's pool from an earlier subject (W1); what the player says now has nothing to do with it.
  const unrelated = (input: string, answer?: string) => {
    const state = yardScene()
    const gathered = gatherScene(fixture, state, input)
    gathered.pools['mara'] = [
      { id: 'knowledge.after-hours.1', text: 'Tobin was in the yard after closing', source: 'knowledge', unheard: true }
    ]
    const raw = RawScenePlanSchema.parse({
      focus: ['mara', 'tobin'],
      moments: [
        { who: 'mara', lands: 'a fair question' },
        { who: 'tobin', lands: 'asked about the carts' }
      ],
      draws_on: [
        {
          who: 'mara',
          facts: [
            answer ? { id: 'knowledge.after-hours.1', for: 'someone asks who stayed late', answers: answer } : 'knowledge.after-hours.1'
          ]
        }
      ]
    })
    return validateScenePlan(fixture, state, raw, gathered, input)
  }

  it('keeps a fact that answers what was asked', () => {
    const asked = check('Mara, was anyone in the yard after closing?', {
      focus: ['mara'],
      moments: [{ who: 'mara', lands: 'a fair question' }],
      draws_on: [{ who: 'mara', facts: ['knowledge.after-hours.1'] }]
    })
    expect(asked.plan.pools['mara']!.map((f) => f.id)).toEqual(['knowledge.after-hours.1'])
  })

  it('passes a relevant paraphrase from a second speaker only with the current request', () => {
    const ask = 'Tobin, did anybody stay late?'
    expect(unrelated(ask, ask).plan.pools.mara).toMatchObject([{ id: 'knowledge.after-hours.1' }])
    expect(unrelated(ask, 'Mara, what happened?').plan.pools.mara).toBeUndefined()
    expect(unrelated('Tobin, which yard handles freight?').plan.pools.mara).toBeUndefined()
    expect(unrelated('Tobin?').plan.pools.mara).toBeUndefined()
  })

  it('drops an unrelated fact held by someone the player didn’t address (W5)', () => {
    const { plan, corrections } = unrelated('Tobin, how much do the carts cost?')
    expect(plan.pools['mara']).toBeUndefined()
    expect(corrections).toContain('mara can\'t draw on "knowledge.after-hours.1": nothing in it answers what was asked')
    expect(plan.asked).toEqual(expect.arrayContaining(['cart', 'cost']))
  })

  // Decided 2026-12-06: 23 of the 39 facts dropped in m65-task4-scored were the addressed person's own.
  it('never drops a fact held by the person the player addressed, or by anyone when the player asks the group', () => {
    expect(unrelated('Mara, how much do the carts cost?').plan.pools['mara']!.map((f) => f.id)).toEqual(['knowledge.after-hours.1'])
    const group = unrelated('Anything else we should know about the carts?')
    expect(group.plan.toEveryone).toBe(true)
    expect(group.plan.pools['mara']!.map((f) => f.id)).toEqual(['knowledge.after-hours.1'])
  })
})

describe('a question to everyone', () => {
  it('is a question with a word for the group and no one named', () => {
    expect(toEveryone('Anything else we should know before we go down there?', [])).toBe(true)
    expect(toEveryone('Do you two know the way?', [])).toBe(true)
    expect(toEveryone("We'll take it.", [])).toBe(false)
    expect(toEveryone('Mara, should we go?', ['mara'])).toBe(false)
  })
})

// Milestone 6.5 task 5 (decided 2026-12-08 after a wording test): the facts on hand reach the writer set apart, each
// with what it is for, as the director gives it.
describe('the facts on hand in the writer’s brief', () => {
  const ASK = 'Mara, was anyone in the yard after closing?'
  const plan = (fact: string | { id: string; for: string }) => {
    const state = yardScene()
    const gathered = gatherScene(fixture, state, ASK)
    gathered.pools['mara'] = [{ id: 'knowledge.after-hours.1', text: 'Tobin was in the yard after closing', source: 'card', unheard: true }]
    const raw = RawScenePlanSchema.parse({
      focus: ['mara'],
      moments: [{ who: 'mara', lands: 'a fair question' }],
      draws_on: [{ who: 'mara', facts: [fact] }],
      details: [{ who: 'mara', text: 'the gate: locked at nine' }]
    })
    const { plan } = validateScenePlan(fixture, state, raw, gathered, ASK)
    return { state, plan: sceneView(plan) }
  }

  it('keeps what the director says a fact is for, as the words after "If"', () => {
    const { plan: p } = plan({ id: 'knowledge.after-hours.1', for: 'If someone asks who was in the yard.' })
    expect(p.pools['mara']).toContainEqual(
      expect.objectContaining({ id: 'knowledge.after-hours.1', for: 'someone asks who was in the yard' })
    )
    // A bare id, as older replies give it, has none.
    expect(plan('knowledge.after-hours.1').plan.pools['mara']!.find((f) => f.id === 'knowledge.after-hours.1')!.for).toBeUndefined()
  })

  it('sets them apart, on that condition, and leaves the director’s details with the person', () => {
    const { state, plan: p } = plan({ id: 'knowledge.after-hours.1', for: 'someone asks who was in the yard' })
    const user = buildSceneWriterPrompt(fixture, state, p, ASK).user
    expect(user).toContain(
      '# What they know, if it comes up (background: most turns use none of it; a fact is said only when the conversation asks for it)\n- If someone asks who was in the yard, Mara knows: Tobin was in the yard after closing.'
    )
    expect(user).toContain('May draw on, if a line needs it: the gate: locked at nine.')
    expect(user).not.toContain('[new to the player]')
    const bare = plan('knowledge.after-hours.1')
    expect(buildSceneWriterPrompt(fixture, bare.state, bare.plan, ASK).user).toContain('- Mara knows: Tobin was in the yard after closing.')
  })
})
