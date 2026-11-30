import type { Ruleset } from '@engine/rules'
import { MINUTES_PER_DAY } from './calendar'

/**
 * Game time. The game clock is `state.time`, minutes since midnight on the game's first day, and it is the only one;
 * `calendar.ts` turns it into dates, weekdays and periods. The date changes at midnight (time and travel §2); the
 * ruleset's `clock.morning` is only the time the player wakes after sleep.
 */

/** In-game minutes a turn of talk takes (*tune*). Milestone 6 task 2 replaces it with the director's duration word. */
export const MINUTES_PER_TURN = 3

/** How old something is, in calendar days crossed (midnights), as prompts word it ("4 days ago"). */
export const daysSince = (from: number, now: number): number =>
  Math.max(0, Math.floor(now / MINUTES_PER_DAY) - Math.floor(from / MINUTES_PER_DAY))

/** The first morning after a time: where sleep (today, Next day) moves the clock. */
export function nextMorning(r: Ruleset, time: number): number {
  const today = Math.floor(time / MINUTES_PER_DAY) * MINUTES_PER_DAY + r.clock.morning
  return today > time ? today : today + MINUTES_PER_DAY
}

/** "a few words ago", for prompts: "today", "1 day ago", "4 days ago". */
export const agoWords = (days: number): string => (days <= 0 ? 'today' : days === 1 ? '1 day ago' : `${days} days ago`)
