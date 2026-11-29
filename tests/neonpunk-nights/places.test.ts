import { describe, expect, it } from 'vitest'
import { placeOfLocation, places } from '@engine/pack'
import { content } from './support'

describe('the Neonpunk Nights map', () => {
  it('has twelve places, two of them with scene files so far', () => {
    expect(places(content)).toHaveLength(12)
    expect(
      places(content)
        .filter((p) => p.location)
        .map((p) => p.location!.id)
        .sort()
    ).toEqual(['coil-line-car-14', 'sump-lantern'])
    expect(content.locations.every((l) => placeOfLocation(content, l.id))).toBe(true)
  })
})
