import { describe, expect, it } from 'vitest'
import { fixture, yardScene } from '@tests/fixture'
import { createInitialState, stateProblems } from './state'
import { hauntNow } from './schedule'
import { accompanyProblem, castAt, destinations, drawIn, loggedHere, logWalkOns, moveScene, startAccompanying, travelTo } from './travel'
import type { GameState } from './schema'

// Travel between scenes and in them (time and travel §3, §6; npc design §2; Milestone 6 task 5). The fixture opens in
// the Guild Yard on a Monday at 20:00, with Mara in the party and Tobin there; Wren runs the night ferry at the Ferry
// Steps from 22:00.

const STEPS = 'location.lower.riverside.ferry-steps'
const STREET = 'location.upper.lamp-hill.lamp-street'
const TALLY = 'location.lower.east-gate.tally-house'

/** A game between scenes, at the yard, knowing the whole map. */
function between(time = 20 * 60): GameState {
  const state = createInitialState(fixture, 1)
  return { ...state, time, discovered: [...state.discovered, STEPS, STREET, 'location.lower.riverside', 'location.upper.lamp-hill'] }
}

describe('where the player is', () => {
  it('starts at the opening scene’s place, follows the scene, and is checked against the pack on load', () => {
    const state = createInitialState(fixture, 1)
    expect(state.at).toBe('location.lower.east-gate.the-yard')
    expect(state.accompanying).toEqual([])
    expect(stateProblems(fixture, state)).toEqual([])
    expect(stateProblems(fixture, { ...state, at: 'location.lower' })).toEqual([
      'the player is at "location.lower", which isn\'t a place with a scene file'
    ])
  })

  it('lists where they could go, with the minutes and whether it leaves the tier', () => {
    const ways = destinations(fixture, between()).map((d) => [d.place.id, d.minutes, d.crossesTier])
    expect(ways).toEqual(
      expect.arrayContaining([
        [TALLY, 5, false],
        [STEPS, 15, false],
        [STREET, 30, true]
      ])
    )
    expect(ways.some(([id]) => id === 'location.lower.east-gate.the-yard')).toBe(false)
  })
})

