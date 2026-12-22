import { firstName } from '@engine/core'
import { characterById, locationById, placeIdOf, type Pack } from '@engine/pack'
import { arrivedWithMove, hauntNow, type GameState } from '@engine/state'
import { eventsOn, minutesOf, periodAt, timeOfDay, whenWords } from '@engine/time'
import { presentCast } from './sceneText'

/**
 * When the scene is, for the opening, the director, the writer and the bookkeeper (time and travel §2; Milestone 6
 * task 2): the day, the time and the period, and any of the pack's calendar events that fall today. Without it, 08:00
 * at a bar read as the middle of the night.
 */
export function nowText(content: Pack, state: GameState): string {
  const today = eventsOn(content.setting.calendar, state.startDate, state.time)
  const clock = whenWords(state.startDate, state.time)
  // At 02:50 a speaker treated midnight as ten minutes away. Compute the interval once for everyone.
  let anchor = ''
  if (periodAt(state.time) === 'night') {
    const since = minutesOf(timeOfDay(state.time))
    const next = 60 - (since % 60)
    const elapsed = [Math.floor(since / 60), since % 60]
      .map((n, i) => (n ? n + (i ? ' min' : ' hr') : ''))
      .filter(Boolean)
      .join(' ')
    anchor = since ? ` ${elapsed} after midnight. ${next} min until ${timeOfDay(state.time + next)}.` : ' Midnight.'
  }
  return [`${clock}.${anchor}`, ...today.map((e) => `Today is ${e.name}: ${e.line}`)].join('\n')
}

/**
 * Why each person present is here (Milestone 6 task 2, decided 2026-11-29): the note on the haunt that puts them at
 * this place now, or that they came with the player. It gives a scene outside the opening its premise (someone is at
 * work, or drinking after a shift). Someone the schedules don't explain (a bench scenario's cast, an opening cast out
 * of hours) gets no line rather than a guessed one. `player` is how the line names the player: "the player" for the
 * director, "you" for the writer.
 */
export function whyHereLines(content: Pack, state: GameState, player: string): string[] {
  return [...whyHere(content, state)].map(([id, why]) => {
    const name = firstName(characterById(content, id)?.name ?? id)
    const going = state.accompanying.find((a) => a.id === id)
    if (why === 'accompanying' && going)
      return `- ${name}: going along with ${player} (${[going.reason, going.until && `until ${going.until.replace(/^until\s+/i, '')}`].filter(Boolean).join('; ')}).`
    return `- ${name}: ${why === 'party' ? `with ${player}` : why}.`
  })
}

/**
 * Each present person the schedules, the party or going along explain: `party`, `accompanying` (npc design §2,
 * Milestone 6 task 5), or their haunt's note without its full stop.
 */
export function whyHere(content: Pack, state: GameState): Map<string, string> {
  const scene = state.scene!
  const place = placeIdOf(locationById(content, scene.locationId)!)
  return new Map(
    presentCast(scene).flatMap((id): [string, string][] => {
      if (state.party.includes(id)) return [[id, 'party']]
      if (state.accompanying.some((a) => a.id === id)) return [[id, 'accompanying']]
      const haunt = hauntNow(content, state, id)
      return haunt && haunt.location === place ? [[id, haunt.note.replace(/[.\s]+$/, '')]] : []
    })
  )
}

/**
 * The scene's premise, when its setup has one (Milestone 6 task 3): the situation a staged scene opens in (a car stalled
 * between stops, a job to offer), for the opening, the director and the writer. A scene in play outside the opening has
 * none: the place, the time and the haunt notes carry it.
 */
export const premiseOf = (state: GameState): string | undefined => state.scene?.setup?.premise

/**
 * The scene just moved here (Milestone 6 task 5), for the turn after a move: where from, how long it took, and who was
 * here on arrival. `player` names the player, as in `whyHereLines`. Undefined on any other turn.
 */
export function arrivalText(content: Pack, state: GameState, player: string): string | undefined {
  const scene = state.scene!
  const last = scene.moves.at(-1)
  if (!last || last.after !== scene.turns.length) return undefined
  const from = locationById(content, last.from)?.name ?? last.from
  const found = arrivedWithMove(scene).map((id) => firstName(characterById(content, id)?.name ?? id))
  return [
    `${player.charAt(0).toUpperCase()}${player.slice(1)} just came here from ${from}, ${last.minutes} minutes away.`,
    found.length > 0 && `Here on arrival: ${found.join(', ')}.`
  ]
    .filter(Boolean)
    .join(' ')
}
