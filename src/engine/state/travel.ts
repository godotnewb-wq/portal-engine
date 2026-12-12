import {
  characterById,
  crossesTier,
  locationById,
  placeById,
  placeNamed,
  placeOfLocation,
  travelMinutes,
  type Pack,
  type Place
} from '@engine/pack'
import type { Accompanying, GameState } from './schema'
import type { Scene } from './scene'
import { discover, seenThere } from './discovery'
import { scheduledAt } from './schedule'
import { joinScene } from './state'
import { moves, stopNow, vehiclesAt } from './vehicles'
import { MINUTES_PER_DAY } from '@engine/time'

/**
 * Travel (time and travel §3, §6; Milestone 6 task 5): where the player is, getting somewhere, and who goes along.
 * Travel costs time only (no gates or encounters until Milestones 10 and 12). Everything here is code: nothing about
 * going somewhere starts an LLM call.
 */

/** The place the player is at. */
export const placeOfPlayer = (content: Pack, state: GameState): Place | undefined => placeById(content, state.at)

/** Who goes with the player wherever they go: the party, then anyone accompanying them. */
export const travellingWith = (state: GameState): string[] => [...state.party, ...state.accompanying.map((a) => a.id)]

/**
 * Who is at a place when a scene opens there (time and travel §7, Milestone 6 task 6): the party and accompanying
 * characters, then whoever the schedules put there now, up to the ruleset's cast cap (the party counts toward it). The
 * rest are In the room. The party and those going along are always in the cast, even past the cap.
 */
export function castAt(content: Pack, state: GameState, place: string): { cast: string[]; inRoom: string[] } {
  const coming = travellingWith(state)
  const scheduled = scheduledAt(content, state, place)
    .map((s) => s.id)
    .filter((id) => !coming.includes(id))
  return capped(content, coming, scheduled)
}

/** Those already here, then the others in order while there is room under the cap; the rest are In the room. */
function capped(content: Pack, here: string[], others: string[]): { cast: string[]; inRoom: string[] } {
  const room = Math.max(0, content.ruleset.cast.cap - here.length)
  return { cast: [...here, ...others.slice(0, room)], inRoom: others.slice(room) }
}

/**
 * Accompanying characters whose end condition names a place, once the player is there: the condition is met, and they
 * go back to their schedule at the current time (npc design §2). A condition in other words (a time, "until the job is
 * done") is the director's to end, since only it can judge them.
 */
function arrivedFor(content: Pack, state: GameState, place: string): GameState {
  const met = (a: Accompanying) => a.until !== undefined && placeNamed(content, stripUntil(a.until))?.id === place
  return state.accompanying.some(met) ? { ...state, accompanying: state.accompanying.filter((a) => !met(a)) } : state
}

/** "until you reach the market" or "to the market" read as the place's name. */
const stripUntil = (until: string): string =>
  until
    .trim()
    .replace(/^(?:until|till|as far as|all the way to|to)\s+/i, '')
    .replace(/^(?:you|we|they|the player)\s+(?:reach|get to|arrive at|are at)\s+/i, '')
    .replace(/[.!]+$/, '')

/**
 * Where the player could go from here, and how long each takes: every discovered place with a scene file but this one,
 * that the travel table can reach.
 */
export function destinations(content: Pack, state: GameState): { place: Place; minutes: number; crossesTier: boolean }[] {
  const from = placeOfPlayer(content, state)
  // On a vehicle, the way off is its stop (task 5b), not the map; and a place that moves is boarded, never gone to.
  if (!from || moves(content, from.id)) return []
  return state.discovered.flatMap((id) => {
    const place = placeById(content, id)
    if (!place?.location || place.id === from.id || moves(content, place.id)) return []
    const minutes = travelMinutes(content, from, place)
    return minutes === undefined ? [] : [{ place, minutes, crossesTier: crossesTier(from, place) }]
  })
}

/**
 * Going somewhere between scenes (from the World Map, or once a scene that set off for another tier has closed): the
 * clock moves by the travel time, the player is at the destination, and it is discovered. Accompanying characters whose
 * condition was reaching it stop. Refused during a scene, which moves by words (`moveScene`) or ends first.
 */
