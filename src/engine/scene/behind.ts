import { firstName } from '@engine/core'
import { characterById, locationById, placeById, placeOfLocation, type Pack } from '@engine/pack'
import { travellingWith, type GameState, type LastScene } from '@engine/state'
import { listed, presentCast, turnText } from './sceneText'

/** How much of the last exchange the next opening reads: its end, where the player left off (task 12). */
export const LAST_EXCHANGE_CHARS = 600
/** Minutes after getting somewhere in which the player is still arriving. */
export const ARRIVING_MINUTES = 5

/**
 * What a scene leaves behind when it ends (Milestone 6.5 task 12, 2026-12-11 play: the first opening sat the party at
 * the bar and then had them walk in with the player): where it was, when and how it ended, who was with the player and
 * who else was still there, and the end of its last exchange. A scene with no turns leaves nothing.
 */
export function sceneBehind(content: Pack, state: GameState): LastScene | undefined {
  const scene = state.scene
  const turn = scene?.turns.at(-1)
  if (!scene || !turn) return undefined
  const present = presentCast(scene)
  const coming = travellingWith(state)
  const last = turnText(content, state.player.name, turn)
  return {
    location: scene.locationId,
    ended: state.time,
    endedBy: scene.endedBy ?? 'player',
    ...(scene.departure && { to: scene.departure.to }),
    with: present.filter((id) => coming.includes(id)),
    others: present.filter((id) => !coming.includes(id)),
    last: last.length > LAST_EXCHANGE_CHARS ? `…${last.slice(-LAST_EXCHANGE_CHARS).replace(/^\S*\s+/, '')}` : last
  }
}

/**
 * Whether the player is arriving as the scene opens: the game's first scene (its setup brings them in), just after
 * getting here, or somewhere other than the last scene with no way there recorded (a tool, a bench scene). Otherwise
 * they have been here a while: they stayed on, waited, or woke here.
 */
export function arriving(content: Pack, state: GameState): boolean {
  const { arrived, lastScene } = state
  if (!arrived && !lastScene) return true
  if (arrived && state.time - arrived.at <= ARRIVING_MINUTES) return true
  const elsewhere = !!lastScene && placeOfLocation(content, lastScene.location)?.id !== state.at
  return elsewhere && (!arrived || arrived.at < lastScene!.ended)
}

/** "a moment", "40 minutes", "about an hour", "about 3 hours". */
export function howLong(minutes: number): string {
  if (minutes < 2) return 'a moment'
  if (minutes < 55) return `${minutes} minutes`
  const hours = Math.round(minutes / 60)
  return hours <= 1 ? 'about an hour' : `about ${hours} hours`
}

/**
 * What the opening is told about the player now and just before (task 12): whether they arrive and from where, and the
 * scene before this one: where, how long ago, with whom, how it ended, and its last exchange unless they have slept
 * since. The game's first scene has none of it but the arrival; its setup says the rest.
 */
export function beforeLines(content: Pack, state: GameState): { you: string; before: string[] } {
  const placeName = (id: string) => placeById(content, id)?.location?.name ?? id
  const names = (ids: string[]) => listed(ids.map((id) => firstName(characterById(content, id)?.name ?? id)))
  const { arrived, lastScene } = state
  const since = Math.max(arrived?.at ?? state.awake, state.awake)
  const justCame = !!arrived && state.time - arrived.at <= ARRIVING_MINUTES
  const you = !arriving(content, state)
    ? `You aren't arriving: you've been here ${howLong(state.time - since)}.`
    : justCame
      ? `You're arriving now, from ${placeName(arrived!.from)}${arrived!.minutes > 0 ? ` (the way took ${howLong(arrived!.minutes)})` : ''}.`
      : `You're arriving now.`
  if (!lastScene) return { you, before: [] }
  const slept = state.awake > lastScene.ended
  const here = lastScene.location === state.scene?.locationId
  const where = here ? 'here' : `at ${locationById(content, lastScene.location)?.name ?? lastScene.location}`
  const ago = state.time - lastScene.ended
  const people = [...lastScene.with, ...lastScene.others]
  const before = [
    `- Your last scene was ${where}, ${slept ? 'before you slept' : ago < 2 ? 'just now' : `${howLong(ago)} ago`}${people.length > 0 ? `, with ${names(people)}` : ''}.`,
    lastScene.endedBy === 'travel' && lastScene.to
      ? `- It ended as you set off for ${placeName(lastScene.to)}${lastScene.with.length > 0 ? ` with ${names(lastScene.with)}` : ''}.`
      : lastScene.endedBy === 'empty'
        ? '- It ended when everyone else had gone.'
        : '',
    slept ? "- You've slept since; it's a new day." : `- How it ended:\n${lastScene.last.replace(/^/gm, '  ')}`
  ].filter(Boolean)
  return { you, before }
}
