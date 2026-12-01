import { firstName } from '@engine/core'
import { characterById, locationById, placeOfLocation, type Pack } from '@engine/pack'
import { dueToLeave, endingSoon, hauntNow, justArrived, loggedHere, roomUnderCap, type GameState } from '@engine/state'
import { agoWords, daysSince } from '@engine/time'

/**
 * Who is In the room, and what a place remembers (time and travel §7; npc design §2; Milestone 6 task 6). Code only:
 * the director and writer read these lines, and the director's `draw_in` is checked here.
 */

const normalize = (s: string) => s.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')

/** A person as the player would see them: by first name once met (they have shared a scene), else by their look. */
export function seenAs(content: Pack, state: GameState, id: string): string {
  const c = characterById(content, id)
  if (!c) return id
  if (state.lastSeen[id] !== undefined) return firstName(c.name)
  return c.appearance.match(/^.*?[.!?](?=\s|$)/)?.[0]?.replace(/[.!?]$/, '') ?? c.appearance
}

/**
 * The people In the room, one line each: how the player would know them and why they're here. For the director with
 * their id, so it can draw one in, and a note when the player hasn't met them.
 */
export function inRoomLines(content: Pack, state: GameState, forDirector: boolean): string[] {
  const here = state.scene ? placeOfLocation(content, state.scene.locationId)?.id : undefined
  return (state.scene?.inRoom ?? []).map((id) => {
    // Why they're here, when it's their haunt (a bench scene can put anyone anywhere).
    const haunt = hauntNow(content, state, id)
    const note = haunt && haunt.location === here ? haunt.note.replace(/[.\s]+$/, '') : undefined
    const met = state.lastSeen[id] !== undefined
    const who = forDirector
      ? `${seenAs(content, state, id)} [${id}]${met ? '' : ", whom the player hasn't met"}`
      : seenAs(content, state, id)
    return `- ${who}${note ? `: ${note}` : ''}.`
  })
}

/**
 * The director's `draw_in`, checked: only people In the room, and only while there is a place under the cap after this
 * turn's departures. The rest wait in the room, with a correction.
 */
export function validateDrawIn(content: Pack, state: GameState, raw: string[], leaving: string[], fix: (why: string) => void): string[] {
  const scene = state.scene!
  let room = roomUnderCap(content, scene) + leaving.length
  const drawn: string[] = []
  for (const w of raw) {
    const asked = normalize(w)
    const id = scene.inRoom.find((x) => {
      const c = characterById(content, x)
      return normalize(x) === asked || (c && (normalize(c.name) === asked || normalize(firstName(c.name)) === asked))
    })
    if (!id) fix(`"${w}" isn't In the room`)
    else if (drawn.includes(id)) continue
    else if (room <= 0) fix(`${id} stays In the room: the scene is full (at most ${content.ruleset.cast.cap})`)
    else {
      drawn.push(id)
      room--
    }
  }
  return drawn
}

/** The walk-ons seen here in earlier scenes (the location log), for the director and writer on a return visit. */
export function loggedLines(content: Pack, state: GameState): string[] {
  const location = locationById(content, state.scene!.locationId)
  return loggedHere(content, state).flatMap((e) => {
    const w = location?.walkOns.find((x) => x.id === e.walkOn)
    if (!w) return []
    return [`- ${w.label}${w.name ? ` (${w.name})` : ''}, ${agoWords(daysSince(e.at, state.time))}: ${e.line}`]
  })
}

/**
 * The director's `stays` (task 7): only someone whose time here is over or about to be, with a reason in words; the
 * reason is kept on the scene and in the plan, so the logs say why they stayed.
 */
export function validateStays(
  content: Pack,
  state: GameState,
  raw: { who: string; reason: string }[],
  fix: (why: string) => void
): { who: string; reason: string }[] {
  const held = [...dueToLeave(content, state), ...endingSoon(content, state).map((e) => e.id)]
  const kept: { who: string; reason: string }[] = []
  for (const s of raw) {
    const asked = normalize(s.who)
    const id = held.find((x) => {
      const c = characterById(content, x)
      return normalize(x) === asked || (c && (normalize(c.name) === asked || normalize(firstName(c.name)) === asked))
    })
    if (!id) fix(`"${s.who}" has no time here running out`)
    else if (!s.reason.trim()) fix(`${id} can't stay without a reason`)
    else if (!kept.some((k) => k.who === id)) kept.push({ who: id, reason: s.reason.trim() })
  }
  return kept
}

/**
 * Told, then leaves (time and travel §7): whoever's time here is over leaves this turn unless the plan gives them a
 * reason to stay. Added to the plan's departures, with a correction.
 */
export function timeUp(content: Pack, state: GameState, leaves: string[], stays: { who: string }[], fix: (why: string) => void): string[] {
  const going = dueToLeave(content, state).filter((id) => !leaves.includes(id) && !stays.some((s) => s.who === id))
  for (const id of going) fix(`${id}'s time here is over: leaves`)
  return [...leaves, ...going]
}

/** What the director is told about people's schedules this turn: who just arrived, whose time ends soon, whose is over. */
export function scheduleLines(content: Pack, state: GameState): { arrived: string[]; soon: string[]; over: string[] } {
  const name = (id: string) => firstName(characterById(content, id)?.name ?? id)
  const here = state.scene ? placeOfLocation(content, state.scene.locationId)?.id : undefined
  return {
    arrived: justArrived(state).map((id) => {
      const h = hauntNow(content, state, id)
      return `- ${name(id)}${h && h.location === here ? `: ${h.note.replace(/[.\s]+$/, '')}` : ''}.`
    }),
    soon: endingSoon(content, state).map((e) => `- ${name(e.id)}: in about ${e.minutes} minute${e.minutes === 1 ? '' : 's'}.`),
    over: dueToLeave(content, state).map((id) => `- ${name(id)}.`)
  }
}
