import { citedSentence } from '@engine/core'
import type { Scene, Turn } from './scene'
import { sawTurn } from './state'

/**
 * Who took in what during a scene (knowledge pool design §7, Milestone 6.6 task 4b). By default a passage reaches
 * everyone present on the turn it was said and the player; a turn's records narrow a passage said or noticed privately
 * (`records.private`). The player is always among them: the page is their view, so what it shows they took in.
 *
 * A passage is the player's words (`'player'`) or a beat by its number, from 1, as the records give it.
 */
export type At = 'player' | number

/** Everyone present on a turn, by its index in the scene: the cast there then, the walk-ons, and the player. */
export function presentOn(scene: Scene, index: number): string[] {
  const cast = Object.keys(scene.presence).filter((id) => sawTurn(scene, id, index))
  return [...new Set(['player', ...(cast.length > 0 ? cast : scene.cast), ...scene.walkOns])]
}

/** Who said a passage: the player, a character or walk-on, or the narration. */
export function speakerAt(turn: Pick<Turn, 'beats'>, at: At): string {
  if (at === 'player') return 'player'
  const beat = turn.beats[at - 1]
  return beat?.kind === 'dialogue' ? beat.speaker : 'narration'
}

/** The record narrowing a passage, when it was private. */
export const privateAt = (turn: Pick<Turn, 'records'>, at: At) => turn.records?.private.find((p) => p.at === at)

/** Who took a passage in: its speaker, the player and those the record names when it was private, else everyone present. */
export function hearersOf(scene: Scene, index: number, at: At): string[] {
  const turn = scene.turns[index]
  if (!turn) return []
  const restricted = privateAt(turn, at)
  const present = presentOn(scene, index)
  if (!restricted) return present
  const speaker = speakerAt(turn, at)
  return [...new Set(['player', ...(speaker === 'narration' ? [] : [speaker]), ...restricted.to.filter((id) => present.includes(id))])]
}

/** Whether someone took a passage in. */
export const heardBy = (scene: Scene, index: number, at: At, who: string): boolean => hearersOf(scene, index, at).includes(who)

/**
 * Who heard a fact or a secret said this scene: for each line the records say stated it, whoever took that line in.
 * A fact recorded without its line (older records) counts as heard by everyone present that turn, and one told with no
 * record at all by everyone present now. Replaces the
 * scene-wide `told` for anyone but the player, who hears everything said on the page.
 */
export function toldTo(scene: Scene, id: string): string[] {
  const out = new Set<string>()
  scene.turns.forEach((t, i) => {
    for (const f of t.records?.unaudited ? [] : (t.records?.said ?? []))
      if (f.fact === id) for (const w of f.at ? hearersOf(scene, i, f.at) : presentOn(scene, i)) out.add(w)
    for (const o of t.records?.out ?? []) if (o.secret === id) for (const w of hearersOf(scene, i, o.at)) out.add(w)
  })
  // Told with no record of the line that said it (a state built by hand): everyone here now, as before task 4b.
  if (out.size === 0 && scene.told.includes(id))
    return ['player', ...scene.cast.filter((c) => !scene.departed.includes(c)), ...scene.walkOns]
  return [...out]
}

/** Delivered speculation, with no indication of whether it touches an actual secret. Use
 * the sentence the player saw, never a model's paraphrase or a private entry's wording. */
export function theoriesOf(scene: Scene, witness?: string) {
  return scene.turns.flatMap((turn, i) => {
    const records = turn.records
    if (!records || records.unaudited) return []
    const seen = new Set<string>()
    return [...(records.theories ?? []), ...records.guesses].flatMap(({ at, by, words }) => {
      if (by === 'narration' || speakerAt(turn, at) !== by) return []
      const heard = hearersOf(scene, i, at)
      if (witness && !heard.includes(witness)) return []
      const line = at === 'player' ? turn.player : turn.beats[at - 1]?.text
      if (!line) return []
      const text = citedSentence(words, line) ?? (line === words ? line : undefined)
      if (!text) return []
      const passage = 't' + (i + 1) + '.' + (at === 'player' ? 'p' : at)
      const id = passage + '.' + line.indexOf(text)
      if (seen.has(id)) return []
      seen.add(id)
      return [{ id, passage, by, text, heard }]
    })
  })
}
