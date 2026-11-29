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

describe('the test pack’s map (Milestone 6 task 0b.9)', () => {
  it('has places in two regions of the lower tier and one of the upper, each with a scene file', () => {
    const where = places(fixture).map((p) => [p.id, p.region?.id, p.tier?.id, p.location?.id])
    expect(where).toEqual([
      ['location.lower.east-gate.tally-house', 'location.lower.east-gate', 'location.lower', 'tally-house'],
      ['location.lower.east-gate.the-yard', 'location.lower.east-gate', 'location.lower', 'the-yard'],
      ['location.lower.riverside.ferry-steps', 'location.lower.riverside', 'location.lower', 'ferry-steps'],
      ['location.upper.lamp-hill.lamp-street', 'location.upper.lamp-hill', 'location.upper', 'lamp-street']
    ])
  })

  it('has a haunt across midnight, one on weekends only, and two back to back', () => {
    const haunts = (id: string) => characterById(fixture, id)!.haunts.map((h) => [h.from, h.to, h.days ?? 'every day'])
    expect(haunts('wren')).toEqual([['22:00', '02:00', 'every day']])
    expect(haunts('odo')).toEqual([['10:00', '16:00', 'weekends']])
    expect(haunts('pim')).toEqual([
      ['06:00', '12:00', 'weekdays'],
      ['12:00', '18:00', 'weekdays']
    ])
  })
})
