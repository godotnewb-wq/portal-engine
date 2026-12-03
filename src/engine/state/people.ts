import { firstName } from '@engine/core'
import { characterById, type Pack } from '@engine/pack'
import type { GameState } from './schema'
import { hauntNow, scheduledAt } from './schedule'
import { travellingWith } from './travel'

/**
 * How the player knows people (time and travel §7; npc design §2; Milestone 6 task 8): by name once they have shared a
 * scene (`lastSeen`) or been named to the player (`named`), and by their look until then.
 */

/**
 * Whether the player knows someone's name: met, named to them or by them, in their party, or someone the pack gives a
 * tie with the player (the friend, the landlady, the bartender who keeps their slate), whom they knew before the game
 * began. A card's starting meters are first impressions, which a stranger has too, so they don't count (m6-set-4).
 */
export const knownByName = (_content: Pack, state: GameState, id: string): boolean =>
  state.lastSeen[id] !== undefined || state.named.includes(id) || state.party.includes(id) || state.playerTies[id] !== undefined

/** A person as the player would see them: their first name once known, else the first sentence of their look. */
export function seenAs(content: Pack, state: GameState, id: string): string {
  const c = characterById(content, id)
  if (!c) return id
  if (knownByName(content, state, id)) return firstName(c.name)
  return c.appearance.match(/^.*?[.!?](?=\s|$)/)?.[0]?.replace(/[.!?]$/, '') ?? c.appearance
}

/** Someone at the player's place, for the place view: how the player sees them, and why they're here. */
export interface PersonHere {
  id: string
  /** Their first name once known, else their look. */
  shown: string
  known: boolean
  /** With the player (the party), going along with them, or here on their own schedule. */
  why: 'party' | 'going along' | 'here'
}

/**
 * Who is at the player's place now (task 8): the party and those going along, then everyone the schedules put here,
 * over the cast cap too; Talk starts a scene with them (the cap then decides who is In the room).
 */
export function peopleHere(content: Pack, state: GameState): PersonHere[] {
  const person = (id: string, why: PersonHere['why']): PersonHere => ({
    id,
    shown: seenAs(content, state, id),
    known: knownByName(content, state, id),
    why
  })
  const coming = travellingWith(state)
  return [
    ...state.party.map((id) => person(id, 'party')),
    ...state.accompanying.map((a) => person(a.id, 'going along')),
    ...scheduledAt(content, state, state.at)
      .filter((s) => !coming.includes(s.id))
      .map((s) => person(s.id, 'here'))
  ]
}

/**
 * People a turn named (task 8): anyone whose full or first name appears as a word in its beats, or whom its records
 * told the player where to find. Naming only adds.
 */
export function nameFrom(content: Pack, state: GameState, texts: string[], told: string[] = []): GameState {
  const joined = texts.join('\n')
  const named = content.characters
    .filter((c) => !state.named.includes(c.id))
    .filter(
      (c) =>
        told.includes(c.id) ||
        [c.name, firstName(c.name)].some((n) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(n)}(?![\\p{L}\\p{N}])`, 'u').test(joined))
    )
    .map((c) => c.id)
  return named.length === 0 ? state : { ...state, named: [...state.named, ...named] }
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Why someone is at a place now, in their haunt's words, when a haunt puts them there. */
export const hauntNote = (content: Pack, state: GameState, id: string): string | undefined => {
  const h = hauntNow(content, state, id)
  return h && h.location === state.at ? h.note.replace(/[.\s]+$/, '') : undefined
}
