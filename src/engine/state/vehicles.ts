import { locationById, placeById, placeOfLocation, places, type Pack, type Place } from '@engine/pack'
import { heldPosition, routeAt, textureAt, type RoutePosition } from '@engine/world'
import type { GameState } from './schema'

/**
 * Places that move (time and travel §3; Milestone 6 task 5b): where a timetabled vehicle is, boarding it at a stop and
 * getting off where it is. Code only, from the clock; nothing about them is saved.
 */

/** Every place that moves, with its route. */
export const movingPlaces = (content: Pack): Place[] => places(content).filter((p) => p.location?.route)

/** Whether a place moves. */
export const moves = (content: Pack, placeId: string): boolean => !!placeById(content, placeId)?.location?.route

/**
 * Where a place that moves is now: from its timetable, or where the scene in it holds it (a stalled car in a bench
 * scenario). Undefined for a place that doesn't move.
 */
export function positionOf(content: Pack, state: GameState, placeId: string, time = state.time): RoutePosition | undefined {
  const place = placeById(content, placeId)
  const route = place?.location?.route
  if (!route) return undefined
  const held = state.scene?.setup?.held
  if (held && state.scene!.locationId === place.location!.id) return heldPosition(held)
  return routeAt(route, state.startDate, time)
}

/** The vehicles standing at a place with their doors open now, which can be boarded there. */
export function vehiclesAt(content: Pack, state: GameState, placeId: string, time = state.time): Place[] {
  const stop = placeById(content, placeId)?.location?.id
  return movingPlaces(content).filter((v) => {
    const p = positionOf(content, state, v.id, time)
    return !!p && 'at' in p && p.open && p.at === stop
  })
}

/** The stop a vehicle the player rides is at with its doors open, where they could get off now. */
export function stopNow(content: Pack, state: GameState, time = state.time): Place | undefined {
  const p = positionOf(content, state, state.at, time)
  return p && 'at' in p && p.open ? placeOfLocation(content, p.at) : undefined
}

/** The vehicle the player is riding, if they are on one. */
export const riding = (content: Pack, state: GameState): Place | undefined =>
  moves(content, state.at) ? placeById(content, state.at) : undefined

/**
 * What is outside a vehicle now, for the opening, the director and the writer (time and travel §3, "Riding is travel"):
 * at a stop or between two, with a few details from the stop it stands at.
 */
export function outsideText(content: Pack, state: GameState, placeId: string): string | undefined {
  const p = positionOf(content, state, placeId)
  if (!p) return undefined
  const name = (id: string) => locationById(content, id)?.name ?? id
  // Details only from a stop it stands at: between two, the car's own texture is the ride (a stop's platform crowd
  // would read as being there).
  const outside = 'at' in p ? locationById(content, p.at) : undefined
  const t = outside ? textureAt(outside.texture, state.time) : undefined
  const details = t ? [...t.sights.slice(0, 1), ...t.sounds.slice(0, 1)] : []
  const where =
    'at' in p ? `At ${name(p.at)}, doors ${p.open ? 'open' : 'shut'}.` : `Between ${name(p.between[0])} and ${name(p.between[1])}.`
  return [where, ...details.map((d) => `Outside: ${d}.`.replace(/\.\.$/, '.'))].join(' ')
}