export function travelTo(content: Pack, state: GameState, placeId: string): { state: GameState; minutes: number } {
  if (state.scene) throw new Error('A scene is in progress: end it before going somewhere.')
  const from = placeOfPlayer(content, state)
  const to = placeById(content, placeId)
  if (!to?.location) throw new Error(`"${placeId}" isn't a place you can go to.`)
  if (!from) throw new Error(`The player is at an unknown place, "${state.at}".`)
  if (to.id === from.id) return { state, minutes: 0 }
  // Boarding a vehicle at its stop, or getting off at the stop it is at (task 5b): no time passes.
  const arrived = { from: from.id, at: state.time, minutes: 0 }
  const ride = (onto: string) => ({
    state: arrivedFor(content, discover({ ...state, at: onto, arrived }, [onto]), onto),
    minutes: 0
  })
  if (moves(content, to.id)) {
    if (!vehiclesAt(content, state, from.id).some((v) => v.id === to.id)) throw new Error(`${to.location.name} isn't at this stop now.`)
    return ride(to.id)
  }
  if (moves(content, from.id)) {
    if (stopNow(content, state)?.id !== to.id) throw new Error(`You can only get off where ${from.location?.name ?? 'it'} stops.`)
    return ride(to.id)
  }
  const minutes = travelMinutes(content, from, to)
  if (minutes === undefined) throw new Error(`There's no way from ${from.location?.name ?? from.id} to ${to.location.name}.`)
  // When and from where, for the next scene's opening (Milestone 6.5 task 12).
  const came = { from: from.id, at: state.time + minutes, minutes }
  const moved = arrivedFor(content, discover({ ...state, at: to.id, time: state.time + minutes, arrived: came }, [to.id]), to.id)
  return { state: moved, minutes }
}

/** Where a move in a scene goes, once checked (`validateMove` in the scene). */
export interface SceneMove {
  /** The destination, by codex place id, and its scene file. */
  place: string
  location: string
  /** Its name, for the logs. */
  name: string
  /** People present who come along besides the party and accompanying characters. */
  with: string[]
  minutes: number
  crossesTier: boolean
}

/** Closes the stays of those left behind after `played` turns, as a departure does. */
function leftAt(presence: Scene['presence'], leaving: string[], played: number): Scene['presence'] {
  const next = { ...presence }
  for (const id of leaving) {
    const stays = next[id]
    if (stays?.length) next[id] = [...stays.slice(0, -1), { ...stays.at(-1)!, left: played }]
  }
  return next
}

/**
 * The scene moves to another place in the same tier (time and travel §3, "Moving and scenes"), after the turn that set
 * off. The party, accompanying characters and those the director said come along go; everyone else stays behind and
 * leaves the scene, still a witness to what they saw. The clock moves by the travel time; whoever the schedules put at
 * the new place joins (`joinScene`) up to the cast cap, and the rest are In the room; its walk-ons are the place's.
 */
export function moveScene(content: Pack, state: GameState, move: SceneMove): GameState {
  const scene = state.scene
  if (!scene) throw new Error('No scene in progress')
  const location = locationById(content, move.location)
  const place = placeOfLocation(content, move.location)
  if (!location || !place) throw new Error(`Unknown location "${move.location}"`)
  const coming = new Set([...travellingWith(state), ...move.with])
  const here = scene.cast.filter((id) => !scene.departed.includes(id))
  const staying = here.filter((id) => !coming.has(id))
  const played = scene.turns.length
  let moved: GameState = {
    ...state,
    time: state.time + move.minutes,
    at: place.id,
    arrived: { from: state.at, at: state.time + move.minutes, minutes: move.minutes },
    scene: {
      ...scene,
      locationId: move.location,
      walkOns: location.walkOns.map((w) => w.id),
      departed: [...scene.departed, ...staying],
      presence: leftAt(scene.presence, staying, played),
      // Those who came along chose to: no haunt holds them here (task 7). Whoever joins here is added by `joinScene`.
      hauntsHere: [],
      moves: [...scene.moves, { after: played, from: scene.locationId, to: move.location, minutes: move.minutes }]
    }
  }
  moved = arrivedFor(content, discover(moved, [place.id]), place.id)
  // Those who came along were seen here too, if this is a haunt of theirs.
  moved = seenThere(
    content,
    moved,
    here.filter((id) => coming.has(id)),
    move.location
  )
  // Whoever the schedules put at the new place joins, up to the cast cap; the rest are In the room (task 6). The room
  // left behind stays behind.
  const present = here.filter((id) => coming.has(id))
  const waiting = scheduledAt(content, moved, place.id)
    .map((s) => s.id)
    .filter((id) => !present.includes(id))
  const { cast: joining, inRoom } = capped(content, present, waiting)
  for (const id of joining.filter((x) => !present.includes(x))) moved = joinScene(content, moved, id)
  return { ...moved, scene: { ...moved.scene!, inRoom } }
}

