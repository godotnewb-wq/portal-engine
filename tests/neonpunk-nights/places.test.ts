import { describe, expect, it } from 'vitest'
import { placeOfLocation, places } from '@engine/pack'
import { content } from './support'

describe('the Neonpunk Nights map', () => {
  it("has thirteen places, the twelve authored ones and Rook's home, every one with a scene file (Milestone 6 task 3)", () => {
    expect(places(content)).toHaveLength(13)
    expect(places(content).every((p) => p.location)).toBe(true)
    expect(content.player.home).toBe('noodle-counter-room')
    expect(content.locations.every((l) => placeOfLocation(content, l.id))).toBe(true)
  })
})
