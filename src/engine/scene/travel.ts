import { firstName } from '@engine/core'
import {
  characterById,
  crossesTier,
  placeById,
  placeNamed,
  placeOfLocation,
  places,
  travelMinutes,
  type Pack,
  type Place
} from '@engine/pack'
import {
  accompanyProblem,
  destinations,
  moves,
  outsideText,
  placeOfPlayer,
  placesOfScene,
  stopNow,
  travellingWith,
  vehiclesAt,
  type Bookkeeping,
  type GameState,
  type SceneMove
} from '@engine/state'
import { presentId } from './planShape'
import { presentCast } from './sceneText'
import type { TurnTrace } from './trace'

/**
 * Going somewhere by words in a scene, and going along with the player (time and travel §3; npc design §2; Milestone 6
 * task 5). The director names the destination and who comes in words; the game matches them to the pack and decides
 * the rest: how long the way takes, whether it leaves the tier (which ends the scene), and who may go along.
 */

/** A place's first sentence: enough for the director to pick somewhere fitting ("somewhere to eat"). */
const gist = (p: Place): string => (p.location?.description ?? '').match(/^.*?[.!?](?=\s|$)/)?.[0] ?? p.location?.description ?? ''

const where = (p: Place) => [p.region?.label ?? p.region?.title, p.tier?.label ?? p.tier?.title].filter(Boolean).join(', ')

/**
 * Places the player could go, for the director's `move`: every discovered place (with the minutes and whether it
 * leaves the tier), then the places in this region they haven't found yet, for a request to find somewhere new ("I look
 * for somewhere to eat"): the nearest fitting authored place (until Milestone 8 can make one).
 */
export function placeLines(content: Pack, state: GameState): { known: string[]; nearby: string[] } {
  const here = placeOfPlayer(content, state)
  if (!here) return { known: [], nearby: [] }
  // On board a place that moves (task 5b): the way off is where it stops.
  if (moves(content, here.id)) {
    const stop = stopNow(content, state)
    return {
      known: [
        stop
          ? `- ${stop.location!.name} (get off here: it stands there now, doors open). ${gist(stop)}`
          : `- Nowhere: ${here.location!.name} is between stops.`
      ],
      nearby: []
    }
  }
  const known = [
    ...vehiclesAt(content, state, here.id).map((v) => `- ${v.location!.name} (board it: it stands here now, doors open). ${gist(v)}`),
    ...destinations(content, state).map(
      (d) => `- ${d.place.location!.name} (${where(d.place)}): ${d.minutes} min${d.crossesTier ? ', another tier' : ''}. ${gist(d.place)}`
    )
  ]
  const nearby = places(content)
    .filter(
      (p) => p.location && !p.location.route && p.id !== here.id && p.region?.id === here.region?.id && !state.discovered.includes(p.id)
    )
    .map((p) => `- ${p.location!.name}: ${travelMinutes(content, here, p)} min. ${gist(p)}`)
  return { known, nearby }
}

/** What is outside the scene's place when it moves (task 5b), for the opening, the director and the writer. */
export const outsideNow = (content: Pack, state: GameState): string | undefined =>
  state.scene ? outsideText(content, state, placeOfLocation(content, state.scene.locationId)?.id ?? '') : undefined

/**
 * The director's `move`, checked: the destination must be a place the player knows, or one in this region they don't
 * yet (found by looking), and not this one; `with` names people present, besides the party and those going along, who
 * always come. Only they cross a tier: anyone else needs `set_accompanying` first, which is checked before this.
 */
