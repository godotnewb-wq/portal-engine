import { z } from 'zod'

/**
 * The calendar (time and travel §1–2). The engine owns its structure so every pack shares one date format: the real
 * Gregorian calendar, fixed day and month names, fixed hours all year. A game's clock is `state.time`, minutes since
 * midnight on its first day, and that day's date (`startDate`) anchors it; everything here turns the two into a date,
 * a weekday, a time of day or a period.
 */

export const MINUTES_PER_DAY = 24 * 60

/** The days of the week, Monday first, as haunts and calendar events name them. */
export const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const
export type Day = (typeof DAYS)[number]
const WEEKDAYS: readonly Day[] = DAYS.slice(0, 5)
const WEEKEND: readonly Day[] = DAYS.slice(5)
// Short day and month names from the platform's English calendar, fixed to UTC; packs can't rename them (time and
// travel §2). Written out, the month list would trip the check that no world's names appear in the engine.
const SHORT = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', timeZone: 'UTC' })
const shortPart = (d: Date, type: 'weekday' | 'month'): string => SHORT.formatToParts(d).find((p) => p.type === type)!.value

const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/
/** A time of day, `HH:MM` on the 24-hour clock. */
export const TimeOfDaySchema = z.string().regex(TIME_OF_DAY, 'a time is HH:MM')

/** A calendar date, `YYYY-MM-DD`, that exists (no 30 February). */
export const CalendarDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'a date is YYYY-MM-DD')
  .refine((d) => exists(d), 'no such date')

/** Minutes after midnight for `HH:MM`. */
export const minutesOf = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))

