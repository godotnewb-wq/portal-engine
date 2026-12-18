import { knownSecrets, personalKnowledge, secretsOf, toldTo, type GameState, type Scene } from '@engine/state'
import type { Pack } from '@engine/pack'
import { characterById, locationById } from '@engine/pack'
import { presentCast } from './sceneText'

/**
 * Something a line can say, with who may say it (director writer review, option B). Characters' knowledge and
 * secrets belong to them; the place's current news belongs to anyone there. Ordinary detail said on screen is not a
 * fact: it stays in the conversation (facts design §8, Milestone 6.5 task 6). A move may use only facts its speaker has, so one character can't say what only
 * another knows (session 2026-11-07_1246_b4db: the nurse quoting the conductor's own record).
 */
export interface Fact {
  id: string
  text: string
  /** A character id, or `scene` for what anyone present can know. */
  owner: string
  kind: 'knows' | 'secret' | 'place'
  /** For a secret: the characters present who know it without keeping it (the pool's knowers), who can say it too. */
  knownBy?: string[]
}

/** Single-owner accounts still participate in the brief, ownership check and bookkeeper.
 * Keep the entry version in the id. Never turn a keeper or a partial account into a public detail. */
export function ownedDetails(content: Pack, state: GameState, who: string): Fact[] {
  return personalKnowledge(content, state, who).flatMap(({ entry: e, account, say }): Fact[] => {
    const a = e.audience
    if (
      !say ||
      e.topic ||
      a.common ||
      a.people.length !== 1 ||
      a.people[0] !== who ||
      a.groups.length ||
      a.present.length ||
      a.regulars.length ||
      e.learned?.length ||
      account.degree !== 'said'
    )
      return []
    return [{ id: 'knowledge.' + account.entry + '.' + account.version, text: say, owner: who, kind: 'knows' }]
  })
}

/** Every fact in the scene now, by id: `<character>.k<n>`, `<character>.<secret id>` and `place.<n>`. */
export function sceneFacts(content: Pack, state: GameState): Fact[] {
  const scene = state.scene!
  const location = locationById(content, scene.locationId)
  const cast = presentCast(scene).flatMap((id) => {
    const c = characterById(content, id)
    if (!c) return []
    return [
      ...ownedDetails(content, state, c.id),
      ...c.knowledge.map((text, i): Fact => ({ id: `${c.id}.k${i + 1}`, text, owner: c.id, kind: 'knows' })),
      ...secretsOf(content, state, c).map((s): Fact => ({ id: `${c.id}.${s.id}`, text: s.text, owner: c.id, kind: 'secret' }))
    ]
  })
  const place = (location?.texture.current ?? []).map((text, i): Fact => ({ id: `place.${i + 1}`, text, owner: 'scene', kind: 'place' }))
  // Secrets someone present knows without keeping them (the pool's knowers, milestone 4b on): they can say it too,
  // keeper here or not. The fact keeps the keeper's id, so it is still introduced the first time and the keeper's
  // disclosure gate doesn't apply to them. Said by a knower, it is the entry's text, never the keeper's part.
  const learned = new Map<string, string[]>()
  const texts = new Map<string, { text: string; owner: string }>()
  for (const who of presentCast(scene))
    for (const s of knownSecrets(content, state, who)) {
      const id = `${s.keeper}.${s.id}`
      learned.set(id, [...(learned.get(id) ?? []), who])
      texts.set(id, { text: s.entry.text, owner: s.keeper })
    }
  const absent = [...learned.keys()]
    .filter((id) => !cast.some((f) => f.id === id))
    .flatMap((id): Fact[] => [{ id, ...texts.get(id)!, kind: 'secret' }])
  return [...cast, ...absent, ...place].map((f) => (learned.has(f.id) ? { ...f, knownBy: learned.get(f.id)! } : f))
}

/**
 * Whether `who` can say this fact: their own, the place's, a secret they learned, or anything already said where they
 * heard it (Milestone 6.6 task 4b: not a private line meant for someone else, nor anything said before they came).
 */
export const canSay = (scene: Scene, fact: Fact, who: string): boolean =>
  fact.owner === who ||
  fact.owner === 'scene' ||
  !!fact.knownBy?.includes(who) ||
  (scene.told.includes(fact.id) && toldTo(scene, fact.id).includes(who))

/** Whether the player has heard this fact on screen this scene; a fact they haven't is introduced when it comes up. */
export const toldPlayer = (scene: Scene, fact: Fact): boolean => scene.told.includes(fact.id)
