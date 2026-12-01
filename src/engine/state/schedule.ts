import { characterById, type Pack } from '@engine/pack'
import type { Haunt } from '@engine/characters'
import { clockLabel, inWindow } from '@engine/time'
import type { GameState } from './schema'

/** The clock as the player sees it, for this game: "Tue 10 Mar, 21:40" (time and travel §2). */
export const clockOf = (state: GameState): string => clockLabel(state.startDate, state.time)

/**
 * Where a character's schedule puts them at a time (npc design §2, Haunts): the haunt in force, or none (off-screen,
 * somewhere unremarkable). Party members and accompanying characters follow the player, so their haunts pause while
 * they're with them (time and travel §7; npc design §2). Haunts don't overlap (the pack checks refuse it), so at most one is in force.
 */
export function hauntNow(content: Pack, state: GameState, id: string, time = state.time): Haunt | undefined {
  if (state.party.includes(id) || state.accompanying.some((a) => a.id === id)) return undefined
  return characterById(content, id)?.haunts.find((h) => inWindow(h, state.startDate, time))
}

/**
 * Who the schedules put at a place at a time, with the haunt that does (milestone 6, task 1): the start of a scene's
 * cast and of the place view's "who is here". `place` is the place's codex id, as a haunt names it.
 */
export function scheduledAt(content: Pack, state: GameState, place: string, time = state.time): { id: string; haunt: Haunt }[] {
  return content.characters.flatMap((c) => {
    const haunt = hauntNow(content, state, c.id, time)
    return haunt && haunt.location === place ? [{ id: c.id, haunt }] : []
  })
}

/**
 * What a character wants in the scene in progress (npc design §3, "A card fits any day"; Milestone 6 task 3): the scene
 * setup's aim for them when it has one (a staged scene: the opening, a bench scenario), else their card's current aim.
 */
export function aimOf(content: Pack, state: GameState, id: string): string {
  return state.scene?.setup?.aims[id] ?? characterById(content, id)?.agenda.current ?? ''
}
