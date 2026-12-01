import { describe, expect, it } from 'vitest'
import { fixture } from '@tests/fixture'
import { placeById } from './places'
import { crossesTier, travelMinutes } from './travel'
import type { Pack } from './content'

// Travel times (time and travel §3, Milestone 6 task 5), from the fixture's ruleset: 5 minutes within a region, 15 to
// another region of the same tier, and 30 between its two tiers.

const place = (id: string) => placeById(fixture, `location.${id}`)!
const yard = place('lower.east-gate.the-yard')

describe('travel times', () => {
  it('are the ruleset’s: within a region, across regions in a tier, and between tiers', () => {
    expect(travelMinutes(fixture, yard, yard)).toBe(0)
    expect(travelMinutes(fixture, yard, place('lower.east-gate.tally-house'))).toBe(5)
    expect(travelMinutes(fixture, yard, place('lower.riverside.ferry-steps'))).toBe(15)
    expect(travelMinutes(fixture, yard, place('upper.lamp-hill.lamp-street'))).toBe(30)
    expect(crossesTier(yard, place('upper.lamp-hill.lamp-street'))).toBe(true)
    expect(crossesTier(yard, place('lower.riverside.ferry-steps'))).toBe(false)
  })

  it('add up the hops between tiers that aren’t neighbours, and have no way to a tier the table doesn’t reach', () => {
    const hops = (between: Pack['ruleset']['travel']['between']): Pack => ({
      ...fixture,
      ruleset: { ...fixture.ruleset, travel: { ...fixture.ruleset.travel, between } }
    })
    const street = place('upper.lamp-hill.lamp-street')
    // Through a tier with no places of its own: the two hops add up.
    expect(
      travelMinutes(
        hops([
          { tiers: ['lower', 'middle'], minutes: 20 },
          { tiers: ['middle', 'upper'], minutes: 25 }
        ]),
        yard,
        street
      )
    ).toBe(45)
    expect(travelMinutes(hops([]), yard, street)).toBeUndefined()
  })
})