/** The time of day of a game time, `HH:MM`. */
export function timeOfDay(time: number): string {
  const m = ((time % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

/** Which day of the game a time falls on, counting midnights from the first (day 0). The date changes at midnight. */
export const dayOf = (time: number): number => Math.floor(time / MINUTES_PER_DAY)

// Dates are worked in UTC, so no local time zone or daylight saving shifts a day.
const toDate = (iso: string): Date => new Date(`${iso}T00:00:00Z`)
const MS_PER_DAY = 86_400_000
/** Whether a `YYYY-MM-DD` date is real: parsing rolls 30 February over to March, so the date must come back unchanged. */
function exists(iso: string): boolean {
  const d = toDate(iso)
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(iso)
}

/** The calendar date a game time falls on, `YYYY-MM-DD`. */
export const dateOf = (startDate: string, time: number): string =>
  new Date(toDate(startDate).getTime() + dayOf(time) * MS_PER_DAY).toISOString().slice(0, 10)

/** The weekday a game time falls on. */
export function weekdayOf(startDate: string, time: number): Day {
  const sundayFirst = new Date(toDate(startDate).getTime() + dayOf(time) * MS_PER_DAY).getUTCDay()
  return DAYS[(sundayFirst + 6) % 7]!
}

/** The clock as the player sees it: "Tue 14 Mar, 21:40" (time and travel §2). */
export function clockLabel(startDate: string, time: number): string {
  const d = toDate(dateOf(startDate, time))
  return `${shortPart(d, 'weekday')} ${d.getUTCDate()} ${shortPart(d, 'month')}, ${timeOfDay(time)}`
}

/** The weekday in words, capitalized, for prompts ("Tuesday"). */
export const dayName = (day: Day): string => day[0]!.toUpperCase() + day.slice(1)

/** The time for prompts (Milestone 6 task 2): "Tuesday, 21:40, late evening". */
export const whenWords = (startDate: string, time: number): string =>
  `${dayName(weekdayOf(startDate, time))}, ${timeOfDay(time)}, ${periodAt(time)}`

/**
 * The named periods of the day, the engine's for every pack (time and travel §2, decided 2026-11-29): used in prompts
 * and to pick a place's texture by period, never shown to the player. Each runs from its hour to the next one's; the
 * hours are starting values (*tune*).
 */
export const PERIODS = [
  { id: 'night', from: '00:00' },
  { id: 'early morning', from: '05:00' },
  { id: 'morning', from: '08:00' },
  { id: 'afternoon', from: '12:00' },
  { id: 'evening', from: '17:00' },
  { id: 'late evening', from: '21:00' }
] as const
export type Period = (typeof PERIODS)[number]['id']
export const PERIOD_IDS: readonly Period[] = PERIODS.map((p) => p.id)

/** The period a game time falls in. */
export function periodAt(time: number): Period {
  const m = minutesOf(timeOfDay(time))
  let at: Period = PERIODS[0].id
  for (const p of PERIODS) if (minutesOf(p.from) <= m) at = p.id
  return at
}

/** A window of time on given days, as a haunt has: `from` to `to`, crossing midnight when `to` comes first. */
export interface Window {
  from: string
  to: string
  /** Which days it starts on: every day if absent. A window that crosses midnight runs on into the next day. */
  days?: 'weekdays' | 'weekends' | string[] | undefined
}

/** The days a window starts on. Names that aren't days are left out (the pack checks report them). */
export function daysOf(days: Window['days']): Day[] {
  if (days === undefined) return [...DAYS]
  if (days === 'weekdays') return [...WEEKDAYS]
  if (days === 'weekends') return [...WEEKEND]
  return DAYS.filter((d) => days.includes(d))
}

/** Each stretch of the week a window covers, as day and minutes, a midnight-crossing window split in two. */
function spans(w: Window): { day: Day; from: number; to: number }[] {
  const from = minutesOf(w.from)
  const to = minutesOf(w.to)
  // A zero-length window is reported on its own by the pack checks; it covers nothing.
  if (from === to) return []
  const days = daysOf(w.days)
  if (from < to) return days.map((day) => ({ day, from, to }))
  const next = (d: Day): Day => DAYS[(DAYS.indexOf(d) + 1) % 7]!
  return days.flatMap((day) => [
    { day, from, to: MINUTES_PER_DAY },
    { day: next(day), from: 0, to }
  ])
}

/** Whether a window is in force at a game time. Its end minute is outside it: a 18:00 end means gone at 18:00. */
export function inWindow(w: Window, startDate: string, time: number): boolean {
  const day = weekdayOf(startDate, time)
  const m = minutesOf(timeOfDay(time))
  return spans(w).some((s) => s.day === day && s.from <= m && m < s.to)
}

/** Whether two windows can be in force at once: a shared day and overlapping hours. */
export const windowsOverlap = (a: Window, b: Window): boolean =>
  spans(a).some((x) => spans(b).some((y) => x.day === y.day && x.from < y.to && y.from < x.to))

/**
 * A dated event a pack lays on the calendar (time and travel §1–2: holidays, festivals, anniversaries), with a line in
 * words for the prompts. It falls on a fixed `date` (`MM-DD` every year, or `YYYY-MM-DD` once), or on a `weekday`:
 * every one, or the `nth` of each month (1–5, or `last`), in one `month` (1–12) if given. What an event changes in
 * places and schedules waits for the world turn (milestone 12).
 */
export const CalendarEventSchema = z
  .object({
    name: z.string().min(1),
    line: z.string().min(1),
    date: z
      .string()
      .regex(/^(\d{4}-)?\d{2}-\d{2}$/, 'a date is MM-DD (every year) or YYYY-MM-DD (once)')
      .refine((d) => exists(d.length === 5 ? `2000-${d}` : d), 'no such date')
      .optional(),
    weekday: z.enum(DAYS).optional(),
    nth: z.union([z.number().int().min(1).max(5), z.literal('last')]).optional(),
    month: z.number().int().min(1).max(12).optional()
  })
  .strict()
  .refine((e) => (e.date === undefined) !== (e.weekday === undefined), 'an event has a date or a weekday, not both')
  .refine((e) => e.date === undefined || (e.nth === undefined && e.month === undefined), 'nth and month go with a weekday')
export type CalendarEvent = z.infer<typeof CalendarEventSchema>

/** Whether an event falls on a calendar date (`YYYY-MM-DD`). */
export function falls(e: CalendarEvent, date: string): boolean {
  if (e.date !== undefined) return e.date.length === 5 ? date.slice(5) === e.date : date === e.date
  const d = toDate(date)
  if (DAYS[(d.getUTCDay() + 6) % 7] !== e.weekday) return false
  if (e.month !== undefined && d.getUTCMonth() + 1 !== e.month) return false
  if (e.nth === undefined) return true
  const nth = Math.floor((d.getUTCDate() - 1) / 7) + 1
  if (e.nth !== 'last') return nth === e.nth
  return new Date(d.getTime() + 7 * MS_PER_DAY).getUTCMonth() !== d.getUTCMonth()
}

/** The events that fall on the day of a game time. */
export const eventsOn = (events: readonly CalendarEvent[], startDate: string, time: number): CalendarEvent[] =>
  events.filter((e) => falls(e, dateOf(startDate, time)))
