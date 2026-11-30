import { describe, expect, it } from 'vitest'
import { fixture, yardScene } from '@tests/fixture'
import { createInitialState, startScene, joinScene, stateProblems } from './state'
import { discover, knowHaunts, seenThere, worldMap, knownPlace } from './discovery'
import type { GameState } from './schema'

// The World Map and discovery (Milestone 6 task 4; time and travel §3, §7).

/** The fixture's clock at a time on a day: its first day is Monday 2026-03-09. */
const at = (state: GameState, day: number, hhmm: string): GameState => ({
  ...state,
  time: day * 1440 + Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))
})

describe('discovered locations', () => {
  it("starts with the pack's known locations and what is above them", () => {
    const state = createInitialState(fixture, 1)
    expect(state.discovered).toEqual(['location.lower.east-gate.tally-house', 'location.lower.east-gate', 'location.lower'])
    expect(state.knownHaunts).toEqual({})
  })

  it('discovers the place a scene opens at', () => {
    expect(yardScene().discovered).toContain('location.lower.east-gate.the-yard')
  })

  it('adds a place with its region and tier, once', () => {
    const state = discover(createInitialState(fixture, 1), ['location.upper.lamp-hill.lamp-street'])
    expect(state.discovered.slice(-3)).toEqual(['location.upper.lamp-hill.lamp-street', 'location.upper.lamp-hill', 'location.upper'])
    expect(discover(state, ['location.upper.lamp-hill.lamp-street'])).toBe(state)
  })

  it('refuses a save that has discovered a location the pack lacks', () => {
    const state = { ...createInitialState(fixture, 1), discovered: ['location.nowhere'] }
    expect(stateProblems(fixture, state)).toContain('it has discovered unknown location "location.nowhere"')
  })

  it('only offers a place that is discovered and has a scene file', () => {
    const state = createInitialState(fixture, 1)
    expect(knownPlace(fixture, state, 'location.lower.east-gate.tally-house')?.location?.id).toBe('tally-house')
    expect(knownPlace(fixture, state, 'location.lower.riverside.ferry-steps')).toBeUndefined()
    expect(knownPlace(fixture, state, 'location.lower.east-gate')).toBeUndefined()
  })
})

describe('known haunts', () => {
  it('marks a haunt known when the player meets someone there in its window (seen there)', () => {
    // Tuesday 07:00: the clerk's morning window at the tally house (`pim`).
    const state = startScene(fixture, at(createInitialState(fixture, 1), 1, '07:00'), 'tally-house', ['pim'])
    expect(state.knownHaunts).toEqual({ pim: [0] })
  })

  it("doesn't mark a haunt known out of its window or at another place", () => {
    // Tuesday 19:00: the clerk's windows have closed; Odo keeps his shop on weekends only.
    const state = startScene(fixture, at(createInitialState(fixture, 1), 1, '19:00'), 'tally-house', ['pim'])
    expect(state.knownHaunts).toEqual({})
    const yard = startScene(fixture, at(createInitialState(fixture, 1), 1, '11:00'), 'the-yard', ['pim'])
    expect(yard.knownHaunts).toEqual({})
  })

  it('marks it for someone who joins the scene, and leaves a party member out', () => {
    // Monday 20:00 at Lamp Street: Mara's evening walk, but she is in the party, so her haunts pause.
    const scene = startScene(fixture, createInitialState(fixture, 1), 'lamp-street', ['mara'])
    expect(scene.knownHaunts).toEqual({})
    const weekend = startScene(fixture, at(createInitialState(fixture, 1), 5, '11:00'), 'lamp-street', ['mara'])
    expect(joinScene(fixture, weekend, 'odo').knownHaunts).toEqual({ odo: [0] })
  })

  it('knows each haunt once', () => {
    const state = knowHaunts(knowHaunts(createInitialState(fixture, 1), 'pim', [1]), 'pim', [0, 1])
    expect(state.knownHaunts).toEqual({ pim: [0, 1] })
    expect(seenThere(fixture, state, ['pim'], 'nowhere')).toBe(state)
  })

  it('refuses a save that knows a haunt the card lacks', () => {
    const state = knowHaunts(createInitialState(fixture, 1), 'odo', [3])
    expect(stateProblems(fixture, state)).toContain(`it knows a haunt of "odo" their card doesn't have`)
  })
})

describe('the World Map', () => {
  it('shows only what is discovered, tier to region to place, with here, home and known haunts', () => {
    const state = knowHaunts(yardScene(), 'pim', [0, 1])
    const map = worldMap(fixture, state)
    expect(map.map((t) => t.name)).toEqual(['The Lower Ward'])
    const gate = map[0]!.children
    expect(gate.map((r) => r.id)).toEqual(['location.lower.east-gate'])
    expect(gate[0]!.children.map((p) => [p.id, !!p.here])).toEqual([
      ['location.lower.east-gate.tally-house', false],
      ['location.lower.east-gate.the-yard', true]
    ])
    expect(gate[0]!.children[0]!.haunts.map((h) => [h.who, h.haunt.from])).toEqual([
      ['pim', '06:00'],
      ['pim', '12:00']
    ])
  })
})
