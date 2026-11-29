import { describe, expect, it } from 'vitest'
import { fixture } from '@tests/fixture'
import { characterById, locationById } from './content'
import { placeById, placeIdOf, placeOfLocation, places } from './places'

describe('the places on the map', () => {
  it('lists every last-layer codex location, with its region, tier and scene file', () => {
    const yard = placeById(fixture, 'location.lower.east-gate.the-yard')
    expect(yard).toMatchObject({ region: { id: 'location.lower.east-gate' }, tier: { id: 'location.lower' }, location: { id: 'the-yard' } })
    expect(places(fixture).every((p) => p.entry.kind === 'location' && p.entry.layer === 3)).toBe(true)
    expect(placeOfLocation(fixture, 'the-yard')).toBe(yard)
  })

  it('names a scene file’s place by its parent region, and none without one', () => {
    expect(placeIdOf({ id: 'the-yard', parent: 'location.lower.east-gate' })).toBe('location.lower.east-gate.the-yard')
    expect(placeIdOf({ id: 'nowhere' })).toBeUndefined()
  })

  it('finds characters and scene files by id', () => {
    for (const c of fixture.characters) expect(characterById(fixture, c.id)).toBe(c)
    expect(locationById(fixture, 'the-yard')?.id).toBe('the-yard')
    expect(characterById(fixture, 'nobody')).toBeUndefined()
  })
})
