import { describe, expect, it } from 'vitest'
import { fixture } from '@tests/fixture'
import { eventsOn, MINUTES_PER_DAY, minutesOf } from '@engine/time'
import { createInitialState } from './state'
import { clockOf, hauntNow, scheduledAt } from './schedule'

// The calendar and where people are (Milestone 6 task 1), on the test pack's map. Its game opens on Monday
// 2026-03-09 at 20:00.
const fresh = createInitialState(fixture, 1)
const at = (day: number, hhmm: string) => ({ ...fresh, time: day * MINUTES_PER_DAY + minutesOf(hhmm) })

describe('a new game', () => {
  it('opens on the pack’s first day and hour', () => {
    expect(fresh.startDate).toBe('2026-03-09')
    expect(fresh.time).toBe(20 * 60)
    expect(clockOf(fresh)).toBe('Mon 9 Mar, 20:00')
  })
})

describe('who is where', () => {
  it('follows a haunt across midnight', () => {
    // Wren is at the ferry steps 22:00–02:00 every night.
    expect(hauntNow(fixture, at(0, '23:00'), 'wren')?.location).toBe('location.lower.riverside.ferry-steps')
    expect(hauntNow(fixture, at(1, '01:30'), 'wren')?.location).toBe('location.lower.riverside.ferry-steps')
    expect(hauntNow(fixture, at(1, '02:00'), 'wren')).toBeUndefined()
  })

  it('keeps weekend haunts to the weekend', () => {
    // Odo is on Lamp Street 10:00–16:00 at weekends; day 5 is Saturday.
    expect(hauntNow(fixture, at(1, '11:00'), 'odo')).toBeUndefined()
    expect(hauntNow(fixture, at(5, '11:00'), 'odo')?.location).toBe('location.upper.lamp-hill.lamp-street')
  })

  it('hands over between back-to-back windows at the same place', () => {
    // The tally-house clerk works 06:00–12:00 and 12:00–18:00 on weekdays.
    expect(hauntNow(fixture, at(1, '11:59'), 'pim')?.from).toBe('06:00')
    expect(hauntNow(fixture, at(1, '12:00'), 'pim')?.from).toBe('12:00')
    expect(scheduledAt(fixture, at(1, '12:00'), 'location.lower.east-gate.tally-house').map((s) => s.id)).toEqual(['pim'])
  })

  it('pauses a party member’s haunts', () => {
    // Mara's yard hours are weekdays 08:00–18:00, but she starts in the party.
    expect(hauntNow(fixture, at(1, '09:00'), 'mara')).toBeUndefined()
    expect(hauntNow(fixture, { ...at(1, '09:00'), party: [] }, 'mara')?.location).toBe('location.lower.east-gate.the-yard')
  })

  it('finds no one where no schedule points', () => {
    expect(scheduledAt(fixture, at(1, '03:00'), 'location.lower.east-gate.tally-house')).toEqual([])
  })
})

describe('the pack’s calendar', () => {
  it('reads its dated events and finds today’s', () => {
    const events = fixture.setting.calendar
    expect(events.map((e) => e.name)).toEqual(['Market Day', 'Founding Day'])
    // Day 5 is Saturday 14 March: both fall on it.
    expect(eventsOn(events, fresh.startDate, at(5, '09:00').time).map((e) => e.name)).toEqual(['Market Day', 'Founding Day'])
    expect(eventsOn(events, fresh.startDate, at(1, '09:00').time)).toEqual([])
  })
})
