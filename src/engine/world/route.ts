import { z } from 'zod'
import { IdSchema } from '@engine/core'
import { inWindow, minutesOf, MINUTES_PER_DAY, TimeOfDaySchema, timeOfDay } from '@engine/time'

/**
 * A place that moves on a timetable (time and travel §3, "Places that move"; Milestone 6 task 5b): a tram car, a train,
 * a ferry. Its stops are places, by scene file id, in order; after the last it runs back to the first. At each stop it
 * waits `wait` minutes with its doors open, then takes `next` minutes to the following stop. Outside its service hours it
 * waits at the stop it `rests` at, doors shut. Where it is follows from the clock, as a haunt does: nothing is saved.
 */
export const RouteSchema = z
  .object({
    stops: z.array(z.object({ place: IdSchema, wait: z.number().int().min(0), next: z.number().int().min(1) }).strict()).min(2),
    /** Its service hours: a window like a haunt's, crossing midnight when `to` comes first. */
    hours: z
      .object({
        from: TimeOfDaySchema,
        to: TimeOfDaySchema,
        days: z.union([z.enum(['weekdays', 'weekends']), z.array(z.string().min(1)).min(1)]).optional()
      })
      .strict(),
    /** The stop it waits at outside its service hours, doors shut. */
    rests: IdSchema
  })
  .strict()
export type Route = z.infer<typeof RouteSchema>

/** Where a place that moves is: at a stop (doors open or shut), or between two stops, by scene file id. */
export type RoutePosition = { at: string; open: boolean } | { between: [string, string] }

/** A scene setup can hold a place that moves where it is for the scene (a car stalled on the mid-span). */
export const HeldSchema = z.union([z.object({ at: IdSchema }).strict(), z.object({ between: z.tuple([IdSchema, IdSchema]) }).strict()])
export type Held = z.infer<typeof HeldSchema>

/** The minutes one full loop of the route takes. */
export const loopMinutes = (route: Route): number => route.stops.reduce((n, s) => n + s.wait + s.next, 0)

/**
 * Where a route puts its vehicle at a game time. In service, the minutes since this service window began place it on
 * the loop, which starts at the first stop; out of service, it waits where it rests.
 */
export function routeAt(route: Route, startDate: string, time: number): RoutePosition {
  if (!inWindow(route.hours, startDate, time)) return { at: route.rests, open: false }
  // The window began at the latest `from` at or before now: windows are shorter than a day.
  const since = (minutesOf(timeOfDay(time)) - minutesOf(route.hours.from) + MINUTES_PER_DAY) % MINUTES_PER_DAY
  let t = since % loopMinutes(route)
  for (const [i, s] of route.stops.entries()) {
    if (t < s.wait) return { at: s.place, open: true }
    t -= s.wait
    if (t < s.next) return { between: [s.place, route.stops[(i + 1) % route.stops.length]!.place] }
    t -= s.next
  }
  return { at: route.stops[0]!.place, open: true }
}

/** Where a held setup keeps it. */
export const heldPosition = (held: Held): RoutePosition => ('at' in held ? { at: held.at, open: false } : { between: held.between })

/** A route's problems the schema can't see, given the scene files that exist. */
export function routeProblems(route: Route, scenes: Set<string>): string[] {
  const problems: string[] = []
  for (const s of route.stops) if (!scenes.has(s.place)) problems.push(`stop "${s.place}" isn't a scene file`)
  if (!route.stops.some((s) => s.place === route.rests)) problems.push(`it rests at "${route.rests}", which isn't one of its stops`)
  if (route.hours.from === route.hours.to) problems.push('its service hours are empty')
  return problems
}
