import { characterById, placeById, type Pack } from '@engine/pack'
import { moves, movingPlaces, stopNow, vehiclesAt } from './vehicles'
import { inWindow, minutesOf, MINUTES_PER_DAY, PERIODS, timeOfDay, type Period } from '@engine/time'
import type { GameState } from './schema'
import { scheduledAt } from './schedule'
import { seenAs } from './people'

/**
 * Waiting at a place (time and travel §6, Milestone 6 task 8): for a while, until a time of day, or until someone
 * whose haunt here the player knows. Code only. A wait stops early when someone arrives.
 */

/** What to wait for: a duration word's minutes, the next start of a named period, or a person's next window here. */
export type WaitFor =
  | { kind: 'minutes'; minutes: number }
  | { kind: 'period'; period: Period }
  | { kind: 'person'; id: string }
  /** At a stop, for a vehicle to stand there with its doors open (task 5b). */
  | { kind: 'vehicle'; id: string }
  /** On board, until the vehicle's next stop (task 5b). */
  | { kind: 'stop' }

/** A choice the place view offers, with its words and when it would end. */
export interface WaitOption {
  label: string
  for: WaitFor
  until: number
}

/** How far ahead a person's next window is looked for: a week covers every haunt's days. */
const LOOK_AHEAD = 7 * MINUTES_PER_DAY

/** The next minute after `from` at which a period begins. */
function periodStart(period: Period, from: number): number {
  const start = minutesOf(PERIODS.find((p) => p.id === period)!.from)
  const today = Math.floor(from / MINUTES_PER_DAY) * MINUTES_PER_DAY + start
  return today > from ? today : today + MINUTES_PER_DAY
}

/**
 * When someone's known haunt at the player's place next begins after now, or undefined: none known here, or they're
 * here already. Only haunts the player knows are used (finding A6).
 */
export function nextHere(content: Pack, state: GameState, id: string): number | undefined {
  const known = (state.knownHaunts[id] ?? []).map((i) => characterById(content, id)?.haunts[i]).filter((h) => h?.location === state.at)
  if (known.length === 0 || scheduledAt(content, state, state.at).some((s) => s.id === id)) return undefined
  let best: number | undefined
  for (const h of known) {
    for (let t = state.time + 1; t <= state.time + LOOK_AHEAD; t++)
      if (inWindow(h!, state.startDate, t) && !inWindow(h!, state.startDate, t - 1)) {
        if (best === undefined || t < best) best = t
        break
      }
  }
  return best
}

/** When a wait would end, before anyone arriving cuts it short; undefined when it can't be waited for. */
export function waitUntil(content: Pack, state: GameState, wait: WaitFor): number | undefined {
  if (wait.kind === 'minutes') return wait.minutes > 0 ? state.time + wait.minutes : undefined
  if (wait.kind === 'period') return periodStart(wait.period, state.time)
  if (wait.kind === 'vehicle') return firstMinute(state, (t) => vehiclesAt(content, state, state.at, t).some((v) => v.id === wait.id))
  if (wait.kind === 'stop') {
    if (!moves(content, state.at)) return undefined
    const now = stopNow(content, state)?.id
    // The next stop it stands at: past the one it's at now, if any.
    return firstMinute(state, (t) => {
      const at = stopNow(content, state, t)?.id
      return !!at && (at !== now || !stopNow(content, state, t - 1))
    })
  }
  return nextHere(content, state, wait.id)
}

/** The first minute after now, within a week, at which something holds. */
function firstMinute(state: GameState, holds: (time: number) => boolean): number | undefined {
  for (let t = state.time + 1; t <= state.time + LOOK_AHEAD; t++) if (holds(t)) return t
  return undefined
}

/**
 * The waits the place view offers: the ruleset's duration words of five minutes or more, the next start of each named
 * period, and each person whose haunt here the player knows and who isn't here now.
 */
export function waitOptions(content: Pack, state: GameState): WaitOption[] {
  const option = (label: string, w: WaitFor): WaitOption[] => {
    const until = waitUntil(content, state, w)
    return until === undefined ? [] : [{ label, for: w, until }]
  }
  const people = Object.keys(state.knownHaunts).flatMap((id) => option(`for ${seenAs(content, state, id)}`, { kind: 'person', id }))
  // Places that move (task 5b): at one of a vehicle's stops, wait for it; on board, wait for the next stop.
  const stop = placeById(content, state.at)?.location?.id
  const vehicles = movingPlaces(content)
    .filter(
      (v) => v.location!.route!.stops.some((s) => s.place === stop) && !vehiclesAt(content, state, state.at).some((x) => x.id === v.id)
    )
    .flatMap((v) => option(`for ${v.location!.name}`, { kind: 'vehicle', id: v.id }))
  const ride = moves(content, state.at) ? option('until the next stop', { kind: 'stop' }) : []
  return [
    ...ride,
    ...vehicles,
    ...content.ruleset.clock.durations
      .filter((d) => d.minutes >= 5)
      .flatMap((d) => option(d.word, { kind: 'minutes', minutes: d.minutes })),
    ...[...PERIODS]
      .sort((a, b) => periodStart(a.id, state.time) - periodStart(b.id, state.time))
      .flatMap((p) => option(`until ${p.id} (${p.from})`, { kind: 'period', period: p.id })),
    ...people
  ]
}

/**
 * Waits at the player's place (between scenes only): the clock runs minute by minute to the wait's end, and stops as
 * soon as someone the schedules bring here arrives. Returns who arrived, if anyone.
 */
export function waitAt(content: Pack, state: GameState, wait: WaitFor): { state: GameState; minutes: number; arrived: string[] } {
  if (state.scene) throw new Error('A scene is in progress: end it before waiting.')
  const until = waitUntil(content, state, wait)
  if (until === undefined) throw new Error("There's nothing here to wait for.")
  const before = new Set(scheduledAt(content, state, state.at).map((s) => s.id))
  for (let t = state.time + 1; t <= until; t++) {
    const arrived = scheduledAt(content, state, state.at, t)
      .map((s) => s.id)
      .filter((id) => !before.has(id))
    if (arrived.length > 0 || t === until) return { state: { ...state, time: t }, minutes: t - state.time, arrived }
  }
  return { state, minutes: 0, arrived: [] }
}

/** A wait's end as the clock shows it, for the place view's choices. */
export const untilWords = (until: number): string => timeOfDay(until)