describe('travelling between scenes', () => {
  it('moves the clock by the travel time, puts the player there and discovers it', () => {
    const start = createInitialState(fixture, 1)
    const { state, minutes } = travelTo(fixture, start, STEPS)
    expect(minutes).toBe(15)
    expect(state.time).toBe(start.time + 15)
    expect(state.at).toBe(STEPS)
    expect(state.discovered).toContain(STEPS)
  })

  it('is refused during a scene, and to somewhere that isn’t a place', () => {
    expect(() => travelTo(fixture, yardScene(), STEPS)).toThrow(/scene is in progress/)
    expect(() => travelTo(fixture, between(), 'location.lower')).toThrow(/isn't a place/)
  })

  it('ends going along when the condition names the place reached, and keeps an open one', () => {
    let state = startAccompanying(between(), { id: 'tobin', reason: 'showing the way', until: 'until you reach the Ferry Steps' })
    expect(hauntNow(fixture, state, 'tobin')).toBeUndefined()
    state = travelTo(fixture, state, TALLY).state
    expect(state.accompanying.map((a) => a.id)).toEqual(['tobin'])
    state = travelTo(fixture, state, STEPS).state
    expect(state.accompanying).toEqual([])
  })
})

describe('who is at a place', () => {
  it('is the party, those going along, then whoever the schedules put there now', () => {
    expect(castAt(fixture, between(22 * 60), STEPS)).toEqual({ cast: ['mara', 'wren'], inRoom: [] })
    expect(castAt(fixture, between(20 * 60), STEPS)).toEqual({ cast: ['mara'], inRoom: [] })
    const going = startAccompanying(between(22 * 60), { id: 'tobin', reason: 'company' })
    expect(castAt(fixture, going, STEPS)).toEqual({ cast: ['mara', 'tobin', 'wren'], inRoom: [] })
  })

  it('stops at the cast cap, party included; the rest are In the room (task 6)', () => {
    const small = { ...fixture, ruleset: { ...fixture.ruleset, cast: { ...fixture.ruleset.cast, cap: 2 } } }
    const going = startAccompanying(between(22 * 60), { id: 'tobin', reason: 'company' })
    expect(castAt(small, going, STEPS)).toEqual({ cast: ['mara', 'tobin'], inRoom: ['wren'] })
    // The party and those going along are never left out, even past the cap.
    const tiny = { ...fixture, ruleset: { ...fixture.ruleset, cast: { ...fixture.ruleset.cast, cap: 1 } } }
    expect(castAt(tiny, going, STEPS)).toEqual({ cast: ['mara', 'tobin'], inRoom: ['wren'] })
  })

  it('pauses the haunts of someone going along', () => {
    const night = between(22 * 60)
    expect(hauntNow(fixture, night, 'wren')?.location).toBe(STEPS)
    expect(hauntNow(fixture, startAccompanying(night, { id: 'wren', reason: 'a favour' }), 'wren')).toBeUndefined()
  })
})

describe('going along', () => {
  it('is for characters outside the party, one at a time, up to the ruleset’s cap', () => {
    const state = between()
    expect(accompanyProblem(fixture, state, 'tobin')).toBeUndefined()
    expect(accompanyProblem(fixture, state, 'mara')).toBe('mara is in the party')
    expect(accompanyProblem(fixture, state, 'nobody')).toBe('no character "nobody"')
    const one = startAccompanying(state, { id: 'tobin', reason: 'company' })
    expect(accompanyProblem(fixture, one, 'tobin')).toBe('tobin is already going along')
    const two = startAccompanying(one, { id: 'wren', reason: 'a favour' })
    expect(accompanyProblem(fixture, two, 'odo')).toBe('at most 2 can go along at once')
  })
})

describe('a scene that moves', () => {
  it('takes the party and those who come along, leaves the rest behind, and lets in whoever is scheduled there', () => {
    const yard = { ...yardScene(), time: 21 * 60 + 50 }
    yard.scene!.turns = [{ id: 't1', player: 'Let’s go.', beats: [], checks: [], speakers: [] }]
    const moved = moveScene(fixture, yard, {
      place: STEPS,
      location: 'ferry-steps',
      name: 'The Ferry Steps',
      with: [],
      minutes: 15,
      crossesTier: false
    })
    const scene = moved.scene!
    expect(moved.time).toBe(22 * 60 + 5)
    expect(moved.at).toBe(STEPS)
    expect(scene.locationId).toBe('ferry-steps')
    expect(scene.walkOns).toEqual([])
    // Tobin stayed in the yard: gone from the scene, a witness to the turn he saw.
    expect(scene.departed).toEqual(['tobin'])
    expect(scene.presence['tobin']).toEqual([{ joined: 0, left: 1 }])
    // Wren's night ferry has begun: she is here when they arrive, and her haunt is known.
    expect(scene.cast).toEqual(['mara', 'tobin', 'wren'])
    expect(scene.presence['wren']).toEqual([{ joined: 1 }])
    expect(moved.knownHaunts['wren']).toEqual([0])
    expect(scene.moves).toEqual([{ after: 1, from: 'the-yard', to: 'ferry-steps', minutes: 15 }])
  })
})

describe('In the room', () => {
  const small = { ...fixture, ruleset: { ...fixture.ruleset, cast: { ...fixture.ruleset.cast, cap: 2 } } }

  it('keeps those over the cap out of the cast when a scene moves, and lets one in once a place is free', () => {
    const yard = { ...yardScene(), time: 21 * 60 + 50 }
    yard.scene!.turns = [{ id: 't1', player: 'Let’s go.', beats: [], checks: [], speakers: [] }]
    // Tobin comes along, so with Mara the scene is full when the ferry starts.
    const moved = moveScene(small, yard, {
      place: STEPS,
      location: 'ferry-steps',
      name: 'The Ferry Steps',
      with: ['tobin'],
      minutes: 15,
      crossesTier: false
    })
    expect(moved.scene!.cast).toEqual(['mara', 'tobin'])
    expect(moved.scene!.inRoom).toEqual(['wren'])
    // No place: drawing her in changes nothing. Tobin leaves, and she can come in.
    expect(drawIn(small, moved, 'wren')).toBe(moved)
    const left = { ...moved, scene: { ...moved.scene!, departed: ['tobin'] } }
    const drawn = drawIn(small, left, 'wren').scene!
    expect(drawn.cast).toContain('wren')
    expect(drawn.inRoom).toEqual([])
    expect(drawn.presence['wren']).toEqual([{ joined: 1 }])
  })
})

describe('the location log', () => {
  it('keeps each walk-on’s latest line at a place, shows it in later scenes only, and forgets it after the log’s days', () => {
    const yard = yardScene()
    const logged = logWalkOns(fixture, yard, [{ id: 'clerk', line: 'stamps the ledger without looking up' }])
    expect(logged.locationLog).toEqual([
      {
        place: 'location.lower.east-gate.the-yard',
        walkOn: 'clerk',
        line: 'stamps the ledger without looking up',
        at: yard.time,
        scene: yard.scene!.id
      }
    ])
    // The same scene doesn't need reminding.
    expect(loggedHere(fixture, logged)).toEqual([])
    const later = { ...logged, time: logged.time + 2 * 24 * 60, scene: { ...logged.scene!, id: 'scene-later' } }
    expect(loggedHere(fixture, later).map((e) => e.line)).toEqual(['stamps the ledger without looking up'])
    const again = logWalkOns(fixture, later, [{ id: 'clerk', line: 'waves the player through' }])
    expect(again.locationLog.map((e) => e.line)).toEqual(['waves the player through'])
    const gone = { ...later, time: later.time + 8 * 24 * 60 }
    expect(loggedHere(fixture, gone)).toEqual([])
    expect(logWalkOns(fixture, gone, []).locationLog).toEqual([])
  })
})
