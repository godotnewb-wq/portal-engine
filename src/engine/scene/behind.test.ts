import { describe, expect, it } from 'vitest'
import { placeOfLocation } from '@engine/pack'
import { travelTo, type GameState } from '@engine/state'
import { fixture, yardScene } from '@tests/fixture'
import { arriving, beforeLines, howLong, LAST_EXCHANGE_CHARS, sceneBehind } from './behind'
import { buildOpeningPrompt, establishScene } from './opening'

// Milestone 6.5 task 12 (2026-12-11 play): every scene's opening knows whether the player is arriving, from where, who is
// with them, and what they were just doing; the first scene of a game has only its setup.

const yardId = placeOfLocation(fixture, 'the-yard')!.id
const tallyId = placeOfLocation(fixture, 'tally-house')!.id

/** The yard scene with one turn played, as it stands when the player ends it. */
function played(text = 'Evening.'): GameState {
  const state = yardScene()
  const turn = {
    id: 't1',
    player: text,
    beats: [
      { kind: 'dialogue' as const, speaker: 'tobin', text: 'Long night.' },
      { kind: 'narration' as const, text: 'Mara shuts the ledger.' }
    ],
    checks: [],
    speakers: ['tobin']
  }
  return { ...state, time: state.time + 30, scene: { ...state.scene!, turns: [turn] } }
}

/** The game after that scene ends, as the session closes it. */
const after = (state: GameState): GameState => ({ ...state, scene: null, lastScene: sceneBehind(fixture, state) })

describe('what a scene leaves behind (task 12)', () => {
  it('keeps where, when, how, who was with the player and who else, and the end of its last exchange', () => {
    const state = played()
    expect(sceneBehind(fixture, state)).toEqual({
      location: 'the-yard',
      ended: state.time,
      endedBy: 'player',
      with: ['mara'],
      others: ['tobin'],
      last: `${state.player.name}: Evening.\nTobin: "Long night."\nMara shuts the ledger.`
    })
    expect(sceneBehind(fixture, yardScene())).toBeUndefined()
    const long = sceneBehind(fixture, played('word '.repeat(300)))!
    expect(long.last.length).toBeLessThanOrEqual(LAST_EXCHANGE_CHARS + 1)
    expect(long.last.startsWith('…')).toBe(true)
    expect(long.last.endsWith('Mara shuts the ledger.')).toBe(true)
  })

  it('says how long in words', () => {
    expect([1, 40, 60, 200].map(howLong)).toEqual(['a moment', '40 minutes', 'about an hour', 'about 3 hours'])
  })
})

describe('the next opening (task 12)', () => {
  it('opens the first scene on the player arriving, with nothing before it', () => {
    expect(beforeLines(fixture, yardScene())).toEqual({ you: "You're arriving now.", before: [] })
  })

  it('after a trip: arriving from the last place, and what was happening there', () => {
    const gone = travelTo(fixture, after(played()), tallyId).state
    expect(gone.arrived).toMatchObject({ from: yardId, at: gone.time })
    const lines = beforeLines(fixture, { ...gone, scene: { ...yardScene().scene!, locationId: 'tally-house' } })
    expect(lines.you).toMatch(/^You're arriving now, from The Guild Yard \(the way took /)
    expect(lines.before[0]).toMatch(/^- Your last scene was at The Guild Yard, \d+ minutes ago, with Mara and Tobin\.$/)
    expect(lines.before[1]).toBe(`- How it ended:\n  ${gone.player.name}: Evening.\n  Tobin: "Long night."\n  Mara shuts the ledger.`)
  })

  it('staying on: not arriving, and the last scene was here', () => {
    const stayed = { ...after(played()), time: played().time + 20 }
    const opened = { ...stayed, scene: yardScene().scene! }
    expect(arriving(fixture, opened)).toBe(false)
    const lines = beforeLines(fixture, opened)
    expect(lines.you).toMatch(/^You aren't arriving: you've been here /)
    expect(lines.before[0]).toBe('- Your last scene was here, 20 minutes ago, with Mara and Tobin.')
  })

  it('after sleeping: a new day, without the last exchange', () => {
    const ended = after(played())
    const morning = { ...ended, time: ended.time + 600, awake: ended.time + 600, scene: yardScene().scene! }
    expect(beforeLines(fixture, morning).before).toEqual([
      '- Your last scene was here, before you slept, with Mara and Tobin.',
      "- You've slept since; it's a new day."
    ])
  })

  it('a scene that ended on the way out says where the player set off for', () => {
    const state = played()
    const left = after({ ...state, scene: { ...state.scene!, endedBy: 'travel', departure: { to: tallyId, minutes: 15 } } })
    const there = { ...travelTo(fixture, left, tallyId).state, scene: { ...yardScene().scene!, locationId: 'tally-house' } }
    expect(beforeLines(fixture, there).before[1]).toBe('- It ended as you set off for The Tally House with Mara.')
  })

  it('puts the party under With you, arriving or not, and the rest under Also here', () => {
    const user = buildOpeningPrompt(fixture, yardScene()).user
    expect(user).toContain("# You now\nYou're arriving now.")
    expect(user).toMatch(/# With you\n- Mara: /)
    expect(user).toMatch(/# Also here\n- Tobin: /)
    const stayed = { ...after(played()), scene: yardScene().scene! }
    expect(buildOpeningPrompt(fixture, stayed).user).toContain('# Just before this (for how you come into this scene; never retell it)\n')
  })

  it('sends back a party member already in the room before the player arrives, once; not when they have been here', async () => {
    const replies = [
      'NARRATION: Mara is at the tally desk.\nNARRATION: You come into the yard.',
      'NARRATION: Tobin leans on the gate.\nNARRATION: You come into the yard with Mara.'
    ]
    let n = 0
    const opened = await establishScene(fixture, yardScene(), async () => replies[n++]!)
    expect(opened.trace.findings).toEqual(['Mara arrives with you: name them in the line where you come in, not in the room before you.'])
    expect(opened.beats.map((b) => b.text)).toEqual(['Tobin leans on the gate.', 'You come into the yard with Mara.'])

    const stayed = { ...after(played()), scene: yardScene().scene! }
    const again = await establishScene(fixture, stayed, async () => replies[0]!)
    expect(again.trace.findings).toEqual([])
  })
})
