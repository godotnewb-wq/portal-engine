import { describe, expect, it } from 'vitest'
import { placeNamed, placeOfLocation, places } from '@engine/pack'
import { castAt, createInitialState, dueToLeave, endingSoon, startScene, worldMap } from '@engine/state'
import { content } from './support'

describe('the Neonpunk Nights map', () => {
  it("has thirteen places, the twelve authored ones and Rook's home, every one with a scene file (Milestone 6 task 3)", () => {
    expect(places(content)).toHaveLength(13)
    expect(places(content).every((p) => p.location)).toBe(true)
    expect(content.player.home).toBe('noodle-counter-room')
    expect(content.locations.every((l) => placeOfLocation(content, l.id))).toBe(true)
  })
})

// Milestone 6 task 4: names in words matched to places, and what a new game knows of the map.
describe('Neonpunk Nights on the World Map', () => {
  it('matches a place by its label, title, alias or scene name, in any case, with or without "the"', () => {
    expect(placeNamed(content, 'the market stop')?.id).toBe('location.bulk.wheel.market-stop')
    expect(placeNamed(content, 'Car 14')?.id).toBe('location.bulk.kilnworks.coil-line-car-14')
    expect(placeNamed(content, 'Sump Lantern')?.id).toBe('location.low-turns.ninth-turn.sump-lantern')
    expect(placeNamed(content, 'the Wheel')).toBeUndefined()
    expect(placeNamed(content, 'Madam Vorcha’s Emporium')).toBeUndefined()
  })

  it("opens a new game knowing the start's places, with the bar's haunts seen there", () => {
    const { location, cast, setup } = content.manifest.start
    const state = startScene(content, createInitialState(content, 1), location, cast, undefined, setup)
    const map = worldMap(content, state)
    expect(map.map((t) => t.id).sort()).toEqual([
      'location.bulk',
      'location.crown',
      'location.deepwell',
      'location.high-turns',
      'location.low-turns'
    ])
    const turn = map.find((t) => t.id === 'location.low-turns')!.children.find((r) => r.id === 'location.low-turns.ninth-turn')!
    const bar = turn.children.find((p) => p.here)!
    expect(bar.id).toBe('location.low-turns.ninth-turn.sump-lantern')
    expect(turn.children.find((p) => p.home)?.id).toBe('location.low-turns.ninth-turn.noodle-counter-room')
    // Dunmar's and Oria's haunts have them at the bar at 21:00 on a Tuesday, so they are seen there; Vex and Brask
    // start in the party, whose haunts pause.
    expect(state.knownHaunts).toEqual({ dunmar: [0], 'oria-senn': [0] })
  })
})

describe('the opening scene’s hours (Milestone 6 tasks 5–7)', () => {
  const opening = (time: number) => {
    const { location, cast, setup } = content.manifest.start
    const state = { ...createInitialState(content, 1), time }
    return startScene(content, state, location, cast, 'scene-open', setup, [], true)
  }

  it('warns at 23:15 that Oria’s time at the Sump Lantern ends, and she is due to go at 23:30; Dunmar stays on', () => {
    expect(endingSoon(content, opening(23 * 60 + 14))).toEqual([])
    expect(endingSoon(content, opening(23 * 60 + 15))).toEqual([{ id: 'oria-senn', minutes: 15 }])
    expect(dueToLeave(content, { ...opening(23 * 60), time: 23 * 60 + 30 })).toEqual(['oria-senn'])
  })

  it('opens a later scene where the player is with whoever is scheduled there, under the cap', () => {
    const state = { ...createInitialState(content, 1), time: 22 * 60 }
    expect(castAt(content, state, 'location.low-turns.ninth-turn.sump-lantern')).toEqual({
      cast: ['vex', 'brask', 'dunmar', 'oria-senn'],
      inRoom: []
    })
  })
})
