import { describe, expect, it } from 'vitest'
import { fixture } from '@tests/fixture'
import { agoWords, dayOf, daysSince, MINUTES_PER_DAY, nextMorning } from './clock'

const r = fixture.ruleset
const morning = r.clock.morning

describe('the game clock', () => {
  it('counts days from the morning rollover', () => {
    expect(dayOf(r, morning)).toBe(0)
    expect(dayOf(r, morning - 1)).toBe(-1)
    expect(dayOf(r, morning + MINUTES_PER_DAY)).toBe(1)
  })

  it('counts midnights crossed for "days ago", never below zero', () => {
    expect(daysSince(23 * 60, 25 * 60)).toBe(1)
    expect(daysSince(60, 23 * 60)).toBe(0)
    expect(daysSince(5 * MINUTES_PER_DAY, MINUTES_PER_DAY)).toBe(0)
    expect([0, 1, 4].map(agoWords)).toEqual(['today', '1 day ago', '4 days ago'])
  })

  it('moves to the next morning, never back to this one', () => {
    expect(nextMorning(r, 20 * 60)).toBe(MINUTES_PER_DAY + morning)
    expect(nextMorning(r, morning - 1)).toBe(morning)
    expect(nextMorning(r, morning)).toBe(MINUTES_PER_DAY + morning)
  })
})
