import { describe, expect, it } from 'vitest'
import { fixture, yardScene } from '@tests/fixture'
import { createInitialState } from './state'
import { knowHaunts } from './discovery'
import { travelTo } from './travel'
import { nextHere, waitAt, waitOptions } from './waiting'
import { knownByName, nameFrom, peopleHere, seenAs } from './people'
import type { GameState } from './schema'

// The place view's waiting and who is here (time and travel §6–7; Milestone 6 task 8). The test pack opens on a Monday
// at 20:00 in the yard; Wren runs the night ferry at the Ferry Steps 22:00–02:00 every day.

const STEPS = 'location.lower.riverside.ferry-steps'

/** At the Ferry Steps between scenes, at a given time. */
function steps(time: number): GameState {
  const state = travelTo(fixture, { ...createInitialState(fixture, 1), discovered: [STEPS] }, STEPS).state
  return { ...state, time }
}

describe('waiting', () => {
  it('runs for a while, until a period, and stops early when someone arrives', () => {
    const early = steps(20 * 60)
    expect(waitAt(fixture, early, { kind: 'minutes', minutes: 15 })).toMatchObject({ minutes: 15, arrived: [] })
    // Waiting until late evening (21:00) is quiet; until night (00:00) is cut short at 22:00, when Wren's ferry starts.
    expect(waitAt(fixture, early, { kind: 'period', period: 'late evening' })).toMatchObject({ minutes: 60, arrived: [] })
    const cut = waitAt(fixture, early, { kind: 'period', period: 'night' })
    expect(cut).toMatchObject({ minutes: 120, arrived: ['wren'] })
    expect(cut.state.time).toBe(22 * 60)
  })

  it('waits for someone only at a haunt the player knows, and only when they aren’t here now', () => {
    const early = steps(20 * 60)
    expect(nextHere(fixture, early, 'wren')).toBeUndefined()
    const knows = knowHaunts(early, 'wren', [0])
    expect(nextHere(fixture, knows, 'wren')).toBe(22 * 60)
    expect(waitOptions(fixture, knows).map((o) => o.label)).toContain('for Wren, plainly dressed')
    expect(nextHere(fixture, { ...knows, time: 23 * 60 }, 'wren')).toBeUndefined()
    // From after the night ferry, her next window is the following night.
    expect(nextHere(fixture, { ...knows, time: 24 * 60 + 3 * 60 }, 'wren')).toBe(24 * 60 + 22 * 60)
  })

  it('offers the ruleset’s duration words of five minutes or more, and the periods soonest first', () => {
    const labels = waitOptions(fixture, steps(20 * 60)).map((o) => o.label)
    expect(labels.slice(0, 2)).toEqual(['a spell', 'an hour'])
    expect(labels[2]).toBe('until late evening (21:00)')
  })

  it('is refused during a scene', () => {
    expect(() => waitAt(fixture, yardScene(), { kind: 'minutes', minutes: 15 })).toThrow(/scene is in progress/)
  })
})

describe('who is here', () => {
  it('lists the party, then everyone the schedules put here, strangers by their look until met or named', () => {
    const night = steps(22 * 60 + 30)
    expect(peopleHere(fixture, night)).toEqual([
      // Mara is in the party and warm toward the player: someone they knew before the game began.
      { id: 'mara', shown: 'Mara', known: true, why: 'party' },
      { id: 'wren', shown: 'Wren, plainly dressed', known: false, why: 'here' }
    ])
    expect(seenAs(fixture, night, 'odo')).not.toBe('Odo')
    const met = { ...night, lastSeen: { odo: 0 } }
    expect(seenAs(fixture, met, 'odo')).toBe('Odo')
    expect(knownByName(fixture, nameFrom(fixture, met, ['The ferrywoman, Wren, waves.']), 'wren')).toBe(true)
    // A name inside another word doesn't count.
    expect(knownByName(fixture, nameFrom(fixture, met, ['Wrens nest under the steps.']), 'wren')).toBe(false)
  })
})