export function validateMove(
  content: Pack,
  state: GameState,
  raw: { to: string; with: string[] } | undefined,
  joining: string[],
  fix: (why: string) => void
): SceneMove | undefined {
  const asked = raw?.to.trim() ?? ''
  if (!asked) return undefined
  const here = placeOfPlayer(content, state)
  const scene = state.scene!
  const place = placeNamed(content, asked) ?? placeById(content, asked) ?? places(content).find((p) => p.location?.id === asked)
  if (!here || !place?.location) {
    fix(`no move: "${asked}" isn't a place`)
    return undefined
  }
  if (place.id === here.id) {
    fix(`no move: the scene is already at ${place.location.name}`)
    return undefined
  }
  // Places that move (task 5b): on board, the only way off is the stop it is at, and getting off in another tier from
  // where the scene began ends the scene; a vehicle is boarded only where it stands with its doors open. Neither takes
  // time: the ride is the travel.
  const ride = ridingMove(content, state, here, place, fix)
  if (ride === null) return undefined
  const nearby = place.region?.id === here.region?.id
  if (!ride && !state.discovered.includes(place.id) && !nearby) {
    fix(`no move: the player doesn't know ${place.location.name}, and it isn't nearby`)
    return undefined
  }
  const minutes = ride ? 0 : travelMinutes(content, here, place)
  if (minutes === undefined) {
    fix(`no move: there's no way from ${here.location?.name} to ${place.location.name}`)
    return undefined
  }
  const crosses = ride ? ride.crosses : crossesTier(here, place)
  const always = [...travellingWith(state), ...joining]
  const going: string[] = []
  for (const w of raw!.with) {
    const id = presentId(content, scene, w)
    if (!id) fix(`"${w}" can't come along: not present`)
    else if (always.includes(id) || going.includes(id)) continue
    else if (crosses) fix(`${id} stays: only the party and those going along cross to another tier`)
    else going.push(id)
  }
  return { place: place.id, location: place.location.id, name: place.location.name, with: going, minutes, crossesTier: crosses }
}

/**
 * A move onto or off a place that moves (task 5b): `{ crosses }` when it's one, undefined for an ordinary move, and
 * null (with a correction) when it can't happen now.
 */
function ridingMove(
  content: Pack,
  state: GameState,
  here: Place,
  to: Place,
  fix: (why: string) => void
): { crosses: boolean } | undefined | null {
  if (moves(content, here.id)) {
    const stop = stopNow(content, state)
    if (!stop) {
      fix(`no move: ${here.location?.name} is between stops, and no one can get off`)
      return null
    }
    if (stop.id !== to.id) {
      fix(`no move: ${here.location?.name} is at ${stop.location?.name}, the only place to get off now`)
      return null
    }
    // The tier rule applies at getting off, against where the scene began (time and travel §3).
    const began = placeOfLocation(content, placesOfScene(state.scene!)[0]!)
    return { crosses: began?.tier?.id !== to.tier?.id }
  }
  if (moves(content, to.id)) {
    if (!vehiclesAt(content, state, here.id).some((v) => v.id === to.id)) {
      fix(`no move: ${to.location?.name} isn't at ${here.location?.name} now`)
      return null
    }
    return { crosses: false }
  }
  return undefined
}

/** The director's `set_accompanying`, checked (`accompanyProblem`): present, eligible, and under the cap. */
export function validateAccompanying(
  content: Pack,
  state: GameState,
  raw: { who: string; reason: string; until: string }[],
  fix: (why: string) => void
): { who: string; reason: string; until?: string }[] {
  const scene = state.scene!
  const kept: { who: string; reason: string; until?: string }[] = []
  for (const a of raw) {
    const id = presentId(content, scene, a.who)
    if (!id) {
      fix(`"${a.who}" can't go along: not present`)
      continue
    }
    const sofar = {
      ...state,
      accompanying: [...state.accompanying, ...kept.map((k) => ({ id: k.who, reason: k.reason, since: state.time }))]
    }
    const problem = accompanyProblem(content, sofar, id)
    if (problem) {
      fix(`${id} can't go along: ${problem}`)
      continue
    }
    const until = a.until.trim()
    kept.push({ who: id, reason: a.reason.trim() || 'going along', ...(until && { until }) })
  }
  return kept
}

/** The director's `end_accompanying`, checked: only someone going along can stop. */
export function validateUnaccompanying(
  content: Pack,
  state: GameState,
  raw: { who: string; reason: string }[],
  fix: (why: string) => void
): { who: string; reason: string }[] {
  return raw.flatMap((a) => {
    const id = presentId(content, state.scene!, a.who) ?? state.accompanying.find((x) => x.id === a.who.trim())?.id
    if (!id || !state.accompanying.some((x) => x.id === id)) {
      fix(`"${a.who}" isn't going along with the player`)
      return []
    }
    return [{ who: id, reason: a.reason.trim() }]
  })
}

/**
 * What the writer is told when the turn sets off (Milestone 6 task 5): where to, how far, who comes and who stays. The
 * arrival is the next turn's, where whoever is there is known; written here, the writer would invent them.
 */
