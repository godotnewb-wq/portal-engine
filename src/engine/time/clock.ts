import type { Ruleset } from '@engine/rules'

/**
 * Game time. The game clock is `state.time`, minutes since the game's start, and it is the only one. A day starts at
 * the ruleset's `clock.morning`; the daily upkeep runs at each such rollover. Everything that reads the clock as days,
 * times or durations goes through here, so the calendar (time and travel §2) changes it in one place.
 */
export const MINUTES_PER_DAY = 24 * 60

/** In-game minutes a turn of talk takes (*tune*). */
export const MINUTES_PER_TURN = 3

/** Which in-game day a time falls on, counting from the morning rollover. */
export const dayOf = (r: Ruleset, time: number): number => Math.floor((time - r.clock.morning) / MINUTES_PER_DAY)

/** How old something is, in calendar days crossed (midnights), as prompts word it ("4 days ago"). */
export const daysSince = (from: number, now: number): number =>
  Math.max(0, Math.floor(now / MINUTES_PER_DAY) - Math.floor(from / MINUTES_PER_DAY))

/** The first morning after a time: where Next day moves the clock. */
export function nextMorning(r: Ruleset, time: number): number {
  const today = Math.floor(time / MINUTES_PER_DAY) * MINUTES_PER_DAY + r.clock.morning
  return today > time ? today : today + MINUTES_PER_DAY
}

/** "a few words ago", for prompts: "today", "1 day ago", "4 days ago". */
export const agoWords = (days: number): string => (days <= 0 ? 'today' : days === 1 ? '1 day ago' : `${days} days ago`)
