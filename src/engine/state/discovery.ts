import { characterById, placeById, placeOfLocation, places, type Pack, type Place } from '@engine/pack'
import type { Haunt } from '@engine/characters'
import type { GameState } from './schema'
import { hauntNow } from './schedule'

/**
 * What the player knows of the map (time and travel §3, §7; Milestone 6 task 4): the locations they have discovered,
 * by codex id, and the haunts they know, by character and the haunt's place in their card's list. A place's region
 * and tier are discovered with it, so the map can always show the way down to it.
 */

/** A codex location id and the ids above it: `location.a.b.c`, then `location.a.b`, then `location.a`. */
const withAncestors = (id: string): string[] => {
  const parts = id.split('.')
  return parts.slice(1).map((_, i) => parts.slice(0, parts.length - i).join('.'))
}

/** Marks locations discovered, with what is above them. Discovering one twice changes nothing. */
export function discover(state: GameState, ids: string[]): GameState {
  const added = ids.flatMap(withAncestors).filter((id) => !state.discovered.includes(id))
  return added.length === 0 ? state : { ...state, discovered: [...state.discovered, ...new Set(added)] }
}

/** Marks haunts known, by their place in the character's card. Knowing one twice changes nothing. */
export function knowHaunts(state: GameState, id: string, indices: number[]): GameState {
  const had = state.knownHaunts[id] ?? []
  const added = [...new Set(indices)].filter((i) => !had.includes(i))
  if (added.length === 0) return state
  return { ...state, knownHaunts: { ...state.knownHaunts, [id]: [...had, ...added].sort((a, b) => a - b) } }
}

/**
 * Seen there (decided 2026-11-29, user): meeting someone at a haunt during its window makes the haunt known. Called
 * when a scene opens and when someone joins it, for the people arriving.
 */
export function seenThere(content: Pack, state: GameState, ids: string[], locationId: string): GameState {
  const place = placeOfLocation(content, locationId)?.id
  if (!place) return state
  return ids.reduce((s, id) => {
    const haunt = hauntNow(content, s, id)
    const index = haunt && haunt.location === place ? characterById(content, id)!.haunts.indexOf(haunt) : -1
    return index < 0 ? s : knowHaunts(s, id, [index])
  }, state)
}

/** A known haunt, as the map shows it under its place. */
export interface KnownHaunt {
  who: string
  haunt: Haunt
}

/** One location on the World Map, with what the player has found below it. */
export interface MapNode {
  id: string
  name: string
  /** A place: the only layer that can be a destination (time and travel §3). */
  place: boolean
  /** The place the scene is at, and the player's home. */
  here?: boolean
  home?: boolean
  /** Known haunts at a place (*proposed*: shown with their times). */
  haunts: KnownHaunt[]
  children: MapNode[]
}

const nameOf = (e: { label?: string | undefined; title: string }) => e.label ?? e.title

/**
 * The World Map as the player knows it: the discovered tiers in the setting's order, their discovered regions and
 * those regions' discovered places, in the codex's order. Undiscovered locations are never shown (§3).
 */
export function worldMap(content: Pack, state: GameState): MapNode[] {
  const found = new Set(state.discovered)
  const here = state.scene ? placeOfLocation(content, state.scene.locationId)?.id : undefined
  const home = state.player.home ? placeOfLocation(content, state.player.home)?.id : undefined
  const haunts = (place: string): KnownHaunt[] =>
    Object.entries(state.knownHaunts).flatMap(([who, indices]) =>
      indices.flatMap((i) => {
        const haunt = characterById(content, who)?.haunts[i]
        return haunt && haunt.location === place ? [{ who, haunt }] : []
      })
    )
  const placeNode = (p: Place): MapNode => ({
    id: p.id,
    name: nameOf(p.entry),
    place: true,
    ...(p.id === here && { here: true }),
    ...(p.id === home && { home: true }),
    haunts: haunts(p.id),
    children: []
  })
  const shown = places(content).filter((p) => found.has(p.id))
  // Tiers in the setting's order (top to bottom of the world), any the setting doesn't list after them.
  const rank = (id: string) => {
    const i = content.setting.tiers.findIndex((t) => `location.${t.id}` === id)
    return i < 0 ? content.setting.tiers.length : i
  }
  const tiers = content.codex
    .filter((e) => e.kind === 'location' && e.layer === 1 && found.has(e.id))
    .sort((a, b) => rank(a.id) - rank(b.id))
  return tiers.map((tier) => ({
    id: tier.id,
    name: nameOf(tier),
    place: false,
    haunts: [],
    children: content.codex
      .filter((e) => e.kind === 'location' && e.layer === 2 && e.id.startsWith(`${tier.id}.`) && found.has(e.id))
      .map((region) => ({
        id: region.id,
        name: nameOf(region),
        place: false,
        haunts: [],
        children: shown.filter((p) => p.region?.id === region.id).map(placeNode)
      }))
  }))
}

/** Whether the player has discovered a place, by its codex id. */
export const isDiscovered = (state: GameState, id: string): boolean => state.discovered.includes(id)

/** The place a codex id names, when it is one the player can go to: discovered and with a scene file. */
export function knownPlace(content: Pack, state: GameState, id: string): Place | undefined {
  const p = placeById(content, id)
  return p?.location && isDiscovered(state, id) ? p : undefined
}
