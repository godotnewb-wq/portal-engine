import { describe, expect, it } from 'vitest'
import { fixture, yardScene } from '@tests/fixture'
import { scenePlan } from '@tests/scenePlan'
import { canSay, sceneFacts } from './facts'
import { turnText } from './sceneText'

// What the scene's facts are and who may say them (director writer review, option B, 2026-11-07), and two rules the
// director's plan shares with the one before it (moved here from the situation plan's tests, Milestone 5 task 9).
describe('facts and who may say them', () => {
  it('gives every piece of knowledge and every secret an id, owned by its character', () => {
    const state = yardScene()
    const facts = sceneFacts(fixture, state)
    expect(facts.map((f) => f.id).sort()).toEqual(['knowledge.after-hours.1', 'mara.two-books', 'tobin.after-closing'])
    const known = facts.find((f) => f.id === 'knowledge.after-hours.1')!
    expect(canSay(state.scene!, known, 'mara')).toBe(true)
    expect(canSay(state.scene!, known, 'tobin')).toBe(false)
    expect(canSay({ ...state.scene!, told: ['knowledge.after-hours.1'] }, known, 'tobin')).toBe(true)
  })
})

describe('the plan', () => {
  // Round 0, F4: 22 of 22 checks were the player's Empathy, rolled whatever the player did.
  it('keeps a player check only when the player is attempting something uncertain', () => {
    const plan = (uncertain: boolean) => ({
      player_action: { doing: uncertain ? 'watches Tobin closely' : 'asks Tobin who came by', uncertain },
      checks: [{ id: 'read', who: 'player', skill: 'notice', difficulty: 'tough', stakes: 'notice Tobin humming' }],
      focus: ['tobin'],
      moments: [{ who: 'tobin', lands: 'a question', wants: 'to answer' }]
    })
    const talking = scenePlan(fixture, yardScene(), 'Tobin, who came by?', plan(false))
    expect(talking.plan.checks).toEqual([])
    expect(talking.corrections).toContain('dropped the player check: the player action is not an uncertain attempt')
    expect(scenePlan(fixture, yardScene(), 'I watch Tobin closely.', plan(true)).plan.checks.map((c) => c.id)).toEqual(['read'])
  })
})

describe('the scene so far', () => {
  it('shows past lines in quotes, under the name the writer uses', () => {
    const turn = {
      id: 't',
      player: 'Hello.',
      beats: [
        { kind: 'dialogue' as const, speaker: 'mara', text: 'Evening.' },
        { kind: 'dialogue' as const, speaker: 'clerk', text: 'Next.' }
      ],
      checks: [],
      speakers: [],
      texture: []
    }
    expect(turnText(fixture, 'Ada', turn)).toMatch(/^Ada: Hello\.\nMara: "Evening\."\n.+: "Next\."$/)
    expect(turnText(fixture, 'Ada', turn)).not.toMatch(/^clerk:/m)
  })
})