export function settingOffText(content: Pack, state: GameState, move: SceneMove): string {
  const scene = state.scene!
  const place = placeById(content, move.place)!
  const name = (id: string) => firstName(characterById(content, id)?.name ?? id)
  const coming = new Set([...travellingWith(state), ...move.with])
  const here = presentCast(scene)
  const withYou = here.filter((id) => coming.has(id)).map(name)
  const staying = here.filter((id) => !coming.has(id)).map(name)
  const boarding = moves(content, move.place)
  const gettingOff = moves(content, state.at)
  return [
    boarding
      ? `This turn ends with you boarding ${place.location!.name}.`
      : gettingOff
        ? `This turn ends with you getting off at ${place.location!.name}.`
        : `This turn ends with you setting off for ${place.location!.name}, ${move.minutes} minutes away${move.crossesTier ? `, in ${place.tier?.label ?? place.tier?.title}` : ''}.`,
    withYou.length > 0 ? `Coming with you: ${withYou.join(', ')}.` : 'No one comes with you.',
    staying.length > 0 && `Staying here: ${staying.join(', ')}.`,
    "Show you setting off; don't write the way there or the arrival."
  ]
    .filter(Boolean)
    .join(' ')
}

/** A turn's travel in read-out lines, for Turn details and the bench report (not the AI scorer's view of the plan). */
export function travelLines(
  plan: {
    move?: SceneMove
    accompany?: { who: string; reason: string; until?: string }[]
    unaccompany?: { who: string; reason: string }[]
    draw_in?: string[]
    stays?: { who: string; reason: string }[]
  },
  nameOf: (id: string) => string
): string[] {
  const m = plan.move
  return [
    m &&
      `Sets off for ${m.name} (${m.minutes} min${m.crossesTier ? ', another tier: the scene ends' : ''})${m.with.length > 0 ? `, with ${m.with.map(nameOf).join(', ')}` : ''}`,
    ...(plan.accompany ?? []).map(
      (a) => `${nameOf(a.who)} goes along: ${a.reason}${a.until ? ` (until ${a.until.replace(/^until\s+/i, '')})` : ''}`
    ),
    ...(plan.unaccompany ?? []).map((a) => `${nameOf(a.who)} stops going along${a.reason ? `: ${a.reason}` : ''}`),
    ...(plan.draw_in ?? []).map((id) => `${nameOf(id)} comes in from the room`),
    ...(plan.stays ?? []).map((s) => `${nameOf(s.who)} stays past their time: ${s.reason}`)
  ].filter((x): x is string => !!x)
}

/** A codex place id or scene file id, read out: `location.ada.west.the-yard` as "the yard". */
const placeWords = (id: string): string => (id.split('.').at(-1) ?? id).replace(/-/g, ' ')

/**
 * A turn's time and who is where, in read-out lines (Milestone 6 task 10), for Turn details and the bench report: the
 * clock and the minutes, a move, who arrived on their own schedule, whose time here was ending or over, and why the
 * scene ended by itself.
 */
export function worldLines(world: NonNullable<TurnTrace['world']>, nameOf: (id: string) => string): string[] {
  const names = (ids: string[]) => ids.map(nameOf).join(', ')
  return [
    `Clock: ${world.clock.before} → ${world.clock.after} (${world.minutes} min)`,
    world.place.before !== world.place.after && `Moved: ${placeWords(world.place.before)} → ${placeWords(world.place.after)}`,
    world.arrived.length > 0 && `Arrived on their own schedule: ${names(world.arrived)}`,
    world.soon.length > 0 && `Time here ending soon: ${names(world.soon)}`,
    world.over.length > 0 && `Time here over: ${names(world.over)}`,
    world.endedBy === 'empty' && 'The scene ended: no one but the party was left',
    world.endedBy === 'travel' && 'The scene ended: set off for another tier'
  ].filter((x): x is string => !!x)
}

/** What a turn's records told the player of the map (task 4), in read-out lines: places discovered and haunts learned. */
export function discoveryLines(records: Pick<Bookkeeping, 'places' | 'haunts'>, nameOf: (id: string) => string): string[] {
  return [
    ...(records.places ?? []).map((p) => `Discovered ${placeWords(p.place)} (“${p.words}”)`),
    ...(records.haunts ?? []).map((h) => `Learned where ${nameOf(h.who)} can be found: ${placeWords(h.place)} (“${h.words}”)`)
  ]
}
