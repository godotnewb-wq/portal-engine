import { describe, expect, it } from 'vitest'
import { fixture, yardScene } from '@tests/fixture'
import { rulesetProblems } from '@engine/rules'
import { startScene, type GameState } from '@engine/state'
import { MINUTES_PER_DAY, minutesOf } from '@engine/time'
import { runTurn, type TurnLlm } from './runTurn'
import { turnTime } from './scenePlan'
import { buildSceneDirectorPrompt } from './sceneDirector'
import { nowText, whyHereLines } from './when'

// Time in a scene (Milestone 6 task 2): the director's duration word moves the clock, and the prompts are told the
// time and why each person is here. The test pack opens on Monday 2026-03-09 at 20:00.

describe('how long a turn took', () => {
  const r = fixture.ruleset

  it('takes the ruleset’s minutes for the director’s word', () => {
    expect(turnTime(r, 'a spell')).toEqual({ word: 'a spell', minutes: 15 })
    expect(turnTime(r, ' An hour. ')).toEqual({ word: 'an hour', minutes: 60 })
  })

  it('counts a missing word as the shortest, and an unknown one too, with a correction', () => {
    const fixes: string[] = []
    expect(turnTime(r, '', (f) => fixes.push(f))).toEqual({ word: 'a breath', minutes: 1 })
    expect(fixes).toEqual([])
    expect(turnTime(r, 'ages', (f) => fixes.push(f))).toEqual({ word: 'a breath', minutes: 1 })
    expect(fixes).toEqual(['time "ages" isn\'t a duration word; took a breath'])
  })

  it('needs the duration words shortest first', () => {
    const durations = [
      { word: 'a while', minutes: 20 },
      { word: 'a moment', minutes: 1 }
    ]
    expect(rulesetProblems({ ...r, clock: { ...r.clock, durations } })).toContain(
      'clock.durations: "a moment" (1 min) isn\'t longer than "a while" (20 min); list them shortest first'
    )
  })

  it('moves the clock by it, and the turn keeps the word', async () => {
    const llm: TurnLlm = {
      direct: async () =>
        JSON.stringify({ player_action: { doing: 'waits for the cart', uncertain: false }, focus: ['mara'], time: 'a spell' }),
      write: async (_p, onDelta) => {
        const text = 'NARRATION: The cart comes round the corner at last.'
        onDelta(text)
        return text
      }
    }
    const before = yardScene(3)
    const out = await runTurn(fixture, before, 'I wait for the cart.', llm)
    expect(out.state.time).toBe(before.time + 15)
    expect(out.state.scene!.turns.at(-1)!.time).toEqual({ word: 'a spell', minutes: 15 })
  })
})

describe('when the scene is, and why people are here', () => {
  const at = (state: GameState, day: number, hhmm: string): GameState => ({ ...state, time: day * MINUTES_PER_DAY + minutesOf(hhmm) })

  it('gives the day, the time and the period', () => {
    expect(nowText(fixture, yardScene())).toBe('Monday, 20:00, evening.')
  })

  it('anchors overnight dialogue to the actual clock across midnight', () => {
    const now = (time: string) => nowText(fixture, at(yardScene(), 1, time))
    expect(now('00:00')).toContain('Midnight.')
    expect(now('02:50')).toContain('2 hr 50 min after midnight. 10 min until 03:00.')
    expect(now('03:00')).toContain('3 hr after midnight. 60 min until 04:00.')
    expect(now('04:59')).toContain('4 hr 59 min after midnight. 1 min until 05:00.')
    expect(now('05:00')).not.toContain('after midnight')
  })

  it('names the pack’s calendar events that fall today', () => {
    // Day 5 is Saturday 14 March: Market Day and Founding Day.
    expect(nowText(fixture, at(yardScene(), 5, '09:30')).split('\n')).toEqual([
      'Saturday, 09:30, morning.',
      'Today is Market Day: Stalls fill the yard from dawn, and everyone is out buying.',
      'Today is Founding Day: Testhold marks the day it was founded; the gates are hung with lamps.'
    ])
  })

  it('says why each person is here: with the player, or the haunt that puts them here now', () => {
    // On a Tuesday morning, out of the party, Mara is at the yard's tally desk; Tobin has no haunts, so no line.
    const fresh = { ...at(yardScene(), 1, '09:00'), party: [] }
    const state = startScene(fixture, { ...fresh, scene: null }, 'the-yard', ['mara', 'tobin'])
    expect(whyHereLines(fixture, state, 'the player')).toEqual(['- Mara: at the tally desk.'])
    // In the party, she came with the player; at 20:00 her yard hours are over anyway.
    expect(whyHereLines(fixture, yardScene(), 'you')).toEqual(['- Mara: with you.'])
  })

  it('reaches the director in the user message, so its system prompt stays the same turn to turn', () => {
    const { system, user } = buildSceneDirectorPrompt(fixture, yardScene(), 'Evening.')
    expect(user).toContain('# Now\nMonday, 20:00, evening.')
    expect(user).toContain('# Why each person is here\n- Mara: with the player.')
    expect(system).not.toContain('20:00')
  })
})