/** Who came into the scene when it last moved, by id: the people the schedules put at the new place. */
export function arrivedWithMove(scene: Scene): string[] {
  const last = scene.moves.at(-1)
  if (!last) return []
  return Object.entries(scene.presence).flatMap(([id, stays]) => (stays.some((s) => s.joined === last.after && last.after > 0) ? [id] : []))
}

/** The places a scene has been at, in order: where it opened, then each move. */
export const placesOfScene = (scene: Scene): string[] => [scene.moves[0]?.from ?? scene.locationId, ...scene.moves.map((m) => m.to)]

/**
 * Whether a character can start going along with the player (npc design §2), and why not: Recurring and Major
 * Characters only (a walk-on has no card to come back to), not a party member, not already going along, and under the
 * ruleset's cap. Undefined when they can.
 */
export function accompanyProblem(content: Pack, state: GameState, id: string): string | undefined {
  const c = characterById(content, id)
  if (!c) return `no character "${id}"`
  if (!['recurring', 'major'].includes(c.tier)) return `${id} isn't a Recurring or Major Character`
  if (state.party.includes(id)) return `${id} is in the party`
  if (state.accompanying.some((a) => a.id === id)) return `${id} is already going along`
  const max = content.ruleset.accompany.max
  if (state.accompanying.length >= max) return `at most ${max} can go along at once`
  return undefined
}

/** Starts someone going along with the player; `accompanyProblem` first. */
export const startAccompanying = (state: GameState, a: Omit<Accompanying, 'since'>): GameState => ({
  ...state,
  accompanying: [...state.accompanying, { ...a, since: state.time }]
})

/** Someone stops going along: they are back on their schedule at the current time. */
export const stopAccompanying = (state: GameState, id: string): GameState => ({
  ...state,
  accompanying: state.accompanying.filter((a) => a.id !== id)
})

/** How many more people the cast can take now, under the ruleset's cap. */
export const roomUnderCap = (content: Pack, scene: Scene): number =>
  Math.max(0, content.ruleset.cast.cap - scene.cast.filter((id) => !scene.departed.includes(id)).length)

/**
 * Someone In the room is drawn into the scene (time and travel §7): the player spoke to them, or the director brought
 * them in. They join the cast (`joinScene`) when a place under the cap is free; otherwise nothing changes.
 */
export function drawIn(content: Pack, state: GameState, id: string): GameState {
  const scene = state.scene
  if (!scene?.inRoom.includes(id) || roomUnderCap(content, scene) === 0) return state
  return joinScene(content, state, id)
}

/**
 * The location log (npc design §2, task 6): what each walk-on did at this place in a turn, kept per place and walk-on
 * (the newest wins), and anything older than the ruleset's `cast.logDays` dropped.
 */
export function logWalkOns(content: Pack, state: GameState, walkOns: { id: string; line: string }[]): GameState {
  const scene = state.scene
  const place = scene ? placeOfLocation(content, scene.locationId)?.id : undefined
  if (!scene || !place) return state
  const oldest = state.time - content.ruleset.cast.logDays * MINUTES_PER_DAY
  const kept = state.locationLog.filter((e) => e.at >= oldest && !(e.place === place && walkOns.some((w) => w.id === e.walkOn)))
  if (walkOns.length === 0 && kept.length === state.locationLog.length) return state
  return {
    ...state,
    locationLog: [...kept, ...walkOns.map((w) => ({ place, walkOn: w.id, line: w.line, at: state.time, scene: scene.id }))]
  }
}

/** This place's walk-ons from earlier scenes, within the log's days: what the director and writer see on a return. */
export function loggedHere(content: Pack, state: GameState): GameState['locationLog'] {
  const scene = state.scene
  const place = scene ? placeOfLocation(content, scene.locationId)?.id : undefined
  const oldest = state.time - content.ruleset.cast.logDays * MINUTES_PER_DAY
  return state.locationLog.filter((e) => e.place === place && e.scene !== scene?.id && e.at >= oldest)
}
