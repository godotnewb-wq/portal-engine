import { placeOfLocation, type Pack } from '@engine/pack'
import type { GameState } from './schema'
import { hauntNow, scheduledAt } from './schedule'
import { joinScene } from './state'
import { roomUnderCap, travellingWith } from './travel'

/**
 * Schedules during a scene (time and travel §6–7, Milestone 6 task 7): people arrive when their haunt here begins and
 * are told when their time here ends. Code only, and only in a scene in play (`scene.scheduled`); a bench scenario's
 * fixed cast bypasses the schedules. Party members and those going along follow the player, never their haunts.
 */

const placeOfScene = (content: Pack, state: GameState): string | undefined =>
  state.scene ? placeOfLocation(content, state.scene.locationId)?.id : undefined

/** Those present whose time here a haunt set, and who may still be held to it: not with the player, not kept on. */
function heldToHaunts(state: GameState): string[] {
  const scene = state.scene
  if (!scene?.scheduled) return []
  const coming = travellingWith(state)
  return scene.cast.filter(
    (id) => !scene.departed.includes(id) && scene.hauntsHere.includes(id) && !coming.includes(id) && scene.staying[id] === undefined
  )
}

/**
 * Whose time here ends within the ruleset's `cast.endsSoon` minutes, and in how many: still on a haunt here now, and
 * not on one here at some minute within it. Back-to-back windows at the same place run on.
 */
export function endingSoon(content: Pack, state: GameState): { id: string; minutes: number }[] {
  const place = placeOfScene(content, state)
  const soon = content.ruleset.cast.endsSoon
  return heldToHaunts(state).flatMap((id) => {
    if (hauntNow(content, state, id)?.location !== place) return []
    for (let m = 1; m <= soon; m++) if (hauntNow(content, state, id, state.time + m)?.location !== place) return [{ id, minutes: m }]
    return []
  })
}

/** Whose time here is over: present by a haunt here that has ended. They leave unless the scene gives them a reason to stay. */
export function dueToLeave(content: Pack, state: GameState): string[] {
  const place = placeOfScene(content, state)
  return heldToHaunts(state).filter((id) => hauntNow(content, state, id)?.location !== place)
}

/**
 * After a turn's time has passed: whoever's haunt here has begun and who isn't in the scene yet arrives, up to the
 * cast cap (`joinScene`), and the rest are In the room. Someone who left the scene doesn't come back by their schedule,
 * and anyone In the room whose time here is over is gone from it.
 */
export function scheduleArrivals(content: Pack, state: GameState): GameState {
  const scene = state.scene
  const place = placeOfScene(content, state)
  if (!scene?.scheduled || !place) return state
  const due = scheduledAt(content, state, place).map((s) => s.id)
  const inRoom = scene.inRoom.filter((id) => due.includes(id))
  const newcomers = due.filter((id) => !scene.cast.includes(id) && !inRoom.includes(id))
  let next: GameState = { ...state, scene: { ...scene, inRoom } }
  const room = roomUnderCap(content, next.scene!)
  const joining = newcomers.slice(0, room)
  for (const id of joining) next = joinScene(content, next, id)
  const played = scene.turns.length
  return {
    ...next,
    scene: {
      ...next.scene!,
      inRoom: [...next.scene!.inRoom, ...newcomers.slice(room)],
      arrivals: [...next.scene!.arrivals, ...joining.map((id) => ({ id, after: played }))]
    }
  }
}

/** Who arrived by their schedules after the last turn: the next turn's director and writer are told. */
export function justArrived(state: GameState): string[] {
  const scene = state.scene
  return scene ? scene.arrivals.filter((a) => a.after === scene.turns.length && !scene.departed.includes(a.id)).map((a) => a.id) : []
}
