import { describe, expect, it } from 'vitest'
import {
  CalendarDateSchema,
  CalendarEventSchema,
  clockLabel,
  dateOf,
  dayOf,
  eventsOn,
  inWindow,
  MINUTES_PER_DAY,
  periodAt,
  timeOfDay,
  weekdayOf,
  windowsOverlap,
  type CalendarEvent
} from './calendar'

// 2026-03-10 is a Tuesday.
const start = '2026-03-10'
const at = (day: number, hhmm: string) => day * MINUTES_PER_DAY + Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))

describe('the calendar', () => {
  it('changes the date at midnight', () => {
    expect(dayOf(at(0, '23:59'))).toBe(0)
    expect(dayOf(at(1, '00:00'))).toBe(1)
    expect(dateOf(start, at(0, '23:59'))).toBe('2026-03-10')
    expect(dateOf(start, at(1, '00:00'))).toBe('2026-03-11')
  })

  it('crosses months and years', () => {
    expect(dateOf(start, at(22, '12:00'))).toBe('2026-04-01')
    expect(dateOf('2026-12-31', at(1, '00:00'))).toBe('2027-01-01')
    expect(dateOf('2028-02-28', at(1, '00:00'))).toBe('2028-02-29')
  })

  it('names the weekday', () => {
    expect(weekdayOf(start, at(0, '21:00'))).toBe('tuesday')
    expect(weekdayOf(start, at(5, '08:00'))).toBe('sunday')
    expect(weekdayOf(start, at(6, '08:00'))).toBe('monday')
  })

  it('shows the clock as the player sees it', () => {
    expect(clockLabel(start, at(0, '21:00'))).toBe('Tue 10 Mar, 21:00')
    expect(clockLabel(start, at(4, '07:05'))).toBe('Sat 14 Mar, 07:05')
    expect(timeOfDay(at(2, '00:00'))).toBe('00:00')
  })

  it('refuses dates that do not exist', () => {
    expect(CalendarDateSchema.safeParse('2026-03-10').success).toBe(true)
    expect(CalendarDateSchema.safeParse('2026-02-30').success).toBe(false)
    expect(CalendarDateSchema.safeParse('10 March').success).toBe(false)
  })

  it('names the period of the day', () => {
    expect(periodAt(at(0, '04:59'))).toBe('night')
    expect(periodAt(at(0, '05:00'))).toBe('early morning')
    expect(periodAt(at(0, '11:59'))).toBe('morning')
    expect(periodAt(at(0, '12:00'))).toBe('afternoon')
    expect(periodAt(at(0, '17:30'))).toBe('evening')
    expect(periodAt(at(0, '21:00'))).toBe('late evening')
    expect(periodAt(at(1, '00:00'))).toBe('night')
  })
})

describe('windows of time', () => {
  it('holds from its start up to, not at, its end', () => {
    const w = { from: '08:00', to: '18:00', days: 'weekdays' as const }
    expect(inWindow(w, start, at(0, '08:00'))).toBe(true)
    expect(inWindow(w, start, at(0, '17:59'))).toBe(true)
    expect(inWindow(w, start, at(0, '18:00'))).toBe(false)
    // Saturday
    expect(inWindow(w, start, at(4, '12:00'))).toBe(false)
  })

  it('runs past midnight into the next day', () => {
    // Fridays only, 22:00–02:00: in force late Friday and early Saturday, not early Friday.
    const w = { from: '22:00', to: '02:00', days: ['friday'] }
    expect(inWindow(w, start, at(3, '23:00'))).toBe(true)
    expect(inWindow(w, start, at(4, '01:30'))).toBe(true)
    expect(inWindow(w, start, at(3, '01:30'))).toBe(false)
  })

  it('every day when no days are given, weekends when asked', () => {
    expect(inWindow({ from: '10:00', to: '16:00' }, start, at(2, '11:00'))).toBe(true)
    expect(inWindow({ from: '10:00', to: '16:00', days: 'weekends' }, start, at(2, '11:00'))).toBe(false)
    expect(inWindow({ from: '10:00', to: '16:00', days: 'weekends' }, start, at(5, '11:00'))).toBe(true)
  })

  it('back-to-back windows touch but do not overlap', () => {
    expect(windowsOverlap({ from: '06:00', to: '12:00' }, { from: '12:00', to: '18:00' })).toBe(false)
    expect(windowsOverlap({ from: '22:00', to: '02:00' }, { from: '01:00', to: '03:00' })).toBe(true)
  })
})

describe('calendar events', () => {
  const ev = (e: Partial<CalendarEvent>) => CalendarEventSchema.parse({ name: 'Market Day', line: 'Stalls fill the square.', ...e })

  it('falls on a fixed date every year, or once', () => {
    expect(eventsOn([ev({ date: '03-12' })], start, at(2, '09:00'))).toHaveLength(1)
    expect(eventsOn([ev({ date: '2027-03-12' })], start, at(2, '09:00'))).toHaveLength(0)
    expect(eventsOn([ev({ date: '2026-03-12' })], start, at(2, '09:00'))).toHaveLength(1)
  })

  it('falls on a weekday: every one, the nth of the month, or the last', () => {
    expect(eventsOn([ev({ weekday: 'tuesday' })], start, at(7, '09:00'))).toHaveLength(1)
    // 2026-03-10 is the second Tuesday of March; 2026-03-31 the last.
    expect(eventsOn([ev({ weekday: 'tuesday', nth: 2 })], start, at(0, '09:00'))).toHaveLength(1)
    expect(eventsOn([ev({ weekday: 'tuesday', nth: 1 })], start, at(0, '09:00'))).toHaveLength(0)
    expect(eventsOn([ev({ weekday: 'tuesday', nth: 'last' })], start, at(21, '09:00'))).toHaveLength(1)
    expect(eventsOn([ev({ weekday: 'tuesday', nth: 2, month: 4 })], start, at(0, '09:00'))).toHaveLength(0)
  })

  it('needs a date or a weekday, and nothing that contradicts it', () => {
    expect(CalendarEventSchema.safeParse({ name: 'x', line: 'y' }).success).toBe(false)
    expect(CalendarEventSchema.safeParse({ name: 'x', line: 'y', date: '03-12', weekday: 'monday' }).success).toBe(false)
    expect(CalendarEventSchema.safeParse({ name: 'x', line: 'y', date: '03-12', nth: 2 }).success).toBe(false)
    expect(CalendarEventSchema.safeParse({ name: 'x', line: 'y', date: '13-40' }).success).toBe(false)
  })
})
