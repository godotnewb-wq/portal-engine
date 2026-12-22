import { privateAt, type Scene, type Turn } from '@engine/state'
import { characterById, type Pack } from '@engine/pack'

/** The plain helpers every part of the turn shares: who is here, who said what, and past turns as text. */

/** How many past turns go into prompts verbatim; older ones live in the running summary. */
export const RECENT_TURNS = 3

/** Who is here now: the persistent cast minus anyone who left. */
export const presentCast = (scene: Scene): string[] => scene.cast.filter((id) => !scene.departed.includes(id))

/** How many turns since each present character last had a speaking slot (the whole scene if never). */
export function silence(scene: Scene): Record<string, number> {
  const result: Record<string, number> = {}
  for (const id of presentCast(scene)) {
    const last = scene.turns.findLastIndex((t) => t.speakers.includes(id))
    result[id] = last < 0 ? scene.turns.length : scene.turns.length - 1 - last
  }
  return result
}

/** Who said a line, by the name the scene knows them by: a character's first name, a walk-on's name or label. */
export function speakerName(content: Pack, id: string): string {
  const c = characterById(content, id)
  if (c) return c.name.split(/\s+/)[0]!
  const w = content.locations.flatMap((l) => l.walkOns).find((x) => x.id === id)
  return w?.name ?? w?.label ?? id
}

/**
 * A past turn as the prompts show it: what the player said and the beats written. Speech keeps its quotes and the
 * name the writer uses, so it can't be read as narration (session 2026-11-06_1757_9630: walk-ons by id, full names where the writer uses first names).
 * A turn the player cut in on (Milestone 5 task 8c) ends where they cut in, and says so.
 */
export function turnText(content: Pack, playerName: string, turn: Turn, number?: number): string {
  const name = (id: string) => (id === 'player' ? playerName : speakerName(content, id))
  // A private passage says who took it in (Milestone 6.6 task 4b), so no one else answers it or acts on it.
  const only = (at: 'player' | number) => {
    const p = privateAt(turn, at)
    if (!p) return ''
    const to = p.to.filter((id) => id !== 'player').map(name)
    return at !== 'player' && turn.beats[at - 1]?.kind === 'narration'
      ? `(Only ${listed([playerName, ...to])} noticed this.) `
      : // Keep audience notes out of speaker labels. Copying an annotated name into
        // a new reply would cause its quoted dialogue to be parsed as narration.
        `[Private line to ${to.length > 0 ? listed(to) : playerName} only]\n`
  }
  const beats = turn.beats.map((b, i) =>
    b.kind === 'narration' ? `${only(i + 1)}${b.text}` : `${only(i + 1)}${speakerName(content, b.speaker)}: "${b.text}"`
  )
  const lines = [`${only('player')}${playerName}: ${turn.player}`, ...beats]
  const labeled = number ? lines.map((line, i) => `[t${number}.${i || 'p'}] ${line}`) : lines
  if (turn.interrupted) labeled.push(`(${playerName} cuts in here.)`)
  return labeled.join('\n')
}

/** "Ada", "Ada and Ben", "Ada, Ben and Cy". */
export const listed = (names: string[]): string =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
